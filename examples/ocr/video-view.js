// 概要: スマホの映像と、読めた文字の印、下の帯(読んだコマと省いたコマ)を描く

const FRAME_TIMEOUT_MS = 3000;
const READ = 1; // サーバーの chooser.py にある Choice と同じ番号
const MOVING = 2;
const MAX_HISTORY = 200;
const BAR_STEP = 6; // 帯の 1 コマ分の幅
const BAR_WIDTH = 3;

const element = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class VideoView {
  #boxes = []; // 印を付ける行。{t: 文字, p: 四隅の座標}
  #drawnBoxes = "";
  #history = [];
  #isLive;

  constructor({ isLive }) {
    this.#isLive = isLive;
    this.#playVideo();
  }

  /** サーバーから届いた値を反映する */
  update({ boxes, size, ticks, ms }) {
    this.#boxes = boxes;
    this.#drawMarks(size);
    this.#history = [...this.#history, ...ticks].slice(-MAX_HISTORY);
    this.#drawHistory();
    element("read-time").textContent = ms ? `${ms}ミリ秒` : "未計測";
    element("skipped").textContent = this.#skippedRate();
  }

  /** 印の付いた文字の左上と右上を、画面の座標で返す */
  findCorners(text) {
    const box = this.#boxes.find(({ t }) => t === text);
    const toScreen = element("marks").getScreenCTM();
    if (!box || !toScreen) return null;
    return box.p.slice(0, 2).map(([x, y]) => new DOMPoint(x, y).matrixTransform(toScreen));
  }

  /** 1 コマずつ取りに行く。途中で失敗しても、次のコマで元に戻る */
  async #playVideo() {
    let lastFrame = "";
    while (true) {
      if (!this.#isLive()) {
        await sleep(100);
        continue;
      }
      try {
        const signal = AbortSignal.timeout(FRAME_TIMEOUT_MS);
        const reply = await fetch(`/frame?${lastFrame}`, { signal });
        if (reply.status !== 200) {
          await sleep(50); // 新しいコマがまだない
          continue;
        }
        lastFrame = reply.headers.get("X-Frame");
        drawFrame(await createImageBitmap(await reply.blob()));
      } catch {
        await sleep(300);
      }
    }
  }

  #drawMarks([width, height]) {
    const marks = element("marks");
    marks.setAttribute("viewBox", `0 0 ${width} ${height}`);
    // 同じ印を描き直すと、現れる動きが毎回やり直しになる
    const boxes = JSON.stringify(this.#boxes);
    if (boxes === this.#drawnBoxes) return;
    this.#drawnBoxes = boxes;
    marks.innerHTML = this.#boxes.map(({ p }) => `<polygon points="${p.join(" ")}" />`).join("");
  }

  /** 1 本が 1 コマ。高い線は読んだコマ、低い線は省いたコマ */
  #drawHistory() {
    const canvas = element("history");
    const { clientWidth: width, clientHeight: height } = canvas;
    const ratio = devicePixelRatio;
    if (canvas.width !== Math.round(width * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = height * ratio;
    }
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const visible = this.#history.slice(-Math.floor(width / BAR_STEP));
    visible.forEach((choice, index) => {
      const x = width - (visible.length - index) * BAR_STEP;
      const barHeight = choice === READ ? height : BAR_STEP;
      context.fillStyle = barColor(choice);
      context.fillRect(x, (height - barHeight) / 2, BAR_WIDTH, barHeight);
    });
  }

  #skippedRate() {
    if (!this.#history.length) return "未計測";
    const skipped = this.#history.filter((choice) => choice !== READ).length;
    return `${Math.round((100 * skipped) / this.#history.length)}%`;
  }
}

function barColor(choice) {
  if (choice === READ) return "#8fe3cd";
  if (choice === MOVING) return "#f3c987";
  return "#ffffff66";
}

function drawFrame(picture) {
  const canvas = element("video");
  if (canvas.width !== picture.width || canvas.height !== picture.height) {
    canvas.width = picture.width;
    canvas.height = picture.height;
  }
  canvas.getContext("2d").drawImage(picture, 0, 0);
  picture.close();
}
