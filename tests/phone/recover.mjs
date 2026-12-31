// 概要: 途中で camera や mediamtx が止まっても、QR コードを読み直さずに撮影へ戻ること。
//   止めるのは tests/run.sh。このファイルは /out/step に番号を書いて、止めてほしい時を知らせる
import { writeFileSync } from "node:fs";
import { isReceiving, launchBrowser, newPhone, openMac, startShooting, until } from "./helpers.mjs";

const STEPS = [
  "camera と mediamtx を再起動",
  // 鍵を確かめる相手がいない間は 401 が返る。それを「鍵が無効」と取り違えないこと
  "camera を止めたまま mediamtx を再起動",
];

const browser = await launchBrowser();
try {
  const mac = await openMac(browser);
  const phone = await newPhone(browser);
  await startShooting(phone);
  await until(() => isReceiving(mac), "最初の接続");

  for (const [index, what] of STEPS.entries()) {
    writeFileSync("/out/step", String(index + 1));
    await until(async () => !(await isReceiving(mac)), `${what}: 途切れること`, 40000);
    const lostAt = Date.now();
    await until(() => isReceiving(mac), `${what}: 戻ること`, 40000);
    console.log(`${what}: ${Math.round((Date.now() - lostAt) / 1000)}秒で戻った`);
  }
} finally {
  await browser.close();
}
