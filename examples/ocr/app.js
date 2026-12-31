// 概要: OCR の画面の本体。サーバーから届く値(/events)を、映像、一覧、QR コードの部品へ渡す

import { QrPanel } from "./qr-panel.js";
import { TextList } from "./text-list.js";
import { VideoView } from "./video-view.js";

const element = (id) => document.getElementById(id);

// wait: まだ映像が届いていない / live: 受信中 / lost: 途切れた。最初に届くまでは空
let state = "";
let isQrOpen = false; // つながった後に、自分で QR コードを出したか

const videoView = new VideoView({ isLive: () => state === "live" });
const textList = new TextList({ findCorners: (text) => videoView.findCorners(text) });
const qrPanel = new QrPanel({
  // 出しておく必要がある間だけ、新しくし続ける
  isNeeded: () => state === "wait" || isQrOpen,
  isLive: () => state === "live",
  onConnected: () => openQr(false),
});

/** いまの状態に合わせて、出す部分を切り替える */
function showState() {
  const isWaiting = state === "wait" || isQrOpen;
  document.body.className = isWaiting ? "is-wait" : "";
  element("lost").hidden = state !== "lost";
  for (const id of ["video", "marks", "stats"]) {
    element(id).toggleAttribute("hidden", state !== "live");
  }
}

function openQr(isOpen) {
  isQrOpen = isOpen;
  showState();
}

const events = new EventSource("/events");

events.onmessage = ({ data }) => {
  const event = JSON.parse(data);
  videoView.update(event); // 一覧より先。行を運ぶ動きが、印の位置を使う
  if (event.groups) textList.show(event.groups);
  if (event.state !== state) {
    state = event.state;
    showState();
  }
  element("change-phone").hidden = event.demo || state === "wait" || isQrOpen;
  element("moving-warning").hidden = !event.moving || state !== "live";
};

// サーバーが止まったとき。ブラウザが自動でつなぎ直し、次の値が届けば元に戻る
events.onerror = () => {
  state = "lost";
  showState();
};

element("change-phone").onclick = () => openQr(true);
element("show-qr").onclick = () => openQr(true);
element("open-samples").onclick = () => window.open("/samples");

qrPanel.start();
