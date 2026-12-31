// 概要: iPhone だけの動き。Safari はページを全画面にできないので、動画プレーヤーの全画面を使う。
//   Chromium に iPhone と同じ形の命令を足して、呼び方と、プレーヤーに流す絵を確かめる。
//   本物の Safari の動きまでは分からないので、最後は実機でも確かめる
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  issueUrl,
  launchBrowser,
  newPhone,
  openMac,
  pageErrors,
  startShooting,
  until,
  waitForStatus,
} from "./helpers.mjs";

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await browser.close();
});

function actLikeIphone() {
  Object.defineProperty(Document.prototype, "fullscreenEnabled", { get: () => false });
  window.playerCalls = [];
  const video = HTMLVideoElement.prototype;
  video.webkitEnterFullscreen = function () {
    // window.event は、ボタンを押した処理が続いている間だけ入っている
    window.playerCalls.push(window.event?.type ?? "タップの外");
    this.webkitDisplayingFullscreen = true;
    this.dispatchEvent(new Event("webkitbeginfullscreen"));
  };
  video.webkitExitFullscreen = function () {
    this.webkitDisplayingFullscreen = false;
    this.dispatchEvent(new Event("webkitendfullscreen"));
  };
}

async function newIphone() {
  const phone = await newPhone(browser);
  await phone.addInitScript(actLikeIphone);
  return phone;
}

test("全画面は、ボタンを押した処理の中で始める", async () => {
  // 通信などを待ってから始めると、iPhone は全画面を断る
  const phone = await newIphone();
  await phone.goto(await issueUrl());
  await waitForStatus(phone, /まだMacに送っていません/);
  await phone.click("#start");
  assert.deepEqual(await phone.evaluate(() => window.playerCalls), ["click"]);
  await phone.context().close();
});

test("プレーヤーには映像と文を描いた絵を流し、Mac には元の映像だけを送る", async () => {
  const mac = await openMac(browser);
  const phone = await newIphone();
  await startShooting(phone);
  const player = await phone.evaluate(async () => {
    const video = document.querySelector("#player");
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    context.drawImage(video, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let bright = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] > 60) bright++;
    return { width: canvas.width, height: canvas.height, bright: bright / (pixels.length / 4) };
  });
  assert(player.height > player.width, "縦に持っているのに、横長の絵になっている");
  assert(player.bright > 0.1, "絵が黒いまま");

  // 文を描いた縦長の絵ではなく、横長の映像のまま届いていること
  await until(
    () =>
      mac.evaluate(() => {
        const c = document.querySelector("#video");
        return c.width / c.height > 1.7;
      }),
    "Mac に届いた映像の形",
  );
  await phone.context().close();
});

test("横に倒すと横長の絵になり、プレーヤーを閉じると元の画面に戻る", async () => {
  const phone = await newIphone();
  await startShooting(phone);
  await phone.setViewportSize({ width: 844, height: 390 });
  await until(
    () =>
      phone.evaluate(() => {
        const f = document.querySelector("#player");
        return f.videoWidth > f.videoHeight;
      }),
    "横長の絵",
  );
  await phone.evaluate(() => document.querySelector("#player").webkitExitFullscreen());
  await until(() => phone.isVisible("#stop"), "元の画面");
  await phone.context().close();
});

test("ページの中でエラーが起きていない", () => assert.deepEqual(pageErrors, []));
