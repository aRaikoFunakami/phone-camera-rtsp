// 概要: iPhone の全画面で見せる絵を作る。
//   iPhone の動画プレーヤーには、自分の文字を重ねられない。そこで、映像と状態の文を 1 枚の絵に描き、
//   それを動画として流す。Mac には、文字の入らない元の映像を送る

const SCALE = 2; // 文字がぼやけないように、画面の点の 2 倍の細かさで描く
const FRAME_MS = 33;
const IDLE_FRAMES = 15; // 全画面でない間は、この回数に 1 回だけ描く
const PLAYER_MARGIN = 100; // プレーヤーは、画面の長い辺の両端を合わせてこれくらい空ける
const TEXT_BAND = 34 * SCALE; // 状態の文を出す帯の幅
const FONT_SIZE = 17 * SCALE;
const DOT_RADIUS = 4 * SCALE;
const COLORS = { live: "#8fe3cd", lost: "#f7a9a9", other: "#f3c987" };

const landscape = matchMedia("(orientation: landscape)");

/** camera の映像と status の文を描き、player に流し続ける */
export function startPlayer({ camera, preview, status, player }) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  let count = 0;

  const draw = () => {
    // 全画面でない間も、いつでも入れるように、ときどき描いておく
    if (!player.webkitDisplayingFullscreen && count++ % IDLE_FRAMES) return;
    const isLandscape = landscape.matches;
    fitCanvas(canvas, isLandscape);
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);

    const kind = ["live", "lost"].find((name) => status.classList.contains(name)) ?? "other";
    const area = videoArea(canvas, preview, isLandscape);
    if (camera.stream && preview.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      context.globalAlpha = kind === "lost" ? 0.35 : 1; // 途切れている間は、止まった絵を暗くする
      context.drawImage(preview, area.x, area.y, area.width, area.height);
      context.globalAlpha = 1;
    }
    context.fillStyle = COLORS[kind];
    drawStatus(context, lastSentence(status.textContent), area, isLandscape);
  };

  draw();
  setInterval(draw, FRAME_MS);
  player.srcObject = canvas.captureStream(30);
}

/** プレーヤーが空ける分を引いた形にする。こうすると、映像が画面の幅いっぱいになる */
function fitCanvas(canvas, isLandscape) {
  const short = Math.min(screen.width, screen.height) * SCALE;
  const long = (Math.max(screen.width, screen.height) - PLAYER_MARGIN) * SCALE;
  const [width, height] = isLandscape ? [long, short] : [short, long];
  // 大きさを入れ直すと絵が消えるので、変わったときだけにする
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

/** 映像を置く場所。縦に持ったときは下に、横のときは右に、文の帯を残す */
function videoArea(canvas, video, isLandscape) {
  const freeWidth = canvas.width - (isLandscape ? TEXT_BAND : 0);
  const freeHeight = canvas.height - (isLandscape ? 0 : TEXT_BAND);
  const scale = Math.min(freeWidth / video.videoWidth, freeHeight / video.videoHeight);
  const width = video.videoWidth * scale;
  const height = video.videoHeight * scale;
  return { x: (freeWidth - width) / 2, y: (freeHeight - height) / 2, width, height };
}

/** 帯は狭いので、最後の一文だけを出す */
function lastSentence(text) {
  return (
    text
      .split(/。|\. /)
      .filter(Boolean)
      .at(-1) ?? ""
  );
}

function drawStatus(context, text, area, isLandscape) {
  const { width, height } = context.canvas;
  context.font = `600 ${FONT_SIZE}px -apple-system, sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";

  if (!isLandscape) {
    return drawLine(context, text, width / 2, (area.y + area.height + height) / 2, 0);
  }
  const x = (area.x + area.width + width) / 2;
  if (/[ぁ-ん]/.test(text)) drawVertical(context, text, x, height / 2);
  else drawLine(context, text, x, height / 2, Math.PI / 2);
}

/** 1 行で描き、頭に点を付ける。angle だけ回す */
function drawLine(context, text, x, y, angle) {
  context.save();
  context.translate(x, y);
  context.rotate(angle);
  context.fillText(text, DOT_RADIUS * 2, 0);
  drawDot(context, -context.measureText(text).width / 2 - DOT_RADIUS, 0);
  context.restore();
}

/** 日本語を縦書きにする */
function drawVertical(context, text, x, y) {
  const characters = [...text.replaceAll(" ", "")];
  const step = FONT_SIZE * 1.1;
  const top = y - ((characters.length - 1) * step) / 2;
  drawDot(context, x, top - FONT_SIZE * 1.3);
  characters.forEach((character, index) => {
    // 「ー」は、縦書きでは縦の棒になる
    context.fillText(character === "ー" ? "｜" : character, x, top + index * step);
  });
}

function drawDot(context, x, y) {
  context.beginPath();
  context.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
  context.fill();
}
