// 概要: 撮影ページのボタンと、カメラが使えないときの案内
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  TWO_CAMERAS,
  isReceiving,
  issueUrl,
  launchBrowser,
  newPhone,
  openMac,
  pageErrors,
  shot,
  sleep,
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

test("全画面と元の画面を行き来でき、横に倒すと自動で全画面になる", async () => {
  const phone = await newPhone(browser);
  await startShooting(phone);
  const isFull = (want) =>
    until(
      async () => {
        const [layout, real] = await phone.evaluate(() => [
          document.body.classList.contains("full"),
          Boolean(document.fullscreenElement),
        ]);
        return layout === want && real === want;
      },
      want ? "全画面" : "元の画面",
    );

  await isFull(true); // 「撮影を始める」を押した時点で入る
  await phone.click("#fullscreen");
  await isFull(false);
  await shot(phone, "phone-normal");

  await phone.setViewportSize({ width: 844, height: 390 });
  await isFull(true);
  await sleep(500);
  await shot(phone, "phone-wide");

  await phone.click("#fullscreen");
  await isFull(false);
  await phone.setViewportSize({ width: 390, height: 844 });
  await phone.click("#fullscreen");
  await isFull(true);
  assert.match(
    await phone.innerText("#status"),
    /行 読めました|向けて|止めて/,
    "配信が止まっている",
  );
  await phone.context().close();
});

test("終了すると Mac は途切れの画面になり、もう一度撮影できる", async () => {
  const mac = await openMac(browser);
  const phone = await newPhone(browser);
  await startShooting(phone);
  await phone.click("#fullscreen"); // 終了ボタンは、元の画面にだけ出る
  // 黙って切るのではなく、MediaMTX に終わりを伝える(WHIP の決まり)
  const goodbye = phone.waitForResponse((reply) => reply.request().method() === "DELETE", {
    timeout: 5000,
  });
  await Promise.all([goodbye, phone.click("#stop")]);
  assert.equal((await goodbye).status(), 200);
  await waitForEnd(phone, /撮影を終えました/);
  await shot(phone, "phone-end");
  await until(() => mac.isVisible("#lost"), "途切れの表示");
  await shot(mac, "mac-lost");

  await phone.click("#restart");
  await until(() => isReceiving(mac), "再開");
  await phone.context().close();
});

test("カメラを替えても、映像を送り続ける", async () => {
  const twoCameras = await launchBrowser(TWO_CAMERAS);
  const mac = await openMac(browser);
  const phone = await newPhone(twoCameras);
  await phone.goto(await issueUrl());
  await waitForStatus(phone, /まだMacに送っていません/);
  await phone.click("#start");
  await until(() => isReceiving(mac), "最初のカメラの映像");
  await phone.click("#fullscreen"); // 切り替えのボタンは、元の画面にだけ出る

  const camera = () =>
    phone.evaluate(
      () =>
        document.querySelector("#preview").srcObject?.getVideoTracks()[0].getSettings().deviceId,
    );
  const first = await camera();
  await phone.click("#switch-camera");
  await until(async () => {
    const now = await camera();
    return now && now !== first;
  }, "カメラの切り替え");
  await waitForStatus(phone, /映しています|読めました|向けて|止めて/);
  await until(() => isReceiving(mac), "切り替えた後の映像");
  await twoCameras.close();
});

test("カメラが許可されなければ、案内を出してやり直せる", async () => {
  const phone = await newPhone(browser);
  await phone.addInitScript(() => {
    if (!navigator.mediaDevices) return; // HTTP の準備ページにはない
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("拒否", "NotAllowedError");
    };
  });
  await phone.goto(await issueUrl());
  await waitForEnd(phone, /カメラの使用が許可されていません/);
  assert(await phone.isVisible("#restart"));
});

test("映像が真っ黒なら、送る前に知らせる", async () => {
  const phone = await newPhone(browser);
  await phone.addInitScript(() => {
    if (!navigator.mediaDevices) return; // HTTP の準備ページにはない
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      const context = canvas.getContext("2d");
      setInterval(() => context.fillRect(0, 0, 1280, 720), 50); // 黒く塗り続ける
      return canvas.captureStream(20);
    };
  });
  await phone.goto(await issueUrl());
  await waitForStatus(phone, /映像が真っ黒です/);
});

test("H.264 で送れないブラウザには、別のブラウザを案内する", async () => {
  const phone = await newPhone(browser);
  await phone.addInitScript(() => {
    RTCRtpSender.getCapabilities = () => ({ codecs: [{ mimeType: "video/VP8" }] });
  });
  await phone.goto(await issueUrl());
  await waitForStatus(phone, /まだMacに送っていません/);
  await phone.click("#start");
  await waitForEnd(phone, /H\.264 で送れません/);
});

test("ページの中でエラーが起きていない", () => assert.deepEqual(pageErrors, []));
