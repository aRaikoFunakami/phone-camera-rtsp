// 概要: 配信用の鍵を持ち、camera(8890)とやり取りする。
//   鍵はこのタブを閉じるまで残るので、ページを読み込み直しても QR コードを読み直さずに済む

const KEY = "key_";
const STARTED = "go";

export const hasKey = () => Boolean(sessionStorage.getItem(KEY));
export const forgetKey = () => sessionStorage.removeItem(KEY);

/** 「撮影を始める」を押したことがあるか。あれば、つなぎ直すときに押し直さなくてよい */
export const hasStarted = () => Boolean(sessionStorage.getItem(STARTED));
export const rememberStarted = () => sessionStorage.setItem(STARTED, "1");

export const authorization = () => `Bearer ${sessionStorage.getItem(KEY)}`;

/** QR コードの合言葉を、アドレス欄から取り出して消す。履歴や画面に残さないため */
export function takeToken() {
  const token = location.hash.slice(1);
  history.replaceState(null, "", "/");
  return token;
}

/** 合言葉を鍵に引き換える。もう使えない合言葉なら false */
export async function claimKey(token) {
  const reply = await fetch("/claim", { method: "POST", body: JSON.stringify({ token }) });
  if (!reply.ok) return false;
  const { key } = await reply.json();
  sessionStorage.setItem(KEY, key);
  sessionStorage.removeItem(STARTED);
  return true;
}

/** Mac からスマホに出す文を取りに行く。鍵が無効なら、答えの status が 401 になる */
export function fetchNote(timeout) {
  return fetch("/note", {
    headers: { Authorization: authorization() },
    signal: AbortSignal.timeout(timeout),
  });
}
