// 概要: 証明書が効いているかを確かめる。効いていれば撮影ページへ進み、効いていなければ入れ方を出す

const CHECK_TIMEOUT_MS = 5000;

const element = (id) => document.getElementById(id);

const cameraPage = `https://${location.hostname}:8890/`;
const userAgent = navigator.userAgent;
const isIphone = /iPhone|iPad|Macintosh/.test(userAgent); // iPad は Macintosh と名乗ることがある
const isJapanese = navigator.language.startsWith("ja");
let isChecking = false;

/** 証明書を信頼していないと、HTTPS の通信そのものが失敗する。それを使って見分ける */
async function isCertificateTrusted() {
  try {
    await fetch(`${cameraPage}ping`, {
      mode: "no-cors",
      cache: "no-store",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    return true;
  } catch {
    return false;
  }
}

/** byButton は「準備ができた」を押したとき。まだなら、どこを確かめるかを出す */
async function check({ byButton = false } = {}) {
  if (isChecking) return;
  isChecking = true;
  if (await isCertificateTrusted()) {
    location.replace(cameraPage + location.hash); // # の後ろの合言葉も渡す
  } else {
    element("checking").hidden = true;
    element("steps").hidden = false;
    if (byButton) element("result").textContent = notYetMessage();
  }
  isChecking = false;
}

function notYetMessage() {
  if (!isJapanese) return `Not active yet. Check step ${isIphone ? "3" : "2"}.`;
  const where = isIphone ? "手順3のスイッチ" : "手順2";
  return `まだ有効になっていません。${where}を確かめてください。`;
}

document.documentElement.lang = isJapanese ? "ja" : "en";
document.documentElement.className = document.documentElement.lang; // 使わない言語を CSS で隠す
element(isIphone ? "iphone-steps" : "android-steps").hidden = false;
// iPhone の Chrome、Firefox、Edge では、証明書を入れられない
element("open-in-safari").hidden = !/CriOS|FxiOS|EdgiOS/.test(userAgent);

element("done").onclick = () => check({ byButton: true });
// 設定アプリから戻ったら、押さなくても進む
document.addEventListener("visibilitychange", () => document.hidden || check());
check();
