// 概要: 撮影ページの本体。いまの状態を持ち、カメラ、送信、全画面を順に動かす。
//   状態の移り変わりは docs/design.md の「撮影ページ」の図にある

import { Camera } from "./camera.js";
import { Fullscreen } from "./fullscreen.js";
import { joinSentences, message } from "./messages.js";
import { startPlayer } from "./player.js";
import { H264NotSupportedError, RejectedError, Sender } from "./sender.js";
import * as session from "./session.js";

const RECONNECT_DELAY_MS = 2000;
const NOTE_INTERVAL_MS = 700;

const element = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const preview = element("preview");
const player = element("player");
const statusLine = element("status");

const camera = new Camera(preview);
const sender = new Sender();
const fullscreen = new Fullscreen({
  player,
  button: element("fullscreen"),
  startButton: element("start"),
});

// opening: カメラを開いて接続するまで / preview: 手元に出すだけで、まだ送っていない
// live: 撮影中 / waiting: つなぎ直すのを待っている / ended: 終了の画面
let state = "opening";
let attempt = new AbortController(); // つなぐたびに作り直す。中断すると、前の回の続きが動かなくなる
let reconnectTimer;
let wakeLock;

// ---- つなぐ ----

/** カメラを開き、Mac へ送り始める。つなぎ直すときも、カメラを替えたときも、ここから始める */
async function start() {
  attempt.abort();
  attempt = new AbortController();
  const { signal } = attempt;
  clearTimeout(reconnectTimer);
  sender.close();
  state = "opening";
  element("end-screen").hidden = true;

  try {
    if (!camera.isOpen) await camera.open(signal);
    showSwitchButton();
    const hasPicture = await camera.waitForPicture(signal, () =>
      showStatus(message("reopeningCamera")),
    );
    showSwitchButton();
    if (signal.aborted) return;
    if (!camera.stream) return reconnectLater(message("cannotOpenCamera"));

    if (!session.hasStarted()) {
      // 押されるまで送らない。何が写るかを、先に確かめられるようにする
      state = "preview";
      return showStatus(message(hasPicture ? "notSending" : "blackPicture"));
    }
    await sender.send(camera.stream, {
      signal,
      onConnected: () => showLive(hasPicture, signal),
      onLost: () => reconnectLater(message("disconnected")),
      onStalled: () => {
        // 止まったカメラを使い続けないように、開き直す
        camera.release();
        camera.forgetCurrent();
        reconnectLater();
      },
    });
    keepScreenOn();
  } catch (error) {
    if (!signal.aborted) await handleError(error, signal);
  }
}

function showLive(hasPicture, signal) {
  state = "live";
  showStatus(message(hasPicture ? "live" : "blackPicture"), "live");
  showNotes(signal);
}

/** 少し待ってから、つなぎ直す。reason があれば、文の頭に付ける */
function reconnectLater(reason) {
  attempt.abort();
  state = "waiting";
  const reconnecting = message("reconnecting");
  showStatus(reason ? joinSentences(reason, reconnecting) : reconnecting, "lost");
  // 画面を消している間はカメラを開けない。戻ったときに resume がつなぐ
  if (!document.hidden) reconnectTimer = setTimeout(start, RECONNECT_DELAY_MS);
}

async function handleError(error, signal) {
  if (error instanceof H264NotSupportedError) return end(message("h264NotSupported"));
  if (error instanceof RejectedError) return handleRejection(error.status, signal);

  switch (error.name) {
    case "NotAllowedError":
      return end(message("cameraNotAllowed"), { canRestart: true });
    case "NotReadableError":
      return reconnectLater(message("cameraInUse"));
    case "NotFoundError":
    case "OverconstrainedError":
      camera.forgetCurrent(); // 前のカメラがなくなった
      break;
  }
  reconnectLater(message("cannotConnect"));
}

/**
 * MediaMTX に断られたときの扱いを決める。
 * 鍵を確かめる camera が一時的に落ちているときも 401 になるので、camera に直接聞いてから終える。
 */
async function handleRejection(status, signal) {
  if (status !== 401) return reconnectLater(message("serverError") + status);
  let answer;
  try {
    answer = (await session.fetchNote(5000)).status;
  } catch {
    if (!signal.aborted) reconnectLater(message("cannotConnect"));
    return;
  }
  if (signal.aborted) return;
  if (answer !== 401) return reconnectLater(message("waitingForMac"));
  session.forgetKey();
  end(message("keyRejected"));
}

/** 撮影を終え、終了の画面を出す */
function end(text, { canRestart = false } = {}) {
  attempt.abort();
  clearTimeout(reconnectTimer);
  sender.close();
  camera.release();
  wakeLock?.release().catch(() => {});
  state = "ended";
  element("end-message").textContent = text;
  element("restart").hidden = !canRestart;
  element("end-screen").hidden = false;
  fullscreen.leave();
}

/** ほかのアプリや、消していた画面から戻ったとき。映像が止まっていれば、つなぎ直す */
function resume() {
  if (state === "ended" || !session.hasKey()) return;
  keepScreenOn();
  if (state !== "live" || !camera.isOpen) start();
}

// ---- 画面に出す ----

/** kind は live(緑)、lost(赤)。なければ黄色 */
function showStatus(text, kind = "") {
  statusLine.textContent = text;
  statusLine.className = `glass ${kind}`;
}

function showSwitchButton() {
  element("switch-camera").hidden = !camera.canSwitch;
}

/** 「3行 読めました」のような、Mac のアプリが返した文を出し続ける */
async function showNotes(signal) {
  while (!signal.aborted) {
    try {
      const reply = await session.fetchNote(3000);
      const note = reply.ok ? await reply.json() : {};
      if (signal.aborted) return;
      if (note.text) showStatus(note.text, note.warn ? "" : "live");
    } catch {
      // 1 回取れなくても、次で取れればよい
    }
    await sleep(NOTE_INTERVAL_MS);
  }
}

async function keepScreenOn() {
  try {
    wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    // 対応していないか、省電力の設定で断られた。撮影は続けられる
  }
}

/** iPhone のプレーヤーには一時停止がある。押されても、手元の表示を止めない */
function keepPlaying() {
  preview.play().catch(() => {});
  player.play().catch(() => {});
}

// ---- 操作 ----

element("start").onclick = () => {
  const isFirst = !session.hasStarted();
  session.rememberStarted();
  fullscreen.enter(); // 先に呼ぶ。理由は enter の説明にある
  if (isFirst) start();
};
element("restart").onclick = () => {
  fullscreen.enter();
  start();
};
element("stop").onclick = () => end(message("stopped"), { canRestart: true });
element("fullscreen").onclick = () => fullscreen.toggle();
element("switch-camera").onclick = () => {
  camera.selectNext();
  camera.release();
  showStatus(message("switchingCamera"));
  start();
};

document.addEventListener("click", (event) => {
  keepPlaying();
  if (session.hasStarted() && !event.target.closest("button, #end-screen")) fullscreen.enter();
});

// 横に倒したら、自動で全画面にする
matchMedia("(orientation: landscape)").addEventListener("change", (event) => {
  if (event.matches && session.hasStarted() && state !== "ended") {
    fullscreen.enter({ byRotation: true });
  }
});

document.addEventListener("visibilitychange", () => document.hidden || resume());
addEventListener("online", resume);
addEventListener("pageshow", (event) => event.persisted && resume());

preview.addEventListener("loadedmetadata", () => preview.play().catch(() => {}));
preview.addEventListener("pause", () => camera.stream && preview.play().catch(() => {}));
player.addEventListener("pause", () => player.play().catch(() => {}));

// ---- 始まり ----

/** QR コードから来たら鍵をもらう。撮影に進めるなら true */
async function prepareKey() {
  const token = session.takeToken();
  if (token) {
    try {
      const claimed = await session.claimKey(token);
      // 読み込み直しなどで合言葉が使用済みでも、前にもらった鍵があれば続けられる
      if (!claimed && !session.hasKey()) {
        end(message("tokenRejected"));
        return false;
      }
    } catch {
      end(message("cannotReachMac"));
      return false;
    }
  }
  if (!session.hasKey()) {
    end(message("scanQrCode"));
    return false;
  }
  return true;
}

element("stop").querySelector("span").textContent = message("stop");
element("switch-camera").querySelector("span").textContent = message("switchCamera");
element("restart").textContent = message("restart");
showStatus(message("openingCamera"));
fullscreen.prepare(false);
if (fullscreen.usesPlayer) startPlayer({ camera, preview, status: statusLine, player });

if (await prepareKey()) {
  fullscreen.prepare(session.hasStarted());
  start();
}
