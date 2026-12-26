// 概要: つないだ後に入口と中継を再起動しても、QR を読み直さずに戻るかを確かめる。実行: tests/recover.sh
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
const b = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-video-capture=/out/fake.mjpeg"] });
const mac = await (await b.newContext({ locale: "ja-JP" })).newPage(); let url; mac.on("response", async r => { if (r.url().endsWith("/token")) url = (await r.json()).url; });
await mac.goto("http://localhost:8080/"); await mac.waitForTimeout(1000); for (const b of ["#qragain", "#other"]) if (await mac.isVisible(b)) { await mac.click(b); break; }   // 前の試験の映像が残っていれば、QR を出し直す
while (!url) await mac.waitForTimeout(200);
const g = await (await b.newContext({ locale: "ja-JP", ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } })).newPage(); await g.goto(url); await g.waitForFunction(() => document.getElementById("s")?.textContent.includes("まだ")); await g.click("#tip");
const until = async (f, what) => { for (const t = Date.now(); Date.now() - t < 40000; await new Promise(r => setTimeout(r, 300))) if (await f().catch(() => false)) return ((Date.now() - t) / 1000).toFixed(0) + "秒"; console.log("時間切れ:", what, "/ スマホ:", await g.evaluate(() => document.body.innerText)); process.exit(1); };
const state = () => mac.evaluate(() => state);
await until(async () => await state() === "live", "最初の接続");
for (const [n, what] of [[1, "入口と中継を再起動"], [2, "入口を止めたまま中継を再起動"]]) {
  writeFileSync("/out/step", String(n)); await until(async () => await state() !== "live", what + "で切れること");
  console.log(what + ":", await until(async () => await state() === "live", what + "からの復帰"), "で戻った");
}
await b.close();
