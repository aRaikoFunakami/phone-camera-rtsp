// 概要: 撮影ページに出す文。スマホの言語が日本語なら日本語、それ以外なら英語で出す

const isJapanese = navigator.language.startsWith("ja");
document.documentElement.lang = isJapanese ? "ja" : "en";

// 名前: [日本語, 英語]
const MESSAGES = {
  // ボタン
  start: ["撮影を始める", "Start"],
  restart: ["もう一度撮影する", "Start again"],
  stop: ["終了", "Stop"],
  switchCamera: ["カメラを替える", "Switch"],
  enterFullscreen: ["全画面に戻る", "Full screen"],
  exitFullscreen: ["元の画面", "Exit"],
  tapForFullscreen: ["タップして全画面に戻る", "Tap for full screen"],

  // 状態
  openingCamera: ["カメラを開いています", "Opening the camera"],
  reopeningCamera: ["カメラを開き直しています", "Reopening the camera"],
  switchingCamera: ["カメラを替えています", "Switching camera"],
  notSending: ["まだMacに送っていません", "Not sending yet"],
  live: ["Macに映しています", "Live on your Mac"],
  blackPicture: [
    "映像が真っ黒です。レンズを確かめてください",
    "The picture is black. Check the lens",
  ],

  // つなぎ直す理由
  reconnecting: ["つなぎ直しています", "Reconnecting"],
  disconnected: ["Macと切れました", "Disconnected"],
  cannotConnect: ["つながりません", "Cannot connect"],
  cannotOpenCamera: ["カメラを開けません", "Cannot open the camera"],
  cameraInUse: ["ほかのアプリがカメラを使っています", "Another app is using the camera"],
  waitingForMac: ["Macの準備を待っています", "Waiting for your Mac"],
  serverError: ["Macのエラー ", "Server error "],

  // 終わったときの案内
  stopped: ["撮影を終えました", "Stopped"],
  cameraNotAllowed: [
    "カメラの使用が許可されていません。ブラウザの設定で、このページのカメラを許可してください",
    "Camera access is blocked. Allow it for this page in the browser settings",
  ],
  h264NotSupported: [
    "このブラウザは H.264 で送れません。別のブラウザで QR コードを読んでください",
    "This browser cannot send H.264. Scan the QR code with another browser",
  ],
  keyRejected: [
    "ほかのスマホにつながったか、期限が切れました。Macの画面のQRコードを読み直してください",
    "Another phone took over, or the session expired. Scan the QR code again",
  ],
  tokenRejected: [
    "このQRコードは、もう使えません。Macの画面の新しいQRコードを読んでください",
    "This QR code has been used or has expired. Scan the new one on your Mac",
  ],
  cannotReachMac: [
    "Macにつながりません。同じWi-Fiか確かめて、QRコードを読み直してください",
    "Cannot reach your Mac. Check that both are on the same Wi-Fi, then scan again",
  ],
  scanQrCode: ["Macの画面のQRコードを読んでください", "Scan the QR code on your Mac"],
};

export function message(name) {
  const [japanese, english] = MESSAGES[name];
  return isJapanese ? japanese : english;
}

/** 理由と、いましていることを 1 つの文にする。例: 「Macと切れました。つなぎ直しています」 */
export function joinSentences(first, second) {
  return first + (isJapanese ? "。" : ". ") + second;
}
