// 概要: スマホのカメラを開く、替える、放す。映像が真っ黒なときは、別のレンズも試す

const PICTURE = {
  width: { ideal: 1280 },
  height: { ideal: 720 },
  frameRate: { ideal: 30 },
};
const BACK_CAMERA = /back|rear|背面/i;
const BRIGHT_ENOUGH = 24; // 0〜255。これより明るい点が 1 つでもあれば、真っ黒ではない
const CHECK_INTERVAL_MS = 300;
const CHECKS_PER_CAMERA = 8;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class Camera {
  stream = null;
  #video;
  #devices = [];
  #currentId; // いま使っているカメラ。undefined なら、背面カメラをブラウザに選ばせる
  #sample = createSampleContext();

  /** video は、手元に映像を出す要素 */
  constructor(video) {
    this.#video = video;
  }

  get isOpen() {
    return this.stream?.getVideoTracks()[0]?.readyState === "live";
  }

  get canSwitch() {
    return this.#devices.length > 1;
  }

  /** 前に使っていたカメラを開く。初めてなら背面カメラ。signal が中断されたら、開いても使わない */
  open(signal) {
    return this.#open(this.#currentId, signal);
  }

  release() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  /** 次に open を呼んだとき、背面カメラを選び直す */
  forgetCurrent() {
    this.#currentId = undefined;
  }

  /** 次に open を呼んだとき、別のカメラを開く */
  selectNext() {
    const index = this.#devices.findIndex((device) => device.deviceId === this.#currentId);
    this.#currentId = this.#devices[(index + 1) % this.#devices.length]?.deviceId;
  }

  /**
   * 映像が出るまで待つ。出なければ、背面カメラを開き直し、次に別の背面レンズを順に試す。
   * 1 周しても真っ黒なら false を返す。
   *
   * 送り始める前にだけ呼ぶ。撮る相手が暗くなったときに、勝手にレンズを替えないため。
   */
  async waitForPicture(signal, onReopen) {
    if (await this.#hasPictureSoon(signal)) return true;
    const otherBackCameras = this.#devices
      .filter((device) => BACK_CAMERA.test(device.label) && device.deviceId !== this.#currentId)
      .map((device) => device.deviceId);

    for (const id of [undefined, ...otherBackCameras]) {
      onReopen();
      try {
        await this.#open(id, signal);
      } catch {
        // このカメラは開けない。次を試す
      }
      if (await this.#hasPictureSoon(signal)) return true;
    }
    return false;
  }

  async #open(id, signal) {
    this.release(); // 前のカメラを放してから開く。放さないと、真っ黒になる端末がある
    const which = id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" } };
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { ...PICTURE, ...which },
    });
    if (signal.aborted) {
      // 開くのを待つ間に、別のカメラへ替えられた
      stream.getTracks().forEach((track) => track.stop());
      signal.throwIfAborted();
    }

    this.stream = stream;
    const [track] = stream.getVideoTracks();
    track.contentHint = "detail"; // 動きの滑らかさより、文字の細かさを優先してもらう
    this.#currentId = track.getSettings().deviceId;
    this.#video.srcObject = stream;
    this.#video.play().catch(() => {});

    // カメラの名前は、許可された後でないと分からない
    const devices = await navigator.mediaDevices.enumerateDevices();
    this.#devices = devices.filter((device) => device.kind === "videoinput");
  }

  async #hasPictureSoon(signal) {
    for (let i = 0; i < CHECKS_PER_CAMERA; i++) {
      if (signal.aborted || !this.#isBlack()) return true;
      await sleep(CHECK_INTERVAL_MS);
    }
    return false;
  }

  /** 映像が真っ黒か、まだ来ていないか */
  #isBlack() {
    const notReady = this.#video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA;
    if (notReady || this.stream?.getVideoTracks()[0]?.muted) return true;
    const { width, height } = this.#sample.canvas;
    this.#sample.drawImage(this.#video, 0, 0, width, height);
    const pixels = this.#sample.getImageData(0, 0, width, height).data;
    for (let i = 0; i < pixels.length; i += 4) {
      const brightest = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
      if (brightest > BRIGHT_ENOUGH) return false;
    }
    return true;
  }
}

/** 明るさを調べるための、小さな絵 */
function createSampleContext() {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 18;
  return canvas.getContext("2d", { willReadFrequently: true });
}
