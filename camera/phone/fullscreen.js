// 概要: 全画面と元の画面を行き来する。
//   Android はページごと全画面にする。iPhone の Safari はページの全画面に対応していないので、
//   動画プレーヤーの全画面を使う。プレーヤーに流す絵は player.js が作る

import { message } from "./messages.js";
import { hasStarted } from "./session.js";

export class Fullscreen {
  #player;
  #button;
  #startButton;

  /** startButton は、始める前は「撮影を始める」、始めた後は「タップして全画面に戻る」になる */
  constructor({ player, button, startButton }) {
    this.#player = player;
    this.#button = button;
    this.#startButton = startButton;

    document.addEventListener("fullscreenchange", () =>
      this.#show(Boolean(document.fullscreenElement)),
    );
    player.addEventListener("webkitbeginfullscreen", () => this.#show(true));
    player.addEventListener("webkitendfullscreen", () => {
      this.#show(false);
      player.play().catch(() => {});
    });
  }

  /** iPhone のように、動画プレーヤーしか全画面にできないか */
  get usesPlayer() {
    return !document.fullscreenEnabled && Boolean(this.#player.webkitEnterFullscreen);
  }

  get #isReal() {
    return Boolean(document.fullscreenElement || this.#player.webkitDisplayingFullscreen);
  }

  /** ページを開いたときの見た目にする。実際の全画面には、ボタンを押すまで入れない */
  prepare(isFull) {
    this.#show(isFull);
  }

  /**
   * 全画面にする。
   *
   * ボタンを押した処理の中で、通信などを待つ前に呼ぶ。待った後だと、iPhone は全画面を断る。
   * byRotation は、ボタンではなく、横に倒されて呼んだとき。
   */
  async enter({ byRotation = false } = {}) {
    this.#show(true);
    if (this.#isReal) return;
    try {
      if (this.usesPlayer) this.#player.webkitEnterFullscreen();
      else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch {
      // 断られても、ページの中で大きく出しているので撮影はできる
    }
    // 端末が対応していないときに、「タップして全画面に戻る」を出し続けない
    if (!byRotation) this.#startButton.hidden = true;
  }

  toggle() {
    if (!document.body.classList.contains("full")) this.enter();
    else if (document.fullscreenElement) document.exitFullscreen();
    else this.#show(false);
  }

  /** 撮影を終えたときに、全画面を閉じる */
  leave() {
    if (document.fullscreenElement) document.exitFullscreen();
    if (this.#player.webkitDisplayingFullscreen) this.#player.webkitExitFullscreen();
  }

  #show(isFull) {
    const started = hasStarted();
    document.body.classList.toggle("full", isFull);
    document.body.classList.toggle("prep", !started);
    this.#button.querySelector("span").textContent = message(
      isFull ? "exitFullscreen" : "enterFullscreen",
    );
    this.#startButton.textContent = message(started ? "tapForFullscreen" : "start");
    // 始めた後は、全画面のつもりなのに実際はなっていないときだけ出す
    this.#startButton.hidden = started && (!isFull || this.#isReal);
  }
}
