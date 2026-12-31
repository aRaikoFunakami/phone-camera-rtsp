// 概要: 読み取った文字の一覧。新しい行は、映像の中の文字の場所から一覧まで運ぶ

const COPIED_MS = 1600;

const element = (id) => document.getElementById(id);
const prefersStill = matchMedia("(prefers-reduced-motion: reduce)").matches;

export class TextList {
  #groups = [];
  #isFirst = true;
  #findCorners;

  /** findCorners は、映像の中の文字の左上と右上を、画面の座標で返す関数。なければ null */
  constructor({ findCorners }) {
    this.#findCorners = findCorners;
    element("copy").onclick = () => this.#copy();
    element("clear").onclick = () => fetch("/clear", { method: "POST" });
  }

  get #lines() {
    return this.#groups.flatMap((group) => group.lines);
  }

  show(groups) {
    const shownCounts = new Map(this.#groups.map((group) => [group.time, group.lines.length]));
    this.#groups = groups;
    const sections = groups.map((group) => {
      // ページを開いたときにもうあった行は、動かさない
      const shown = this.#isFirst ? Infinity : (shownCounts.get(group.time) ?? 0);
      return this.#createGroup(group, shown);
    });
    element("lines").replaceChildren(...sections.reverse()); // 新しいものを上にする
    element("line-count").textContent = `${this.#lines.length}行`;
    this.#isFirst = false;
  }

  /** 同じ紙から読んだ行のまとまり。shown 行目より後が、新しい行 */
  #createGroup(group, shown) {
    const section = document.createElement("section");
    section.className = "grp";
    const time = document.createElement("time");
    time.textContent = new Date(group.time * 1000).toLocaleTimeString("ja-JP");
    section.append(time);
    group.lines.forEach((text, index) => {
      const line = document.createElement("p");
      line.className = index === 0 ? "L" : "M"; // 1 行目は見出しのことが多いので、大きくする
      line.textContent = text;
      section.append(line);
      if (index >= shown) requestAnimationFrame(() => this.#carry(text, line));
    });
    return section;
  }

  /** 映像の中の文字を、一覧の行まで動かす */
  #carry(text, line) {
    const corners = this.#findCorners(text);
    if (prefersStill || !corners || document.hidden || !line.offsetParent) return;

    const [start, end] = corners;
    const goal = line.getBoundingClientRect();
    const fontSize = parseFloat(getComputedStyle(line).fontSize);
    const flying = document.createElement("div");
    flying.className = "fly";
    flying.textContent = text;
    flying.style.fontSize = `${fontSize}px`;
    document.body.append(flying);
    line.classList.add("off"); // 着くまで、元の行は隠しておく

    const scale = Math.hypot(end.x - start.x, end.y - start.y) / flying.offsetWidth;
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const middle = { x: (start.x + goal.left) / 2, y: Math.min(start.y, goal.top) - 30 };
    const animation = flying.animate(
      [
        { transform: `translate(${start.x}px, ${start.y}px) scale(${scale}) rotate(${angle}rad)` },
        {
          transform: `translate(${middle.x}px, ${middle.y}px) scale(${(scale + 1) / 2}) rotate(1deg)`,
          offset: 0.55,
        },
        { transform: `translate(${goal.left - fontSize * 0.4}px, ${goal.top}px)` },
      ],
      { duration: 760, easing: "cubic-bezier(.45, 0, .15, 1)" },
    );
    animation.finished.then(() => {
      flying.remove();
      line.classList.remove("off");
    });
  }

  async #copy() {
    const button = element("copy");
    try {
      await navigator.clipboard.writeText(this.#lines.join("\n"));
      button.textContent = "コピーしました";
    } catch {
      button.textContent = "コピーできません";
    }
    setTimeout(() => (button.textContent = "すべてコピー"), COPIED_MS);
  }
}
