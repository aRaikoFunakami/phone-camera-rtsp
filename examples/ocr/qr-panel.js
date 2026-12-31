// 概要: QR コードを出す。1 回使うか 15 分で無効になるので、出している間は見張って作り直す

const CHECK_INTERVAL_MS = 1500;
const WAIT_CHECKS = 7; // 読まれた後、映像が届くまで約 10 秒待つ
const QUIET_ZONE = 4; // 読み取りに必要な、周りの余白(マスの数)
const EYE = 7; // 3 つの角にある目印の大きさ(マスの数)

const element = (id) => document.getElementById(id);

export class QrPanel {
  #token = "";
  #checksAfterUse = 0;
  #isNeeded;
  #isLive;
  #onConnected;

  /** onConnected は、出している QR コードをスマホが読み、映像が届いたときに呼ばれる */
  constructor({ isNeeded, isLive, onConnected }) {
    this.#isNeeded = isNeeded;
    this.#isLive = isLive;
    this.#onConnected = onConnected;
  }

  async start() {
    try {
      if (this.#isNeeded()) await this.#check();
    } catch {
      // camera がまだ起動していない。次の回で取れればよい
    }
    setTimeout(() => this.start(), CHECK_INTERVAL_MS);
  }

  async #check() {
    if (!this.#token) return this.#issue();
    const { pending } = await (await fetch(`/state?${this.#token}`)).json();
    if (pending) return;

    if (this.#isLive()) {
      this.#token = "";
      return this.#onConnected();
    }
    this.#checksAfterUse++;
    if (this.#checksAfterUse >= WAIT_CHECKS) await this.#issue();
  }

  async #issue() {
    this.#checksAfterUse = 0;
    const issued = await (await fetch("/token", { method: "POST" })).json();
    this.#token = issued.token;
    element("fingerprint-value").textContent = issued.ca;
    element("qr").innerHTML = drawQrCode(issued.url);
  }
}

/** URL を QR コードの SVG にする。3 つの角の目印だけ、ロゴと同じ形にする */
function drawQrCode(url) {
  const code = new QRCode(-1, 0); // 大きさは自動、誤り訂正は M
  code.addData(url);
  code.make();

  const count = code.getModuleCount();
  const isEye = (x, y) => {
    const left = x < EYE;
    const right = x >= count - EYE;
    const top = y < EYE;
    const bottom = y >= count - EYE;
    return (top && (left || right)) || (bottom && left);
  };
  let squares = "";
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (code.isDark(y, x) && !isEye(x, y)) {
        squares += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`;
      }
    }
  }
  const far = count - EYE + QUIET_ZONE;
  const eyes = [
    [QUIET_ZONE, QUIET_ZONE],
    [far, QUIET_ZONE],
    [QUIET_ZONE, far],
  ];
  const size = count + 4;
  return `
    <svg viewBox="2 2 ${size} ${size}" role="img" aria-label="QRコード" shape-rendering="crispEdges">
      <path fill="#1d1d1f" d="${squares}" />
      ${eyes.map(([x, y]) => drawEye(x, y)).join("")}
    </svg>`;
}

function drawEye(x, y) {
  const ring = roundedSquare(0, 7, 2, 0.5) + roundedSquare(1, 5, 1.2, 0.3);
  const center = roundedSquare(2, 3, 0.9, 0.2);
  return `
    <g transform="translate(${x} ${y})" fill="#0b6b61" shape-rendering="auto">
      <path fill-rule="evenodd" d="${ring}" />
      <path d="${center}" />
    </g>`;
}

/** 右下の角だけ小さく丸めた正方形。at は左上の位置(縦横とも)、a は大きい角、b は小さい角の丸み */
function roundedSquare(at, size, a, b) {
  return [
    `M${at + a} ${at}`,
    `h${size - 2 * a}a${a} ${a} 0 0 1 ${a} ${a}`,
    `v${size - a - b}a${b} ${b} 0 0 1 -${b} ${b}`,
    `h${-(size - a - b)}a${a} ${a} 0 0 1 -${a} -${a}`,
    `v${-(size - 2 * a)}a${a} ${a} 0 0 1 ${a} -${a}z`,
  ].join("");
}
