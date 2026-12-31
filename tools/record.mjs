// 概要: 記事と README に使う図と録画を作る。Mac に入っている Chrome を、使い捨ての設定で動かす。ffmpeg が必要
//   node tools/record.mjs figures   tools/figures.html から図を作り、docs/images に置く
//   node tools/record.mjs live      本物のスマホをつないで、Mac の画面を録る(docs/raw に置く)。
//                                   見本の 1 枚目が読めると始まり、切れるか 90 秒たつと終わる
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const DEBUG_PORT = 9377;
const OCR_SCREEN = "http://localhost:8080/";

const root = resolve(import.meta.dirname, "..");
const images = join(root, "docs/images");
const raw = join(root, "docs/raw");
const temporary = mkdtempSync(join(tmpdir(), "rec-"));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ffmpeg = (...options) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...options]);

let chrome;

// ---- Chrome を動かす ----

/** Chrome を起動し、ページを開く。Chrome DevTools Protocol(CDP)で操作する */
async function openPage(url, { width, height, scale, beforeLoad = "" }) {
  const options = [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${temporary}/profile`,
    "--no-first-run",
    "--lang=ja",
    "--hide-scrollbars",
    "about:blank",
  ];
  chrome = spawn(CHROME, options, { stdio: "ignore" });

  const { send, onEvent } = await connect(await findPage());
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: beforeLoad });
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: scale,
    mobile: false,
  });
  await send("Page.navigate", { url });

  /** ページの中で JavaScript を動かし、結果を返す */
  async function run(expression) {
    const options = { expression, awaitPromise: true, returnByValue: true };
    return (await send("Runtime.evaluate", options)).result.value;
  }

  async function until(expression, ms = 20000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (await run(expression).catch(() => false)) return;
      await sleep(100);
    }
    throw new Error(`時間切れ: ${expression}`);
  }

  /** id の要素だけを撮る */
  async function shoot(id, file) {
    const box = await run(`(() => {
      const { x, y, width, height } = document.getElementById("${id}").getBoundingClientRect();
      return { x, y, width, height, scale: 1 };
    })()`);
    const options = { format: "png", clip: box, captureBeyondViewport: true };
    const { data } = await send("Page.captureScreenshot", options);
    writeFileSync(file, Buffer.from(data, "base64"));
  }

  /** 画面を録り始める。{time: 秒, image: JPEG} が届くたびに、返した配列へ足していく */
  async function record() {
    const frames = [];
    onEvent("Page.screencastFrame", ({ metadata, data, sessionId }) => {
      frames.push({ time: metadata.timestamp, image: Buffer.from(data, "base64") });
      send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
    return frames;
  }

  return { run, until, shoot, record };
}

async function findPage() {
  for (let i = 0; i < 60; i++) {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
      const page = pages.find(({ type }) => type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // まだ起動していない
    }
    await sleep(200);
  }
  throw new Error("Chrome が起動しない");
}

async function connect(address) {
  const socket = new WebSocket(address);
  await new Promise((resolve) => (socket.onopen = resolve));
  const waiting = new Map(); // 番号 -> 答えを待っている処理
  const listeners = new Map();
  let lastId = 0;

  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return listeners.get(message.method)?.(message.params);
    const { resolve, reject } = waiting.get(message.id);
    waiting.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  };
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        waiting.set(++lastId, { resolve, reject });
        socket.send(JSON.stringify({ id: lastId, method, params }));
      }),
    onEvent: (method, listener) => listeners.set(method, listener),
  };
}

// ---- 図 ----

const frameName = (index) => `${String(index).padStart(4, "0")}`;

/** 図の時刻を少しずつ進めながら撮り、GIF にする。moveTo は、n 枚目の時刻にする JavaScript を返す */
async function recordFigure(page, { id, count, fps, name, moveTo }) {
  const folder = join(temporary, id);
  mkdirSync(folder);
  for (let index = 0; index < count; index++) {
    await page.run(moveTo(index));
    await page.shoot(id, join(folder, `${frameName(index)}.png`));
  }
  // 色数の少ない GIF でもきれいに見えるように、使う色を映像から選ぶ
  const filter =
    `fps=${fps},scale=1000:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];` +
    "[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle";
  const input = ["-framerate", String(fps), "-i", join(folder, "%04d.png")];
  ffmpeg(...input, "-filter_complex", filter, join(images, name));
  return folder;
}

async function makeFigures() {
  const url = `file://${join(root, "tools/figures.html")}`;
  const page = await openPage(url, { width: 1200, height: 3400, scale: 2 });
  await page.until("typeof seek === 'function'");

  await page.shoot("cert", join(images, "certificate.png"));
  await page.shoot("skip", join(images, "ocr-frames.png"));
  await page.shoot("proto", join(images, "webrtc-rtsp.png"));
  await page.shoot("addr", join(images, "address.png"));

  // act、ocr、seek は、figures.html にある「この時刻の絵にする」関数
  for (const [id, seconds, name] of [
    ["act", 14, "steps.gif"],
    ["ocr", 10, "ocr-steps.gif"],
  ]) {
    await page.run(`${id}(0)`);
    await sleep(300);
    const moveTo = (index) => `${id}(${index / 10})`;
    await recordFigure(page, { id, count: seconds * 10, fps: 10, name, moveTo });
  }
  const count = 90;
  const moveTo = (index) => `seek(${index / count})`;
  const flow = { id: "flow", count, fps: 15, name: "architecture.gif", moveTo };
  const folder = await recordFigure(page, flow);
  copyFileSync(join(folder, `${frameName(80)}.png`), join(images, "architecture.png"));
}

// ---- 録画 ----

const LIVE_FPS = 20;
const INTRO_SECONDS = 2;
const MAX_SECONDS = 90;
const LOST_CHECKS = 4; // この回数(秒)続けて映像がなければ、終わりとみなす

// 録画に、本物の Mac の名前と合言葉を写さない。QR コードにする前の URL を差し替える
const HIDE_ADDRESS = `
  const realFetch = window.fetch;
  window.fetch = async (url, options) => {
    const reply = await realFetch(url, options);
    if (url !== "/token") return reply;
    const issued = await reply.json();
    return Response.json({ ...issued, url: "http://my-mac.local:8891/#sample" });
  };`;

async function recordLive() {
  const page = await openPage(OCR_SCREEN, {
    width: 1280,
    height: 760,
    scale: 2,
    beforeLoad: HIDE_ADDRESS,
  });
  await page.until(
    "document.querySelector('#stats') && !document.querySelector('#stats b').hidden",
  );
  await sleep(1000);
  await page.run("document.querySelector('#change-phone').click()"); // もうつながっていれば、QR を出す
  await page.until("document.querySelector('#qr svg')");
  await page.run("fetch('/clear', { method: 'POST' })");
  await sleep(300);
  const frames = await page.record();
  console.log("録画の用意ができた");

  // つなぐ途中に写った物は残さない。QR コードの画面を 2 秒見せた後、見本が読めた時点から始める
  const readSample = "document.querySelector('#lines').textContent.includes('会議室')";
  await page.until(`document.body.className === '' && ${readSample}`, 30 * 60 * 1000);
  const introStart = frames[0].time;
  const intro = frames.filter(({ time }) => time < introStart + INTRO_SECONDS);
  await page.run("fetch('/clear', { method: 'POST' })");
  await page.until("document.querySelector('#lines').textContent === ''");
  const start = Date.now() / 1000;
  frames.splice(
    0,
    frames.findLastIndex(({ time }) => time < start),
  );
  console.log("録画中");

  let lostChecks = 0;
  while (lostChecks < LOST_CHECKS && Date.now() / 1000 - start < MAX_SECONDS) {
    const isLive = await page.run("document.querySelector('#lost').hidden");
    lostChecks = isLive ? 0 : lostChecks + 1;
    await sleep(1000);
  }

  const seconds = Math.floor(Date.now() / 1000 - start);
  const time = new Date().toTimeString().slice(0, 8).replaceAll(":", "");
  const file = join(raw, `web-${time}.mp4`);
  mkdirSync(raw, { recursive: true });
  const inputs = [
    ...writeFrames(intro, introStart, INTRO_SECONDS, "intro"),
    ...writeFrames(frames, start, seconds, "main"),
  ];
  const codec = ["-c:v", "libx264", "-crf", "16", "-preset", "fast", "-pix_fmt", "yuv420p"];
  const concat = ["-filter_complex", "[0][1]concat=n=2:v=1"];
  ffmpeg(...inputs, ...concat, ...codec, "-movflags", "+faststart", file);
  console.log(file, `${seconds + INTRO_SECONDS}秒`);
}

/** 届いた画面は間隔がばらばらなので、一定の間隔のコマに並べ直す。ffmpeg の入力の指定を返す */
function writeFrames(frames, start, seconds, name) {
  const folder = join(temporary, name);
  mkdirSync(folder);
  let current = 0;
  for (let index = 0; index < seconds * LIVE_FPS; index++) {
    const time = start + index / LIVE_FPS;
    while (current + 1 < frames.length && frames[current + 1].time <= time) current++;
    writeFileSync(join(folder, `${frameName(index)}.jpg`), frames[current].image);
  }
  return ["-framerate", String(LIVE_FPS), "-i", join(folder, "%04d.jpg")];
}

try {
  mkdirSync(images, { recursive: true });
  const task = { figures: makeFigures, live: recordLive }[process.argv[2]];
  if (!task) throw new Error("使い方: node tools/record.mjs figures|live");
  await task();
} finally {
  chrome?.kill();
  await sleep(500);
  rmSync(temporary, { recursive: true, force: true, maxRetries: 5 });
}
