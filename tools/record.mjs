// 概要: 記事と README に使う図と録画を docs/images に作る。Mac に入っている Chrome を、使い捨てのプロファイルで動かす(ffmpeg が必要)。
//   node tools/record.mjs figures   図(サーバー不要)
//   node tools/record.mjs demo      スマホなしの見本(docker compose up demo を先に動かす)
//   node tools/record.mjs live      本物のスマホをつないだときの Mac の画面だけを録る。見本の 1 枚目が読めると始まり、切れるか 90 秒で終わる(docs/raw に保存)
//   node tools/record.mjs phone     スマホ役の Chrome と Mac の画面(HOST_NAME=my-mac.local ./start.sh と tests/phone.sh を先に動かす)
import { spawn, execFileSync as sh } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, copyFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os"; import { join, resolve } from "node:path";
const what = process.argv[2], root = resolve(import.meta.dirname, ".."), out = join(root, "docs/images"), tmp = mkdtempSync(join(tmpdir(), "rec-")), sleep = ms => new Promise(r => setTimeout(r, ms));
const chromes = [], chrome = port => chromes.push(spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmp}/p${port}`, "--no-first-run", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--lang=ja", "--hide-scrollbars", "about:blank"], { stdio: "ignore" }));   // 画面ごとに別の Chrome にする。同じ Chrome だと、裏の窓はカメラも描画も止まる
const ff = (...a) => sh("ffmpeg", ["-y", "-loglevel", "error", ...a]);

async function page(url, w, h, scale = 1, mobile = false) {
  const port = 9377 + chromes.length; chrome(port);
  let t; for (let i = 0; !t; i++) try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(p => p.type === "page"); } catch (e) { if (i > 60) throw e; await sleep(200); }
  const ws = new WebSocket(t.webSocketDebuggerUrl), wait = new Map(), frames = []; let id = 0; await new Promise(r => ws.onopen = r);
  const send = (method, params = {}) => new Promise((ok, ng) => { wait.set(++id, [ok, ng]); ws.send(JSON.stringify({ id, method, params })); });
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { const [ok, ng] = wait.get(m.id); m.error ? ng(new Error(m.error.message)) : ok(m.result); }
    else if (m.method === "Page.screencastFrame") { frames.push([m.params.metadata.timestamp, m.params.data]); send("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => {}); } };
  await send("Page.enable"); await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: scale, mobile });
  await send("Page.navigate", { url });
  const js = async s => (await send("Runtime.evaluate", { expression: s, awaitPromise: true, returnByValue: true })).result.value;
  const shot = async (file, clip) => writeFileSync(file, Buffer.from((await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 }, captureBeyondViewport: true } : {}) })).data, "base64"));
  return { js, shot, frames, send, cast: () => send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 }), until: async (s, ms = 20000) => { for (const b = Date.now(); Date.now() - b < ms; await sleep(100)) if (await js(s).catch(() => false)) return; throw new Error("時間切れ: " + s); } };
}
// 届いた画面を、一定の間隔のコマに並べ直す
function lay(frames, from, sec, fps, dir) { mkdirSync(dir); let i = 0; for (let n = 0; n < sec * fps; n++) { while (i + 1 < frames.length && frames[i + 1][0] <= from + n / fps) i++; writeFileSync(join(dir, String(n).padStart(4, "0") + ".jpg"), Buffer.from(frames[i][1], "base64")); } }
const gif = (input, name, w, fps, clean = "hqdn3d=6:6:12:12,") => ff(...input, "-filter_complex", `fps=${fps},${clean}scale=${w}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, join(out, name));

try {
  mkdirSync(out, { recursive: true });
  if (what === "figures") {
    const g = await page("file://" + join(root, "tools/figures.html"), 1200, 3400, 2); await g.until("typeof seek==='function'");
    const box = i => g.js(`(({x,y,width,height})=>({x,y,width,height}))(document.getElementById("${i}").getBoundingClientRect())`);
    for (const [i, n] of [["cert", "certificate.png"], ["skip", "ocr-frames.png"], ["proto", "webrtc-rtsp.png"], ["addr", "address.png"]]) await g.shot(join(out, n), await box(i));
    for (const [i, name, sec] of [["act", "steps.gif", 14], ["ocr", "ocr-steps.gif", 10]]) {
      mkdirSync(join(tmp, i)); const o = await box(i); await g.js(`${i}(0)`); await sleep(300); for (let n = 0; n < sec * 10; n++) { await g.js(`${i}(${n / 10})`); await g.shot(join(tmp, i, String(n).padStart(4, "0") + ".png"), o); }
      gif(["-framerate", "10", "-i", join(tmp, i, "%04d.png")], name, 1000, 10, "");
    }
    mkdirSync(join(tmp, "f")); const c = await box("flow"); for (let n = 0; n < 90; n++) { await g.js(`seek(${n / 90})`); await g.shot(join(tmp, "f", String(n).padStart(4, "0") + ".png"), c); }
    copyFileSync(join(tmp, "f/0080.png"), join(out, "architecture.png")); gif(["-framerate", "15", "-i", join(tmp, "f/%04d.png")], "architecture.gif", 1000, 15, "");
  }
  if (what === "demo") {
    const g = await page("http://localhost:8080/", 1280, 760, 1); await g.until("groups.length>0"); await g.js("fetch('/clear',{method:'POST'})"); await g.cast(); await sleep(17000);
    lay(g.frames, g.frames[0][0] + 1, 15, 12, join(tmp, "f")); gif(["-framerate", "12", "-i", join(tmp, "f/%04d.jpg")], "demo.gif", 800, 8);
  }
  if (what === "live") {
    const g = await page("http://localhost:8080/", 1280, 760, 2); await sleep(1000); await g.until("typeof state==='string'&&state");
    await g.js("{const f=qr;qr=()=>f('http://my-mac.local:8891/#sample');token=''}"); await g.js("fetch('/clear',{method:'POST'})");   // 録画には本物の Mac の名前とトークンを写さない
    await g.js("if(state!=='wait'){qrOpen=true;show()}"); await g.until("document.querySelector('#qr svg')"); await sleep(300); await g.cast(); console.log("録画の用意ができた");
    // つなぐ途中に写った物は残さない。QR の画面を 2 秒見せたあと、見本の 1 枚目が読めた時点から録る
    while (!g.frames.length) await sleep(50);
    const t0 = g.frames[0][0]; await g.until("groups.some(g=>g.lines.some(l=>l.includes('会議室')))", 30 * 60e3);
    await g.js("qrOpen=false;show()"); await g.js("fetch('/clear',{method:'POST'})"); await g.until("!groups.length"); const begin = Date.now() / 1000, intro = g.frames.filter(f => f[0] < t0 + 2); g.frames.splice(0, g.frames.findLastIndex(f => f[0] < begin)); console.log("録画中");
    for (let gone = 0; gone < 4 && Date.now() / 1000 - begin < 90; await sleep(1000)) gone = await g.js("state") === "live" ? 0 : gone + 1;
    const sec = Math.floor(Date.now() / 1000 - begin), name = `docs/raw/web-${new Date().toTimeString().slice(0, 8).replaceAll(":", "")}.mp4`; mkdirSync(join(root, "docs/raw"), { recursive: true });
    lay(intro, t0, 2, 20, join(tmp, "a")); lay(g.frames, begin, sec, 20, join(tmp, "b"));
    ff("-framerate", "20", "-i", join(tmp, "a/%04d.jpg"), "-framerate", "20", "-i", join(tmp, "b/%04d.jpg"), "-filter_complex", "[0][1]concat=n=2:v=1", "-c:v", "libx264", "-crf", "16", "-preset", "fast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", join(root, name)); console.log(name, sec + 2 + "秒");
  }
  if (what === "phone") {
    const mac = await page("http://localhost:8080/", 1280, 760, 2); await sleep(1000); await mac.until("typeof state==='string'&&state"); await mac.js("fetch('/clear',{method:'POST'})"); await mac.js("if(state!=='wait'){qrOpen=true;show()}"); await mac.js("{const f=qr;qr=u=>{window.shown=u;f(u)};token=''}"); await mac.until("window.shown");
    await mac.shot(join(out, "mac-qr.png")); await mac.cast(); await sleep(1500);
    const url = await mac.js("window.shown")   // 画面に出ている QR コードと同じ URL;
    // スマホ役はコンテナの Chromium(Mac 版 Chrome の疑似カメラは、コマが止まることがある)。文字の形を Mac とそろえるため、Mac のフォントを使う
    const T = join(root, "tests/out"), env = Object.fromEntries(readFileSync(join(root, ".env"), "utf8").trim().split("\n").map(l => l.split("="))), id = sh("docker", ["compose", "ps", "-q", "ocr"], { cwd: root, encoding: "utf8" }).trim();
    copyFileSync("/System/Library/Fonts/ヒラギノ角ゴシック W4.ttc", join(T, "W4.ttc")); copyFileSync("/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc", join(T, "W6.ttc"));
    const d = spawn("docker", ["run", "--rm", "--network", "container:" + id, "-v", `${root}/tools/phone-cast.mjs:/t/c.mjs:ro`, "-v", `${T}:/out`, "phone-camera-rtsp-pw", "sh", "-c", `echo '${env.HOST_IP} ${env.QR_HOST}' >> /etc/hosts; mkdir -p ~/.fonts; cp /out/W?.ttc ~/.fonts; fc-cache; node c.mjs '${url}' 11`], { stdio: ["ignore", "pipe", "inherit"] });
    const end = new Promise((ok, ng) => d.on("exit", c => c ? ng(new Error("スマホ役が失敗")) : ok())); await Promise.race([new Promise(r => d.stdout.on("data", r)), end]);
    await mac.until("!qrOpen&&groups.length&&boxes.length"); await sleep(1200); await mac.shot(join(out, "mac-live.png")); await end;
    const cast = JSON.parse(readFileSync(join(T, "cast.json"))); copyFileSync(join(T, "phone-live.png"), join(out, "phone-live.png"));
    const from = cast[0][0] - 1; lay(mac.frames, from, 15, 12, join(tmp, "m")); lay(cast, from, 15, 12, join(tmp, "h"));
    // 左にスマホ役、右に Mac の画面を並べる
    const bg = await page("data:text/html," + encodeURIComponent(`<body style="margin:0;background:#dfe5e2"><div style="position:absolute;left:36px;top:38px;width:300px;height:636px;border-radius:44px;background:#0b0f0e"></div>`), 1440, 712); await sleep(300); await bg.shot(join(tmp, "bg.png"));
    const mix = "[1]scale=278:602,format=yuva420p[h];[2]scale=1040:618[m];[0][h]overlay=47:55[a];[a][m]overlay=370:47:shortest=1", input = ["-loop", "1", "-framerate", "12", "-i", join(tmp, "bg.png"), "-framerate", "12", "-i", join(tmp, "h/%04d.jpg"), "-framerate", "12", "-i", join(tmp, "m/%04d.jpg")];
    ff(...input, "-filter_complex", mix, "-t", "15", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", join(tmp, "mix.mp4")); gif(["-i", join(tmp, "mix.mp4")], "phone-to-mac.gif", 1000, 10);
  }
} finally { chromes.forEach(c => c.kill()); await sleep(500); rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); }
