// 概要: QR コードを読んでから、Mac に文字が出るまで。うまくいく場合と、つなげてはいけない場合
import assert from "node:assert/strict";
import { connect } from "node:net";
import { after, before, test } from "node:test";
import { writeFileSync } from "node:fs";
import {
  OCR_SCREEN,
  isReceiving,
  issueUrl,
  launchBrowser,
  newPhone,
  openMac,
  pageErrors,
  shot,
  startShooting,
  until,
  waitForEnd,
  waitForStatus,
} from "./helpers.mjs";

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await browser.close();
});

test("Mac の画面に出る QR コードは、発行した URL を表している", async () => {
  const mac = await openMac(browser, "about:blank");
  const issued = mac.waitForResponse((reply) => reply.url().endsWith("/token"));
  await mac.goto(OCR_SCREEN);
  // ほかのテストで映像が届いた後なら、QR コードは自分で出す
  await until(() => mac.evaluate(() => Boolean(document.querySelector("#stats, #lost"))), "画面");
  await mac.waitForTimeout(1000);
  if (await mac.isVisible("#show-qr")) await mac.click("#show-qr");
  const { url } = await (await issued).json();
  await until(() => mac.isVisible("#qr svg"), "QR コード");

  // 白黒の並びが正しいかは、この画像を tests/check_qr.py が読んで確かめる
  await mac.locator("#qr").screenshot({ path: "/out/qr-ocr.png" });
  writeFileSync("/out/qr-ocr.txt", url);
  await shot(mac, "mac-wait");
});

test("証明書を入れていないスマホは、準備ページに留まる", async () => {
  const phone = await newPhone(browser, { trusted: false });
  await phone.goto(await issueUrl());
  await until(() => phone.isVisible("#steps"), "証明書の入れ方");
  await shot(phone, "phone-setup");

  await phone.click("#done");
  await until(
    async () => (await phone.innerText("#result")).includes("まだ有効になっていません"),
    "案内",
  );
});

test("QR コードを読んで「撮影を始める」を押すと、文字が Mac とスマホの両方に出る", async () => {
  const mac = await openMac(browser);
  const phone = await newPhone(browser);
  await phone.goto(await issueUrl());
  await phone.waitForURL("https://**");
  assert(!phone.url().includes("#"), "アドレス欄に合言葉が残っている");

  // 押すまでは送らない。写るものを、送る前に確かめられるようにするため
  await waitForStatus(phone, /まだMacに送っていません/);
  await phone.waitForTimeout(1500);
  await shot(phone, "phone-prep");
  assert(!(await isReceiving(mac)), "押す前に送っている");

  await phone.click("#start");
  await until(() => isReceiving(mac), "Mac に映像");
  await waitForStatus(phone, /行 読めました/);
  await shot(phone, "phone-live");
  await until(
    async () => (await mac.innerText("#lines")).includes("本日の会議室は302です"),
    "Mac の一覧",
  );
  await phone.context().close();
});

test("同じ QR コードは 2 回使えない", async () => {
  const url = await issueUrl();
  const first = await newPhone(browser);
  await first.goto(url);
  await waitForStatus(first, /まだMacに送っていません/);

  const second = await newPhone(browser);
  await second.goto(url);
  await waitForEnd(second, /このQRコードは、もう使えません/);
  await shot(second, "phone-expired");
  assert(!(await second.isVisible("#restart")), "読み直しが必要なのに、やり直しのボタンが出ている");
});

test("QR コードを読まずに撮影ページを開いても、つながらない", async () => {
  const phone = await newPhone(browser);
  await phone.goto("https://phone-camera.test:8890/");
  await waitForEnd(phone, /QRコードを読んでください/);
});

test("鍵がなければ、映像を送れない", async () => {
  const phone = await newPhone(browser);
  await phone.goto("https://phone-camera.test:8890/");
  const status = await phone.evaluate(async () => {
    const headers = { "Content-Type": "application/sdp", Authorization: "Bearer wrong" };
    const options = { method: "POST", body: "v=0", headers };
    return (await fetch(`https://${location.hostname}:8889/phone/whip`, options)).status;
  });
  assert.equal(status, 401);
});

test("別のスマホがつなぐと、前のスマホは終わる", async () => {
  const first = await newPhone(browser);
  await startShooting(first);
  const second = await newPhone(browser);
  await startShooting(second);
  await waitForEnd(first, /ほかのスマホにつながったか、期限が切れました/);
  await second.context().close();
  await first.context().close();
});

test("RTSP の映像は、パスワードがないと読めない", async () => {
  const phone = await newPhone(browser);
  await startShooting(phone);
  assert.match(await describe("test-reader-pass"), /^RTSP\/1\.0 200[\s\S]*H264/);
  assert.match(await describe("wrong"), /^RTSP\/1\.0 401/);
  assert.match(await describe(), /^RTSP\/1\.0 401/);
  await phone.context().close();
});

test("英語のスマホには、英語で出す", async () => {
  const phone = await newPhone(browser, { locale: "en-US" });
  await phone.goto(await issueUrl());
  await waitForStatus(phone, /Not sending yet/);
  assert.equal(await phone.innerText("#start"), "Start");
});

test("ページの中でエラーが起きていない", () => assert.deepEqual(pageErrors, []));

// RTSP の「この映像の形式を教えて」(DESCRIBE)を送り、答えを返す
function describe(password) {
  const auth = password && `Authorization: Basic ${btoa(`reader:${password}`)}\r\n`;
  const request = `DESCRIBE rtsp://mediamtx:8654/phone RTSP/1.0\r\nCSeq: 1\r\n${auth ?? ""}\r\n`;
  return new Promise((resolve, reject) => {
    const socket = connect(8654, "mediamtx", () => socket.write(request));
    socket.setTimeout(8000, () => socket.destroy(new Error("RTSP の答えがない")));
    socket.once("error", reject);
    socket.once("data", (data) => {
      resolve(data.toString());
      socket.destroy();
    });
  });
}
