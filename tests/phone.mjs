// 概要: Chromium の疑似カメラをスマホの代わりにして、QR コードの行き先から OCR の画面までを通して確かめる。実行: tests/phone.sh
import { chromium } from "playwright";
import assert from "node:assert";
const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const b = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-video-capture=/out/fake.mjpeg"] });
const ctx = o => b.newContext({ locale: "ja-JP", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, ...o });
const shot = (g, n) => g.screenshot({ path: `/out/${n}.png` });
const until = async (f, what, ms = 25000) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise(r => setTimeout(r, 200))) if (await f().catch(() => false)) return; throw new Error("時間切れ: " + what); };

const mac = await (await ctx({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 1 })).newPage();
mac.on("pageerror", e => console.log("mac:", e.message));
let url; mac.on("response", async r => { if (r.url().endsWith("/token")) url = (await r.json()).url; });
await mac.goto("http://localhost:8080/"); await mac.waitForTimeout(1000); if (await mac.isVisible("#qragain")) await mac.click("#qragain");   // 前にスマホをつないだ後なら、QR を出し直す
await until(async () => url && await mac.isVisible("#qr svg"), "QR"); await shot(mac, "mac-wait");
const first = url;

const s = await (await ctx({ userAgent: IOS })).newPage();   // 証明書を信頼していないスマホ
await s.goto(first); await s.waitForSelector("#todo:not([hidden])", { timeout: 9000 }); await shot(s, "phone-setup");
await s.click("#go"); await until(async () => (await s.innerText("#r")).includes("まだ"), "未設定の案内"); console.log("証明書なし: 準備ページに留まる");

const g = await (await ctx({ userAgent: IOS, ignoreHTTPSErrors: true })).newPage();   // 証明書を信頼したスマホ
g.on("pageerror", e => console.log("phone:", e.message));
const t0 = Date.now(); await g.goto(first); await g.waitForURL("https://**"); assert(!g.url().includes("#"), "URL にトークンが残っている");
await until(async () => (await g.innerText("#s")).includes("まだMacに送っていません"), "準備画面"); await g.waitForTimeout(1500); await shot(g, "phone-prep"); assert(!await mac.isVisible("#bar"), "押す前に送っている"); console.log("撮影を始めるまでは送らない: OK"); await g.click("#tip");
await until(async () => await mac.isVisible("#bar"), "Mac に映像"); console.log("QR を開いてから Mac に映るまで:", ((Date.now() - t0) / 1000).toFixed(1), "秒");
await until(async () => /行 読めました/.test(await g.innerText("#s")), "スマホに読み取り結果"); await shot(g, "phone-live"); await g.waitForTimeout(500); await shot(mac, "mac-live");
await until(async () => (await mac.innerText("#log")).includes("本日の会議室は302です"), "OCR"); console.log("Mac の一覧:", (await mac.innerText("#n")));

const d = await (await ctx({ ignoreHTTPSErrors: true })).newPage(); await d.goto(first); await d.waitForSelector("#big:not([hidden])"); await shot(d, "phone-expired");
console.log("同じ QR の 2 回目:", await d.innerText("#msg"));
const bad = await d.evaluate(() => fetch(`https://${location.hostname}:8889/phone/whip`, { method: "POST", body: "v=0", headers: { "Content-Type": "application/sdp", Authorization: "Bearer wrong" } }).then(r => r.status));
const note = await d.evaluate(() => fetch("/note").then(r => r.status)); assert.deepEqual([bad, note], [401, 401]); console.log("鍵なしの配信と文の取得: 401");

const mode = () => g.evaluate(() => [document.body.classList.contains("full"), !!document.fullscreenElement].join());
const is = (want, what) => until(async () => await mode() === want, what);
await is("true,true", "始めると全画面"); await g.click("#fs"); await is("false,false", "元の画面に戻る"); await shot(g, "phone-normal");
await g.setViewportSize({ width: 844, height: 390 }); await is("true,true", "横向きで自動の全画面"); await g.waitForTimeout(500); await shot(g, "phone-wide");   // 全画面のまま縦に戻す試験は、Playwright が画面の大きさを変えられないので iOS シミュレータで行った
await g.click("#fs"); await is("false,false", "元の画面"); await g.setViewportSize({ width: 390, height: 844 }); await g.click("#fs"); await is("true,true", "もう一度全画面"); await g.click("#fs"); await is("false,false", "元の画面");
assert.match(await g.innerText("#s"), /行 読めました|向けて|止めて/); console.log("横向きで自動の全画面、元の画面との行き来: OK(配信は続いている)");
await g.click("#stop"); await until(async () => await mac.isVisible("#lost"), "途切れの表示"); await shot(g, "phone-end"); await shot(mac, "mac-lost");
await g.click("#again"); await until(async () => await mac.isVisible("#bar"), "再開"); console.log("終了して、撮影を再開: OK");
await b.close();
