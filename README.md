# アプリを入れずに、スマホのカメラ映像をリアルタイムでサーバーに送る仕組みを構築してみた

AIに目の前のものを見せたいとき、手元のスマホをそのままカメラにできないかと考えました。ただ、使う人にアプリを入れてもらったり、接続先を画面に打ち込んでもらったりするのは避けたいところです。スマホ側の操作をどこまで減らせるのか、実際に作って確かめました。

できたのは、サーバー役のMacの画面に出したQRコードをiPhoneで読むと、Safariがカメラになり、撮っている映像がMacのDockerで動くプログラムに届き続ける仕組みです。

![iPhoneで撮った文字を、Docker内のOCRが読み取っているMacの画面](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/iphone-to-docker.gif)

iPhone 16 Proをディスプレイに向け、映した文字をMac側で読み取っています。途中の待ち時間を4秒ほど切り詰めましたが、早送りはしていません。

本当はAIエージェントに映像を渡したいのですが、組み込むと課金が発生します。このPoCではそれを避け、AIの代わりに、画像から文字を読み取るOCRを使いました。OCRならMacの中だけで動きますし、映像がぼやけていれば読み間違えるので、届いた映像の良し悪しも分かります。AIエージェントにつなぐところまでは、まだ試していません。

最終的な構成は、次の図のようになりました。

![スマホで撮った映像がMediaMTXを通ってOCRに届き、読んだ文字がMacのブラウザに出て、行数がスマホに戻るまでの動く構成図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/architecture.gif)

流れているカードが、スマホで撮った映像です。映像はまずWebRTCという方式でMacに届き、MediaMTXという中継用のサーバーがRTSPという別の方式に変えて、OCRに渡します。読み取った文字はMacのブラウザに並び、読めた行数はスマホの画面にも戻ってきます。WebRTCとRTSPが何なのか、なぜ途中で変えるのかは、この後で説明します。

コードは [aRaikoFunakami/phone-camera-rtsp](https://github.com/aRaikoFunakami/phone-camera-rtsp) に置きました。部品どうしのやり取りや状態の移り変わりは、[設計書](https://github.com/aRaikoFunakami/phone-camera-rtsp/blob/main/docs/design.md) に図でまとめています。Dockerの基本的な使い方は知っているものとして書いています。

## スマホでの操作はQRコードを読んでボタンを押すだけ

スマホの映像をサーバーに送る配信アプリはすでにありますが、使い始める前に、アプリをインストールし、送り先のサーバーのアドレスなどを設定画面に打ち込む必要があります。今回の仕組みでは、このどちらもなくなりました。

![配信アプリではストアで探してインストールし、送り先を打ち込んでから撮影するのに対し、今回はQRコードを読んでボタンを押すと撮影が始まることを、手の動きで比べた動画](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/steps.gif)

左右とも、カメラの使用許可を求められた場合の流れです。操作の違いを示すために描いたもので、かかる時間を測って比べたわけではありません。

スマホですることは2つです。Macの画面に出ているQRコードを標準カメラで読み、開いたページで「撮影を始める」を押します。送り先も、接続を許可するための合言葉もQRコードに入っているので、アドレスやパスワードを打ち込むことはありません。Safariがカメラの使用許可を求めてきたときは、「許可」も押します。

### PoCの制限: 初めてつなぐときは証明書を入れる

ただし、いまの作りでは、iPhoneを初めてつなぐときに限り、もう一つ準備が要ります。

スマホのブラウザは、本物だと確認できたサーバーのページにしかカメラを使わせてくれません。その確認に使う身分証が証明書です。このPoCでは正式な証明書を取らず、自作したもので代用しました。そのため、自作の証明書を信用するよう、iPhoneに設定しなければなりません。

![初回だけ必要な、証明書を入れて信頼をオンにするまでの操作](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/certificate.png)

QRコードを読んでから撮影が始まるまで、初回は3分ほどかかりました。正式な証明書を使えば、この準備は不要になるはずです。詳しくは「HTTPS接続のための自己証明書の作成」に書きます。

## WebRTCによるブラウザからの映像送信

配信アプリのほかに、iPhoneをMacのカメラとして使う「連係カメラ」という機能も検討しました。こちらは映像がMacまでしか来ません。MacのDockerは、Macの上で動く仮想のLinuxの中でコンテナを動かしていて、Macにつながっているカメラをコンテナから[直接は使えない](https://docs.docker.com/desktop/troubleshoot-and-support/faqs/general/)からです。配信アプリも連係カメラも検討しただけで、実際に動かして比べたわけではありません。

そこで選んだのが、ブラウザです。スマホのブラウザにはWebRTCという仕組みが入っています。ブラウザでビデオ会議ができるのはこれのおかげで、カメラの映像を、撮ったそばから相手に送れます。動画ファイルにしてから送るのと違い、撮り終わるのを待つ必要がありません。

## MediaMTXによるRTSPへの変換

WebRTCで届いた映像は、そのままではOCRやAIのプログラムから扱いにくいものです。WebRTCでは、映像を送り始める前に「この形式で送れます」「では、ここへ送ってください」という相談を済ませます。WebRTCのまま受け取るなら、プログラムの側もこの相談ができなければなりません。

そこで、間に [MediaMTX](https://github.com/bluenviron/mediamtx) を置き、RTSPに変えてもらうことにしました。RTSPは監視カメラなどで使われている、映像を配るための決まりです。`rtsp://` で始まるURLを指定すると、映像が流れてきます。

![WebRTCは条件を相談してから映像を送り、RTSPはURLを指定して映像を取りに行くことを比べた図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/webrtc-rtsp.png)

RTSPにした理由は、読む側が楽だからです。PythonのOpenCVなら、動画ファイルのパスを渡すところにURLを書けば映像を読めます。いまのOCRをAIに置き換えるときも、同じURLを読めば済みます。

## RapidOCRによる文字の読み取り

RTSPで受け取った映像から文字を読むのが、[RapidOCR](https://github.com/RapidAI/RapidOCR) というPythonのライブラリです。画像を1枚渡すと、写っている文字を行ごとに返します。読み取りは次の順で進みます。

![カメラの1コマから3行の文字を同時に見つけ、1行ずつ切り出して、文字と座標と確からしさに変える動画](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/ocr-steps.gif)

左の画像は同梱の動画の1コマで、右の文字と数値は実際に読み取った結果です。動きは説明のためにゆっくりにしました。

1コマに何行写っていても、場所を1つずつ指定する必要はありません。呼び出しは1回で済みます。

```python
from rapidocr import RapidOCR

ocr = RapidOCR(params={"Global.use_cls": False, "Det.limit_type": "max", "Det.limit_side_len": 640})
result = ocr(frame)
if result.txts:
    for text, box, score in zip(result.txts, result.boxes, result.scores):
        print(text, box[0], score)
```

`frame` は映像の1コマです。図と同じコマを渡すと、次のように出ました。

```text
本日の会議室は302です [197. 224.] 0.99994
受付は10時から [191. 334.] 0.99989
TEL 03-1234-5678 [185. 422.] 0.99896
```

左から、文字、行の左上の座標、確からしさです。座標は画像の左上を基準にしたピクセル数で、`box` には四隅の分が入っています。このPoCでは、文字をMacの画面の一覧に並べ、座標は、映像の中の読めた文字に印を付けるのに使いました。確からしさは0から1までの値です。0.8に届かない行は、読み間違いのおそれがあるとみなし、一覧に入れません。

RapidOCRの主な機能と、今回使ったかどうかは次のとおりです。

| 機能 | 今回の使い方 |
| --- | --- |
| 文字の場所を探す | 使った。画像の長い辺を640ピクセルに縮めてから探す |
| 上下が逆さの行を見つけて直す | 使っていない |
| 切り出した行を文字に変える | 使った。標準のモデルで、日本語も英語も読める |
| 単語や1文字ごとの座標を返す | 使っていない。印を付けるには行の座標で足りる |
| 結果をJSONやMarkdownに変える | 使っていない |

逆さの行を直す機能はオフにしたので、紙を上下逆に映すと読めません。図のコマを180度回して試すと、オフのままでは1行も正しく読めず、オンにすると3行とも読めました。逆さに映るものを読むなら、`Global.use_cls` を `True` にしてください。

RapidOCRが返すのは文字と場所までです。`TEL 03-1234-5678` が受付の電話番号だといった意味は分かりません。そこまで判断させるには、OCRをAIに置き換えることになります。

冒頭の構成図にあるもう一つの部品 `camera` は、QRコードや撮影ページを出す自作の小さなサーバーです。接続してよいスマホかどうかも、ここで確かめます。

## HTTPS接続のための自己証明書の作成

ブラウザがカメラを使わせてくれるのは、[HTTPSなどの安全な接続で開いたページ](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)だけです。HTTPSの中では、TLSという仕組みが、通信の暗号化と、つないだ相手が本物かどうかの確認を受け持っています。相手の確認に使うのが、サーバーの証明書です。

証明書は、発行元が信用できなければ意味がありません。スマホには、信用してよい発行元（認証局といいます）の一覧が最初から入っています。普段見ているWebサイトは、この一覧にある認証局から正式な証明書をもらっているので、見る側は何も設定しなくてもつながります。

今回の仕組みも、同じようにすれば初回の証明書の操作はなくせるはずです。自分のドメイン（`example.com` のような、インターネットで通じる名前）を用意し、認証局から証明書をもらってサーバーに置けば、初めてのスマホでもQRコードを読むだけで撮影ページが開きます。多くの人に使ってもらうなら、こちらを選ぶべきでしょう。

PoCでは、そこまで用意しませんでした。サーバーは手元のMacで、名前も `my-mac.local` のような、同じネットワークの中でしか通じないものです。こうした名前には、一覧にある認証局は証明書を発行してくれません。そこで、Macの中に自分専用の認証局を作って証明書を発行し、「この発行元も信用する」とiPhoneに登録しました。初回に必要な操作は、この登録です。

手元のサーバーに、証明書付きのURLをインターネット側から付けてくれるトンネルサービスもあります。これも登録の手間を省けますが、使いませんでした。自作の証明書なら面倒は残るものの、ページも映像も同じWi-Fiの中だけでやり取りできます。

### opensslでの作り方と鍵の管理

証明書は、`start.sh` が `openssl` コマンドで作ります。手順だけを抜き出すと、次のようになります。

```bash
# 1. 自分専用の認証局を作る
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout ca.key -out ca.crt \
  -subj "/CN=Phone Camera" -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign"

# 2. サーバーの鍵と、証明書の申請書を作る
openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=my-mac.local"

# 3. サーバーの名前とIPアドレスを書き、認証局の鍵で署名する
printf 'subjectAltName=DNS:my-mac.local,IP:192.168.1.20\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' > server.ext
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -days 365 -sha256 \
  -set_serial "0x$(openssl rand -hex 8)" -extfile server.ext -out server.crt

# 4. 認証局の鍵を捨てる
rm ca.key
```

3で書くのは、スマホがつなぐ宛先です。Macの名前と、IPアドレス（ネットワークの中で機器に付く番号）の両方を入れました。ここにない宛先でつなぐと、証明書が合わず、本物のサーバーとして扱われません。

できたファイルのうち、秘密にするのは名前が `.key` で終わる2つです。

| ファイル | 役割 | 扱い |
| --- | --- | --- |
| `ca.key` | 認証局の鍵 | 署名したらすぐに捨てる |
| `server.key` | サーバーの鍵 | Macの中だけに置く |
| `server.crt` | サーバーの証明書 | つないできた相手に見せる |
| `ca.crt` | 認証局の証明書 | iPhoneに入れる |

`ca.key` を残さないのは、盗まれたときの被害が大きいからです。認証局を登録したiPhoneは、そこが発行した証明書なら、どのサイトを名乗るものでも受け入れてしまいます。鍵を盗んだ人は、偽のサイトを本物に見せかけられます。

`server.key` は、動かしている間ずっと必要なので捨てられません。`.local` フォルダに自分だけが読める設定で置き、Gitの管理から外しました。コンテナにも、イメージに含めず、読み取り専用で渡しています。

一度作った証明書は、次の起動でも使います。残りの期限が7日を切ったときと、QRコードに入れる宛先が変わったときは、`start.sh` が認証局から作り直します。そのときは、iPhoneにも入れ直しが必要です。

## QRコードの作成

証明書で確かめられるのは、スマホから見て、つないだMacが本物かどうかです。Macの側からも、映像を送ってきたのが許可したスマホなのかを確かめなければなりません。宛先だけで送れるようにすると、同じWi-Fiにいる別の人が、自分の映像を送り込めてしまいます。

パスワードを決めて、スマホで打ち込んでもらえば防げます。しかし、それでは減らしたはずの文字入力が戻ってきます。そこで、合言葉もQRコードに入れました。QRコードの中身は、次のようなURLです。

```text
http://my-mac.local:8891/#(ランダムな合言葉)
```

`#` より前が宛先、後ろが合言葉です。最初に開くページは、証明書を入れる前のスマホでも見られるように、HTTPSにしていません。通信が暗号化されないので、合言葉は `#` の後ろに置きました。ブラウザは、URLの `#` から後ろをサーバーに送りません。合言葉を渡すのは、HTTPSの撮影ページに移ってからです。

QRコードは画面に出しておくものなので、写真に撮られることも考えました。合言葉は1回使うか、15分たつと無効になります。無効になると、画面のQRコードは自動で新しいものに替わります。

### 使ったライブラリと描き方

合言葉は、`camera` がPythonの `secrets` で作ります。推測されにくい文字列を作るための、標準ライブラリです。

```python
token = secrets.token_urlsafe(16)
```

これを宛先とつないだURLを、MacのブラウザがQRコードにします。白黒の並びの計算には、npmの [qrcode-terminal](https://github.com/gtanner/qrcode-terminal) 0.12.0に入っているJavaScriptのコードを使いました。もともとはターミナルに文字でQRコードを出すライブラリですが、計算の部分だけを取り出し、描くのはSVGにしています。

```javascript
const code = new QRCode(-1, 0); // 大きさは自動、誤り訂正はM
code.addData(url);
code.make();

const count = code.getModuleCount();
let squares = "";
for (let y = 0; y < count; y++) {
  for (let x = 0; x < count; x++) {
    if (code.isDark(y, x)) squares += `M${x + 4} ${y + 4}h1v1h-1z`;
  }
}
```

黒いマスを1つずつ、SVGの四角形にしているだけです。`4` を足しているのは、読み取りに必要な余白を周りに空けるためです。できた `squares` をSVGの `<path>` に渡すと、QRコードになります。

たとえば `http://my-mac.local:8891/#EXAMPLE-NOT-A-REAL-KEY` というURLからは、次のQRコードができます。合言葉は説明用なので、読み取ってもつながりません。

<img src="https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/qr-example.png" width="240" alt="説明用のURLから作ったQRコードの例">

実際の画面では、3つの角にある目印の色と形を少し変えています。

## 動作確認の手順

私が確認したのは、次の組み合わせだけです。

- Mac（Apple M3 Pro）、macOS 26.5.2
- Colima 0.10.3（CPU 8個、メモリ16GB）、Docker Engine 29.5.2、Docker Compose 2.40.2
- iPhone 16 Pro、iOS 27.2.1、Safari
- MediaMTX 1.23.0、RapidOCR 3.10.1（モデルを動かす部品はONNX Runtime 1.32.0）

Docker DesktopとAndroidの実機では動かしていません。起動スクリプトはmacOSのコマンドを使っているので、LinuxやWindowsではそのまま動きません。

### まずスマホなしで

同梱の動画をカメラの代わりに読ませると、証明書を入れなくてもOCRの動きを見られます。

```bash
git clone https://github.com/aRaikoFunakami/phone-camera-rtsp.git
cd phone-camera-rtsp
docker compose up demo
```

`OCR ready` と出たら、Macのブラウザで http://localhost:8080 を開いてください。動画の文字に印が付き、右の一覧に行が増えていきます。`Ctrl+C` で止まります。

### iPhoneをつなぐ

MacとiPhoneを同じWi-Fiにつなぎ、Macで起動スクリプトを実行します。

```bash
./start.sh
```

http://localhost:8080 を開くとQRコードが出るので、iPhoneの標準カメラで読み、Safariで開きます。初回だけ、次の画面になります。

<img src="https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/phone-setup.png" width="320" alt="スマホに表示される、証明書を入れる3つの手順">

1. 「ダウンロード」を押し、確認が出たら「許可」を押します。
2. 設定アプリを開き、上のほうに出ている「プロファイルがダウンロード済み」からインストールします。ここでパスコードを入力します。
3. 設定アプリの「一般」>「情報」>「証明書信頼設定」を開き、`Phone Camera` で始まる証明書をオンにします。
4. Safariに戻ると撮影ページに進みます。カメラの使用を許可し、「撮影を始める」を押します。

3を忘れると撮影ページに進めません。インストールしただけでは、iPhoneはまだこの証明書を信用しないからです。[Appleの説明](https://support.apple.com/ja-jp/102390)にも、手動で入れた証明書は別に設定が必要だとあります。

![iPhoneの映像から銘板の文字を読み取ったMacの画面](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/iphone-live.png)

手近に撮るものがなければ、Macの画面にある「見本を開く」を押してください。冒頭の動画で映している文字が、別のタブに出ます。

ほかの人もいるネットワークで使うなら、証明書が途中ですり替えられていないかも確かめられます。この証明書は、HTTPSが使えるようになる前に受け取るので、暗号化されていない通信で届くからです。QRコードの下の「証明書が本物かを確かめる」を開くと、証明書の中身から計算した長い値が出ます。iPhoneの証明書の詳細にあるSHA-256の値と同じなら、すり替えられていません。

### つながらないとき

「このQRコードは、もう使えません」と出たら、Macの画面に出ている新しいQRコードを読んでください。

QRコードを読んでもページが開かないときは、MacとiPhoneが同じWi-Fiにいるかを確かめてください。来客用のWi-Fiには、つないだ機器どうしの通信を止めているものがあり、その場合は使えません。

同じWi-Fiなのに開かないなら、`./start.sh --ip` で起動し直すと直ることがあります。QRコードに入れる宛先が、Macの名前からIPアドレスに変わります。このとき証明書が作り直されたら、iPhoneにも入れ直してください。

昨日まで使えていたのに映像が来なくなったときは、MacのIPアドレスが変わったのかもしれません。`./start.sh` をもう一度実行すると、新しい番号で動き始めます。

### 使い終わったら

iPhoneの「設定」>「一般」>「VPNとデバイス管理」で、`Phone Camera` で始まるプロファイルを削除してください。Mac側は、次のコマンドでコンテナと、つないだスマホの記録を消せます。

```bash
docker compose down -v
```

## OCRをAIに置き換える方法

映像を読むコードは、短く書くとこれだけです（[`examples/opencv/read.py`](https://github.com/aRaikoFunakami/phone-camera-rtsp/blob/main/examples/opencv/read.py)）。

```python
import os
import time

import cv2

while True:
    cap = cv2.VideoCapture(os.environ["CAMERA_URL"])
    while cap.isOpened():
        ok, frame = cap.read()
        if not ok:  # スマホを替えたときなどに途切れる。開き直せば続きが届く
            break
        print(frame.shape, flush=True)
    cap.release()
    time.sleep(1)
```

`frame` に1コマ分の画像が入るので、`print` の代わりにAIへ渡す処理を書きます。映像は毎秒30コマ来ます。全部をAIに送ると利用料がかさむおそれがあるので、間引いてください。私がOCRでどう間引いたかは、後の「処理速度と読み取り精度」に書きました。

自分のプログラムが別のComposeプロジェクトにあるなら、同じDockerネットワークに入れて、RTSPのURLを渡します。

```yaml
services:
  app:
    build: .
    environment:
      CAMERA_URL: rtsp://reader:${READER_PASS}@mediamtx:8654/phone
    networks: [default, camera]

networks:
  camera:
    name: phone-camera-rtsp_default
    external: true
```

`READER_PASS` は映像を読むためのパスワードで、`start.sh` が作って `.env` に書いています。起動するときにそのファイルを指定してください。

```bash
docker compose --env-file ../phone-camera-rtsp/.env up
```

iPhoneで撮影している間に `(720, 1280, 3)` のような行が流れ続ければ、映像を読めています。

OCRの画面が要らなければ、`./start.sh camera` で起動して http://localhost:8892 のQRコードを使います。Dockerの外、Macの上で直接動かすプログラムから読むなら、URLの `mediamtx` を `127.0.0.1` に変えてください。

## 開発中に起きた問題と対処

### MediaMTX付属ページの映像形式

MediaMTXには、ブラウザから映像を送るためのページが付いてきます。最初はこれをスマホで開いていましたが、始まるのは前面カメラで、背面カメラは画面が黒くなることがありました。映像を受信側で読めない問題もありました。

読めなかったのは、映像の圧縮方式が合っていなかったからです。映像はそのままだと大きすぎるので、コーデックと呼ばれる方式で圧縮して送ります。どれを使うかは、WebRTCで映像を送る前の相談で決まります。このときはAV1という方式が選ばれていましたが、受け取る側がAV1を読めませんでした。

結局、撮影ページは自分で作りました。背面カメラを指定し、相談に出すコーデックをH.264だけにしています。

```javascript
const stream = await navigator.mediaDevices.getUserMedia({
  audio: false,
  video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
});
const h264 = RTCRtpSender.getCapabilities("video").codecs
  .filter(c => c.mimeType === "video/H264");
pc.addTransceiver(stream.getVideoTracks()[0], { direction: "sendonly", streams: [stream] })
  .setCodecPreferences(h264);
```

黒い画面のほうは、原因がまだ分かっていません。前に使ったカメラを止めてから次を開き、それでも黒ければ別の背面カメラを順に試すようにしています。

### コンテナ内のIPアドレスとスマホからの接続

WebRTCの相談では、映像の宛先になるIPアドレスも伝えます。MediaMTXはコンテナの中にいるため、自分のIPアドレスを調べると、Dockerの中でしか通じない番号が返ってきます。それをそのままスマホに教えても、映像は届きません。

![Dockerの中のIPアドレス宛てでは届かず、MacのIPアドレス宛てなら届くことを示す図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/address.png)

`start.sh` でMacのIPアドレスを調べ、MediaMTXにはそちらを伝えさせています（図の番号は例です）。

もう一つ、映像はTCPで受けることにしました。WebRTCの映像は普通、UDPという方式で送ります。届いたかどうかを確かめずに送り続けるので、遅れにくいからです。しかしMacのDocker環境には、コンテナまでUDPを通さない設定のものがあります。TCPは、届かなかった分を送り直す方式です。電波が悪いと、送り直しを待つ分だけ遅れるかもしれませんが、つながらないよりはよいと判断しました。

### 動画撮影UIのフルスクリーン起動

QRコードを読んだら、すぐ全画面で撮影を始めたいと思っていました。ところがiPhoneでは、画面に触れる操作がないと全画面にできません。「撮影を始める」ボタンを置いたのはそのためです。一度押せば、あとはiPhoneを横に倒すだけで全画面になります。

全画面にできるのも、ページではなく動画だけです。iPhone標準の動画プレーヤーに切り替わるので、自作のボタンや文字は重ねられません。そこで、「3行 読めました」や「つなぎ直しています」という文字を映像と一緒に1枚の絵に描き、動画として再生しています。

撮影中に画面へ触れると、プレーヤーの一時停止ボタンが出ます。気にはなりますが、消す方法は見つからず、押しても送信は止まらないので、そのままにしました。

## 処理速度と読み取り精度

スマホで撮った映像がコンテナに届くまでは、約0.11秒でした。いまのコードの前に作った試作版で4回測った値で、0.05秒ほどの誤差があります。いまのコードでは、iPhoneから1280×720の映像が毎秒30コマで届き、通信量は約2.4Mbps、1分で約18MBでした。

RapidOCRはGPUを使わずに動かし、CPUは4個までに制限しました。

| 映したもの | 1回の読み取り |
| --- | --- |
| iPhoneで撮った見本（2〜4行） | おおむね80〜130ミリ秒 |
| iPhoneで撮った22行の文字 | 約800ミリ秒 |
| 同梱の動画（全12行、3回測った中央値） | 100〜200ミリ秒 |

速いときでも1回に約80ミリ秒かかるので、毎秒30コマは読み切れません。もっとも、同じ紙を映している間は、何度読んでも結果は同じです。そこで、毎秒10回まで絵の変化を調べ、前に読んだ絵と同じなら読まず、スマホや紙が動いている間も読まないことにしました。止まった絵を読み、2回続けて同じ文字になったら一覧に加えます。

![同じ絵と動いている途中の絵を飛ばし、止まった絵だけを2回読む図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/ocr-frames.png)

同梱の動画では、調べたコマの96%を読まずに済ませて、12行すべてを正しく読めました。iPhoneで撮った冒頭の動画では、省けたのは65〜84%です。

苦手なのは、小さい文字と手ぶれの組み合わせです。評価用に作ったぶれた画像では、小さい文字の誤り率が約40%になりました。大きい文字にはほとんど影響しません。

## 未確認の点と制限

- 10分を超える連続撮影と、AIエージェントへの接続は試していません。
- つなげるスマホは1台だけです。
- 撮影中に画面を消したり、別のアプリに切り替えたりすると、映像は止まります。

## ライセンスと参考資料

このリポジトリのコードはMIT Licenseです。使っている部品のライセンスは [THIRD_PARTY_NOTICES.md](https://github.com/aRaikoFunakami/phone-camera-rtsp/blob/main/THIRD_PARTY_NOTICES.md) に記載しています。

- [MediaMTX: WebRTC clients](https://mediamtx.org/docs/publish/webrtc-clients)
- [MDN: MediaDevices.getUserMedia()](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [Docker Desktop: FAQ](https://docs.docker.com/desktop/troubleshoot-and-support/faqs/general/)
- [Apple: 手動でインストールした証明書プロファイルを信頼する](https://support.apple.com/ja-jp/102390)
- [Can I use: requestFullscreen](https://caniuse.com/mdn-api_element_requestfullscreen)
