# 設計書

スマホのブラウザをカメラにし、映像をDockerの中のプログラムへ渡す仕組みの設計です。使い方と、この作りにした理由は [README](../README.md) に書いています。

コードを読むときは、1章で全体をつかみ、7章でファイルの分担を見てください。直すときは、8章の「壊してはいけない点」を先に読んでください。

## 1. アーキテクチャ

```mermaid
flowchart TB
  subgraph phone["スマホ"]
    setup["準備ページ<br/>phone/setup.html"]
    shoot["撮影ページ<br/>phone/index.html"]
  end
  subgraph mac["Mac"]
    browser["Macのブラウザ"]
    subgraph docker["Docker"]
      camera["camera<br/>QRコード・証明書の配布・<br/>撮影ページ・認証"]
      mediamtx["mediamtx<br/>WebRTCで受けて<br/>RTSPで渡す"]
      ocr["ocr<br/>文字の読み取りと画面"]
    end
  end
  setup -->|"8891 HTTP"| camera
  shoot -->|"8890 HTTPS"| camera
  shoot ==>|"8889 HTTPS（接続の相談）<br/>8189 TCP（映像）"| mediamtx
  mediamtx -->|"8893 認証の問い合わせ"| camera
  camera -->|"9997 配信中かどうか"| mediamtx
  mediamtx ==>|"8654 RTSP（映像）"| ocr
  ocr -->|"8892 QRコードの発行・<br/>スマホに出す文"| camera
  browser -->|"8080"| ocr
```

太い線が映像です。

| ポート | 受ける部品 | つなげる範囲 | 用途 |
| --- | --- | --- | --- |
| 8889、8189 | mediamtx | 同じネットワーク | 映像の受け取り |
| 8890 | camera | 同じネットワーク | 撮影ページ（HTTPS） |
| 8891 | camera | 同じネットワーク | 準備ページ、証明書の配布（HTTP） |
| 8080 | ocr | Macの中だけ | OCRの画面 |
| 8654 | mediamtx | Macの中だけ | 映像の受け渡し（パスワードが必要） |
| 8892 | camera | Macの中だけ | QRコードの画面と、その操作 |
| 8893、9997 | camera、mediamtx | Dockerの中だけ | 認証と、配信状態の確認 |

`docker compose up demo` では `ocr` だけが動き、スマホの代わりに同梱の動画を読みます。

## 2. データフロー

```mermaid
flowchart TB
  cam["スマホのカメラ<br/>1280×720、毎秒30コマ"] -->|"H.264の映像"| relay["MediaMTX"]
  relay -->|"RTSP"| latest["最新の1コマだけを持つ<br/>（間のコマは捨てる）"]
  latest -->|"最新の1コマ"| judge{"読む必要があるか<br/>（6章）"}
  judge -->|"どちらの場合も記録"| ticks["読んだ・省いたの記録"]
  judge -->|"ある"| rapid["RapidOCR"]
  rapid -->|"文字、座標、確からしさ"| filter["0.8未満と1文字だけの行を捨てる"]
  filter -->|"行"| confirm["2回続けて読めた行だけを確定"]
  confirm --> list[("確定した行の一覧<br/>最大50まとまり")]
  confirm -->|"読めた行数"| note["スマホに出す文<br/>「3行 読めました」"]
  note -->|"約0.7秒ごとに取りに来る"| status["スマホの画面"]
  latest -->|"JPEGで1コマずつ"| view["Macの画面"]
  list --> view
  ticks --> view
```

保存するデータは次だけです。映像と読み取った文字は、ファイルに残しません。

| データ | 置き場所 | 消える時期 |
| --- | --- | --- |
| サーバーの鍵と証明書 | Macの `.local/` | 作り直すまで残る |
| RTSPのパスワード | Macの `.local/` と `.env` | 消すまで残る |
| 配信用の鍵のハッシュと期限 | `camera` のボリューム | `docker compose down -v` |
| 配信用の鍵 | スマホのブラウザ（`sessionStorage`） | タブを閉じたとき |
| QRコードの合言葉 | `camera` のメモリ | 1回使うか15分 |

## 3. シーケンス

### 3.1 QRコードを読んでから文字が出るまで

```mermaid
sequenceDiagram
  autonumber
  participant B as Macのブラウザ
  participant O as ocr
  participant C as camera
  participant P as スマホ
  participant M as mediamtx
  B->>O: POST /token
  O->>C: POST /token
  C-->>B: 合言葉とURL（ocr経由）
  Note over B: QRコードを表示
  P->>C: 準備ページを開く（8891）
  P->>C: GET /ping（8890、HTTPS）
  alt 証明書をまだ信頼していない
    C--xP: TLSの接続に失敗
    Note over P: 証明書の入れ方を表示。設定から戻ると /ping をやり直す
  end
  C-->>P: 204
  P->>C: 撮影ページを開く（8890）
  P->>C: POST /claim（合言葉）
  C-->>P: 配信用の鍵（12時間有効）
  Note over P: カメラを開いて手元に表示。まだ送らない
  P->>P: 「撮影を始める」を押す
  P->>M: POST /phone/whip（鍵、映像の条件）
  M->>C: この鍵で配信してよいか（8893）
  C-->>M: 200
  M-->>P: 受け取る条件
  P-)M: 映像（8189）
  O->>M: RTSPで映像を読む（パスワード）
  M->>C: このパスワードで読んでよいか（8893）
  C-->>M: 200
  M-)O: 映像
  par Macの画面へ
    O-)B: 状態と読めた文字（/events、毎秒約10回）
    B->>O: 1コマずつ取りに行く（/frame）
  and スマホの画面へ
    O->>C: POST /note「3行 読めました」
    P->>C: GET /note（約0.7秒ごと）
    C-->>P: 出す文
  end
```

`ocr` は、映像が来る前から約1秒おきにRTSPを開きに行きます。スマホがつながると、その次の回で読めるようになります。

### 3.2 途中で切れたとき

```mermaid
sequenceDiagram
  autonumber
  participant P as スマホ
  participant M as mediamtx
  participant C as camera
  Note over P: 切断を検知、または4〜6秒コマが送られない
  P->>P: 2秒待つ（画面を消している間は、戻るまで待つ）
  P->>M: POST /phone/whip（同じ鍵）
  M->>C: この鍵で配信してよいか
  alt 鍵が有効
    C-->>M: 200
    M-->>P: 受け取る条件
    Note over P: 撮影に戻る
  else 401が返った
    P->>C: GET /note（同じ鍵）
    alt こちらも401
      Note over P: 鍵が無効。QRコードの読み直しを案内
    else 401以外
      Note over P: cameraの再起動中などとみなし、2秒後にやり直す
    end
  end
```

「コマが止まった」ときは、カメラも放して背面カメラを開き直します。401を1回受けただけで止めないのは、`camera` が一時的に落ちている間も、MediaMTXが401を返すからです。

## 4. 状態遷移

### 4.1 撮影ページ

```mermaid
stateDiagram-v2
  state "鍵の確認" as claim
  state "カメラを開く" as opening
  state "送信前（手元に表示）" as preview
  state "接続中" as connecting
  state "撮影中" as live
  state "再接続待ち" as retry
  state "終了（やり直せる）" as stopped
  state "終了（このページでは再開できない）" as ended
  [*] --> claim
  claim --> opening: 鍵がある
  claim --> ended: 合言葉が無効で、鍵もない
  opening --> preview: まだ「撮影を始める」を押していない
  opening --> connecting: 押したことがある
  opening --> stopped: カメラを許可されない
  opening --> retry: カメラを開けない
  preview --> connecting: 「撮影を始める」
  connecting --> live: つながった
  connecting --> retry: 失敗
  connecting --> ended: 鍵が無効、H.264で送れない
  live --> retry: 切れた、コマが止まった
  live --> opening: カメラを替える
  live --> stopped: 「終了」
  retry --> opening: 2秒後、または画面に戻ったとき
  stopped --> opening: 「もう一度撮影する」
```

`camera/phone/app.js` の変数 `state` が、この状態を持ちます。図との対応は次のとおりです。

| `state` | 図の状態 |
| --- | --- |
| `opening` | 鍵の確認、カメラを開く、接続中 |
| `preview` | 送信前 |
| `live` | 撮影中 |
| `waiting` | 再接続待ち |
| `ended` | 2つの「終了」。「もう一度撮影する」ボタンの有無だけが違う |

「終了」ボタンは、再接続待ちの間も押せます。「全画面かどうか」は、この状態とは別に `fullscreen.js` が持ちます。

### 4.2 合言葉と配信用の鍵

```mermaid
stateDiagram-v2
  state "合言葉: 有効" as token
  state "合言葉: 無効" as used
  state "鍵: 有効" as key
  state "鍵: 無効" as dead
  [*] --> token: QRコードを出す
  token --> used: 15分たつ、20個を超えて押し出される
  token --> key: スマホが1回だけ引き換える
  key --> dead: 12時間たつ、別のスマホが引き換える
```

### 4.3 Macの画面

```mermaid
stateDiagram-v2
  state "接続前（QRコード）" as wait
  state "受信中" as live
  state "途切れ" as lost
  [*] --> wait
  wait --> live: 最初のコマが届く
  live --> lost: 2秒間コマが来ない
  lost --> live: コマが届く
```

「別のスマホに替える」を押すと、受信中や途切れのままでもQRコードを出します。サーバーとの接続が切れたときも、画面は「途切れ」になります。

## 5. 通信の約束

| 部品 | 受け口 | 内容 | 必要なもの |
| --- | --- | --- | --- |
| camera 8891 | `GET /`、`/phone-camera.crt` | 準備ページ、証明書 | なし |
| mediamtx 8889 | `POST /phone/whip` | 映像の条件の相談（WHIP） | 配信用の鍵 |
| mediamtx 8889 | `DELETE`（相談の答えにあるURL） | 配信の終わりを伝える | 配信用の鍵を付けて送る |
| camera 8890 | `GET /`、`/ping` | 撮影ページ、証明書が効くかの確認 | なし |
| camera 8890 | `POST /claim` | 合言葉を鍵に引き換える。無効なら410 | 合言葉 |
| camera 8890 | `GET /note` | スマホに出す文。無効なら401 | 配信用の鍵 |
| camera 8892 | `POST /token`、`GET /state` | 合言葉の発行、配信と合言葉の状態 | 決まったHostとOrigin |
| camera 8892 | `POST /note` | スマホに出す文を受け取る | 同上 |
| camera 8893 | `POST /` | MediaMTXからの認証の問い合わせ | Dockerの中からだけ |
| ocr 8080 | `GET /events`、`/frame` | 状態と文字、最新の1コマ | 決まったHostとOrigin |
| ocr 8080 | `POST /clear` | 一覧を消す | 同上 |
| ocr 8080 | `/token`、`/state`、`/qr.js` | `camera` への取り次ぎ | 同上 |

## 6. 読むコマの選び方

```mermaid
flowchart TB
  start["最新のコマを見る（毎秒10回まで）"] --> isLive{"受信中か"}
  isLive -->|"いいえ"| reset["比べる相手と印を消す"]
  isLive -->|"はい"| isNew{"新しいコマか"}
  isNew -->|"いいえ"| start
  isNew -->|"はい"| shrink["白黒の320×180に縮めて、ぼかす"]
  shrink --> moving{"直前のコマと大きく違うか"}
  moving -->|"はい、2秒未満"| skipMove["読まない（動いている途中）"]
  moving -->|"いいえ、または2秒以上"| same{"前回の結果が2回同じで、<br/>絵もそのときと同じか"}
  same -->|"はい"| skipSame["読まない（同じ絵）"]
  same -->|"いいえ"| read["OCRで読む"]
  read --> twice["前回も読めた行だけを確定し、印を付ける"]
```

動き続けていても2秒たてば読むのは、手ぶれが止まらないときに、いつまでも読めなくなるのを防ぐためです。「消去」を押した直後は、同じ絵でも読み直します。

判断は `examples/ocr/chooser.py`、2回続けて読めた行の確定は `examples/ocr/results.py` にあります。

## 7. ファイルの分担

ビルドの道具やフレームワークは使っていません。ブラウザが標準で読めるJavaScriptのモジュール（`import`）で分けています。

```text
start.sh                 証明書と .env を用意して起動する
compose.yml              3つの部品と、開くポート
camera/
  server.py              4つの受け口と起動
  keys.py                合言葉と配信用の鍵
  mediamtx.yml           MediaMTXの設定
  phone/
    setup.html .css .js  準備ページ
    index.html style.css 撮影ページの見た目
    app.js               いまの状態と、つなぎ直し
    camera.js            カメラを開く、真っ黒の判定、カメラの切り替え
    sender.js            WebRTCでの送信と、止まったときの検知
    session.js           合言葉の引き換えと、配信用の鍵の保存
    fullscreen.js        全画面と元の画面の行き来
    player.js            iPhoneの全画面で見せる絵づくり
    messages.js          画面に出す文（日本語と英語）
  pc/                    カメラだけを使うときの、QRコードの画面
examples/ocr/
  app.py                 起動と、Macの画面への受け口
  video.py               映像の受信
  chooser.py             読むコマの選び方
  reader.py              OCRと、画面に出す値
  results.py             確定した行の一覧
  index.html style.css   画面の見た目
  app.js                 状態の受け取りと画面の切り替え
  video-view.js          映像、文字の印、下の帯
  text-list.js           読み取った文字の一覧
  qr-panel.js            QRコードの表示と更新
examples/opencv/read.py  映像を読む最短の例
tests/                   自動テスト（9章）
tools/                   記事の図と、同梱の動画を作る道具
```

`server.py` と `app.py` は、`files`（`FILES`）の表にあるファイルだけを返します。画面のファイルを足したときは、この表にも足します。

撮影ページのモジュールは、次のようにつながっています。

```mermaid
flowchart TB
  app["app.js<br/>いまの状態を持つ"]
  app -->|"開く・替える・放す"| camera["camera.js"]
  app -->|"送る・止める"| sender["sender.js"]
  app -->|"入る・出る"| fullscreen["fullscreen.js"]
  app -->|"iPhoneのときだけ始める"| player["player.js"]
  camera -.->|"カメラを開き直す"| app
  sender -.->|"つながった・切れた・止まった"| app
```

点線は、`app.js` が渡した関数で結果を知らせることを表します。`session.js` と `messages.js` は、必要なモジュールがそれぞれ使います。

## 8. 壊してはいけない点

| 点 | 理由 |
| --- | --- |
| 全画面の開始は、ボタンを押した処理の中で最初に呼ぶ | 先に通信などを待つと、iPhoneが全画面を拒否する |
| 新しいカメラを開く前に、前のカメラを放す | 放さないと真っ黒になる端末がある |
| 状態の文は、映像と一緒に1枚の絵に描く | iPhoneの動画プレーヤーに、自作の文字を重ねられない |
| Macには、文字を描く前の映像を送る | OCRが状態の文まで読んでしまう |
| 映像が真っ黒かを調べるのは、送信を始める前だけ | 暗いものを撮ったときに、勝手にレンズが替わる |
| 合言葉は、読んだ直後にアドレス欄から消す | 履歴や画面に残さない |
| TLSの握手は、接続ごとのスレッドで行う | 1台が止まると、ほかも待たされる |

## 9. 自動テスト

`tests/run.sh` が、ポートを開かない専用の環境をDockerの中に作って試します。`./start.sh` で使っている途中でも動かせます。

| 種類 | 確かめること |
| --- | --- |
| `unit` | 合言葉と鍵の期限、一覧への加え方、読むコマの選び方、外に開いているポート |
| `api` | 5章の約束。断るべき要求を断るか |
| `demo` | 同梱の動画の12行が、すべて正しく読めるか |
| `phone` | Chromiumの疑似カメラをスマホ役にして、QRコードから文字が出るまでと、各ボタン、案内の文 |
| `qr` | 画面のQRコードが、発行したURLと同じか |
| `recover` | 撮影中に `camera` や `mediamtx` を止めても、自動で戻るか |

iPhoneのSafariは、自動テストでは動かせません。次の5つは、実機で確かめます。

1. QRコードを読み、「撮影を始める」で全画面になる。
2. 横に倒しても、映像と状態の文が出る。
3. 「カメラを替える」で映像が切り替わる。
4. 画面を一度消して戻すと、自動でつながる。
5. 「終了」から「もう一度撮影する」で再開できる。

## 10. 使っている部品の版

2026年12月31日に、各配布元で確かめた結果です。

| 部品 | 使っている版 | 最新 | 補足 |
| --- | --- | --- | --- |
| MediaMTX | 1.23.0 | 1.23.0 | |
| RapidOCR | 3.10.1 | 3.10.1 | |
| ONNX Runtime | 1.32.0 | 1.32.0 | |
| OpenCV（headless） | 5.1.0.95 | 5.1.0.95 | |
| Python | 3.14 | 3.15 | ONNX Runtimeに3.15用の配布物がまだない |
| Playwright（試験用） | 1.66.1 | 1.66.1 | |
| qrcode-terminal | 0.12.0 | 0.12.0（2018年） | QRコードの計算だけを使う |
