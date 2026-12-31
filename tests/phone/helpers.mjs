// 概要: ブラウザを使うテストの共通部品。Chromium の疑似カメラに同梱の動画を映し、スマホの代わりにする
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

export const OCR_SCREEN = "http://localhost:8080/";
export const QR_SCREEN = "http://localhost:8892/";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const SHOTS = `/out/${process.env.SHOTS ?? "after"}`;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DEMO_VIDEO = [
  "--use-fake-device-for-media-stream",
  "--use-file-for-fake-video-capture=/out/fake.mjpeg",
];
// 動画を映すとカメラは 1 台になる。2 台ほしいときは、Chromium が作る模様を映す
export const TWO_CAMERAS = ["--use-fake-device-for-media-stream=device-count=2"];

export function launchBrowser(cameras = DEMO_VIDEO) {
  // fake-ui は、カメラの許可を自動で「はい」にする
  return chromium.launch({ args: ["--use-fake-ui-for-media-stream", ...cameras] });
}

// 条件が満たされるまで待つ。画面の描き直し中に起きる失敗は、まだ満たされていないとみなす
export async function until(condition, what, ms = 25000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await condition().catch(() => false)) return;
    await sleep(200);
  }
  throw new Error(`時間切れ: ${what}`);
}

// 書き直しの前後で見た目を見比べるための画面写真
export async function shot(page, name) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

export async function openMac(browser, url = OCR_SCREEN) {
  const context = await browser.newContext({
    locale: "ja-JP",
    viewport: { width: 1440, height: 860 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await context.newPage();
  watchErrors(page);
  await page.goto(url);
  return page;
}

// スマホ役のページを作る。trusted が false なら、証明書を入れていない状態になる
export async function newPhone(browser, { trusted = true, ...options } = {}) {
  const context = await browser.newContext({
    locale: "ja-JP",
    userAgent: IPHONE,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    ignoreHTTPSErrors: trusted,
    ...options,
  });
  const page = await context.newPage();
  watchErrors(page);
  return page;
}

// QR コードに入る URL を新しく発行する
export async function issueUrl() {
  const reply = await fetch(`${QR_SCREEN}token`, { method: "POST" });
  return (await reply.json()).url;
}

// QR コードを読んで「撮影を始める」を押し、文字が読めるまで進める
export async function startShooting(phone) {
  await phone.goto(await issueUrl());
  await waitForStatus(phone, /まだMacに送っていません/);
  await phone.click("#start");
  await waitForStatus(phone, /行 読めました/);
}

export const waitForStatus = (phone, pattern) =>
  until(async () => pattern.test(await phone.innerText("#status")), `状態の文 ${pattern}`);

export async function waitForEnd(phone, pattern) {
  await until(
    async () => pattern.test(await phone.innerText("#end-message")),
    `終了の文 ${pattern}`,
  );
}

export const isReceiving = (mac) => mac.isVisible("#stats");

// ページの中の、捕まえられていないエラー。1 つでもあれば最後に失敗させる
export const pageErrors = [];

function watchErrors(page) {
  page.on("pageerror", (error) => pageErrors.push(error.message));
}
