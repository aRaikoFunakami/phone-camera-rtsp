// 概要: QR コードを出し、スマホがつながったら知らせる。
//   QR コードは 1 回使うか 15 分で無効になるので、2 秒ごとに確かめて新しくする

const CHECK_INTERVAL_MS = 2000;
const QUIET_ZONE = 4; // 読み取りに必要な、周りの余白(マスの数)

const element = (id) => document.getElementById(id);

let token = "";
let isChangingPhone = false; // つながっている間に「別のスマホに替える」を押したか

async function issueQrCode() {
  const reply = await fetch("/token", { method: "POST" });
  const issued = await reply.json();
  token = issued.token;
  element("fingerprint-value").textContent = issued.ca;
  element("qr").innerHTML = drawQrCode(issued.url);
}

/** URL を QR コードの SVG にする */
function drawQrCode(url) {
  const code = new QRCode(-1, 0); // 大きさは自動、誤り訂正は M
  code.addData(url);
  code.make();

  const count = code.getModuleCount();
  let squares = "";
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (code.isDark(y, x)) squares += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`;
    }
  }
  const size = count + QUIET_ZONE * 2;
  return `
    <svg viewBox="0 0 ${size} ${size}" role="img" aria-label="QR コード" shape-rendering="crispEdges">
      <path fill="#fff" d="M0 0h${size}v${size}H0z" />
      <path d="${squares}" />
    </svg>`;
}

function showConnected(isConnected) {
  element("connected").hidden = !isConnected;
  element("change-phone").hidden = !isConnected;
  element("qr").hidden = isConnected;
  element("guide").hidden = isConnected;
  element("fingerprint").hidden = isConnected;
}

async function check() {
  try {
    const { live, pending } = await (await fetch(`/state?${token}`)).json();
    if (!live && !pending) await issueQrCode();
    if (isChangingPhone && !pending) isChangingPhone = false; // 新しいスマホが読んだ
    showConnected(live && !isChangingPhone);
    element("error").textContent = "";
  } catch {
    element("error").textContent = "カメラ部分が動いていません";
  }
  setTimeout(check, CHECK_INTERVAL_MS);
}

element("change-phone").onclick = async () => {
  await issueQrCode();
  isChangingPhone = true;
  showConnected(false);
};

check();
