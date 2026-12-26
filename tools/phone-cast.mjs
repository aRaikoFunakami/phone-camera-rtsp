// 概要: コンテナの Chromium をスマホ役にして、画面を録る。tools/record.mjs から呼ばれる。引数は QR コードの URL と録る秒数
import { chromium } from "playwright"; import { writeFileSync } from "node:fs";
const [url, sec] = process.argv.slice(2), b = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-video-capture=/out/fake.mjpeg"] });
const g = await (await b.newContext({ locale: "ja-JP", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true })).newPage(), frames = [];
await g.goto(url); await g.waitForURL("https://**");
const c = await g.context().newCDPSession(g); c.on("Page.screencastFrame", f => { frames.push([f.metadata.timestamp, f.data]); c.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
await c.send("Page.startScreencast", { format: "jpeg", quality: 92 }); await g.waitForFunction(() => document.getElementById("s")?.textContent.includes("まだ")); await g.waitForTimeout(800); await g.click("#tip"); await g.waitForSelector("#s.live"); console.log("live");
await g.waitForFunction(() => /行 読めました/.test(document.querySelector("#s").textContent), null, { timeout: 15000 }); await g.screenshot({ path: "/out/phone-live.png" });
await g.waitForTimeout(sec * 1000); writeFileSync("/out/cast.json", JSON.stringify(frames)); await b.close();
