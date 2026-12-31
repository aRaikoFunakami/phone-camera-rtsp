// 概要: Mac の 2 つの画面(OCR の画面と、QR コードだけの画面)
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import {
  QR_SCREEN,
  isReceiving,
  launchBrowser,
  newPhone,
  openMac,
  pageErrors,
  shot,
  startShooting,
  until,
} from "./helpers.mjs";

let browser, phone;
before(async () => {
  browser = await launchBrowser();
  phone = await newPhone(browser);
  await startShooting(phone);
});
after(async () => {
  await browser.close();
});

test("映像の中の読めた文字に印が付き、処理時間が出る", async () => {
  const mac = await openMac(browser);
  await until(() => isReceiving(mac), "映像");
  await until(async () => (await mac.locator("#marks polygon").count()) >= 1, "文字の印");
  await until(async () => /^\d+ミリ秒$/.test(await mac.innerText("#read-time")), "読み取りの時間");
  await until(async () => /^\d+%$/.test(await mac.innerText("#skipped")), "省いた割合");
  await mac.waitForTimeout(1000);
  await shot(mac, "mac-live");
});

test("一覧をコピーして、消去できる", async () => {
  const mac = await openMac(browser);
  await until(async () => /^[1-9]\d*行$/.test(await mac.innerText("#line-count")), "行数");
  await mac.click("#copy");
  await until(async () => (await mac.innerText("#copy")) === "コピーしました", "コピーの知らせ");
  assert.match(await mac.evaluate(() => navigator.clipboard.readText()), /\S/);

  const before = await mac.locator("#lines time").first().innerText();
  await mac.waitForTimeout(1100); // 時刻は秒までなので、違いが出るまで待つ
  await mac.click("#clear");
  await until(async () => {
    const times = await mac.locator("#lines time").allInnerTexts();
    return !times.includes(before);
  }, "消去");
  // 同じ紙を映したままでも、消去の後はもう一度読む
  await until(async () => /^[1-9]\d*行$/.test(await mac.innerText("#line-count")), "読み直し");
});

test("見本を別のタブで開ける", async () => {
  const mac = await openMac(browser);
  await until(() => mac.isVisible("#change-phone"), "「別のスマホに替える」");
  await mac.click("#change-phone"); // 見本のボタンは、QR コードの画面にある
  const opened = mac.waitForEvent("popup");
  await mac.click("#open-samples");
  const samples = await opened;
  await until(async () => (await samples.innerText("section.on")).includes("会議室"), "1 枚目");
  await samples.keyboard.press("ArrowRight");
  assert.match(await samples.innerText("section.on"), /メニュー/);
});

test("「別のスマホに替える」で QR コードを出し、つながると映像に戻る", async () => {
  const mac = await openMac(browser);
  const issued = mac.waitForResponse((reply) => reply.url().endsWith("/token"));
  await until(() => mac.isVisible("#change-phone"), "「別のスマホに替える」");
  await mac.click("#change-phone");
  const { url } = await (await issued).json();
  await until(() => mac.isVisible("#qr svg"), "QR コード");

  await phone.context().close();
  phone = await newPhone(browser);
  await phone.goto(url);
  await until(() => phone.isVisible("#start"), "撮影を始める");
  await phone.waitForTimeout(3000); // カメラが開くのを待つ
  await phone.click("#start");
  await until(() => isReceiving(mac), "映像の画面");
});

test("QR コードだけの画面でも、発行とつながった知らせができる", async () => {
  const issued = [];
  const mac = await openMac(browser, "about:blank");
  mac.on("response", async (reply) => {
    if (reply.url().endsWith("/token")) issued.push((await reply.json()).url);
  });
  await mac.goto(QR_SCREEN);
  await until(() => mac.isVisible("#connected"), "映像が届いている知らせ");
  await mac.click("#change-phone");
  await until(async () => issued.length > 0 && (await mac.isVisible("#qr svg")), "QR コード");
  await mac.locator("#qr").screenshot({ path: "/out/qr-only.png" });
  writeFileSync("/out/qr-only.txt", issued.at(-1));
  await shot(mac, "pc-qr");
});

test("ページの中でエラーが起きていない", () => assert.deepEqual(pageErrors, []));
