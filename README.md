# MacのDockerからカメラが使えないので、スマホのブラウザをRTSPカメラにした

Dockerの中で動くAIアプリに、目の前の映像をリアルタイムで見せたい。ところがMacでは、コンテナを起動するときにカメラを指定しても、LinuxのPCのようには渡せません。

そこで、スマホのブラウザで撮った映像をコンテナへ送り、アプリからはRTSPのURLとして読めるようにしました。スマホに専用アプリは入れません。代わりに、最初の1回だけ証明書を入れます。

![iPhoneで撮った文字を、Docker内のOCRが読み取っているMacの画面](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/iphone-to-docker.gif)

iPhone 16 Proでディスプレイの文字を撮り、コンテナ内のOCRで読んでいるところです。待ち時間を約4秒切り詰めていますが、再生速度は変えていません。

コードは [aRaikoFunakami/phone-camera-rtsp](https://github.com/aRaikoFunakami/phone-camera-rtsp) にあります。

## スマホなしで動かす

カメラをつなぐ前に、同梱の動画でOCRの部分だけを動かせます。証明書は要りません。

```bash
git clone https://github.com/aRaikoFunakami/phone-camera-rtsp.git
cd phone-camera-rtsp
docker compose up demo
```

`OCR ready` と表示されたら、Macのブラウザで http://localhost:8080 を開きます。動画の文字に印が付き、右の一覧に行が増えれば動いています。`Ctrl+C` で止まります。

## 動作環境

DockerとPythonやCLIの基本操作を知っていれば読み進められます。WebRTCや証明書の知識は前提にしていません。

確認した環境は次のとおりです。

- Mac（Apple M3 Pro）、macOS 26.5.2
- Colima 0.10.3（CPU 8個、メモリ16GB）、Docker Engine 29.5.2、Docker Compose 2.40.2
- iPhone 16 Pro、iOS 27.2.1、Safari
- MediaMTX 1.23.0、RapidOCR 3.10.1、ONNX Runtime 1.32.0

Docker DesktopとAndroidの実機では確認していません。`start.sh` はmacOSのコマンドを使うため、LinuxとWindowsでは動きません。

## カメラを直接渡せない理由

LinuxのPCなら、`docker run --device /dev/video0` でカメラをコンテナに渡せます。MacのDockerは、Macの上で動くLinuxの仮想マシンの中でコンテナを動かします。Macにつないだカメラは仮想マシンからは見えず、渡す元になる `/dev/video0` がありません。

Docker Desktopの[FAQ](https://docs.docker.com/desktop/troubleshoot-and-support/faqs/general/)にも、USB機器を直接渡す機能はないと書かれています。

ほかの方法は、次の理由で採用しませんでした。いずれも検討だけで、動作は試していません。

- **USB/IP**: Docker Desktopには、USB機器をネットワーク越しに渡す[機能](https://docs.docker.com/desktop/features/usbip/)があります。USB/IPのサーバーを別に用意する必要があり、使っているColimaの機能でもありません。
- **連係カメラ**: iPhoneをMacのカメラにできます。映像が届くのはMacまでなので、コンテナへ渡す問題は残ります。
- **スマホの配信アプリ**: Larix Broadcasterなどで映像を送れます。使う人ごとにアプリの導入と送信先の入力が必要です。

映像をネットワークで送れば、カメラが仮想マシンから見えなくてもコンテナに届きます。スマホのブラウザは、カメラの取得（`getUserMedia`）と低遅延の送信（WebRTC）を標準で備えているので、これを使います。

## 映像の通り道

![スマホからWebRTCでMediaMTXへ、MediaMTXからRTSPでアプリへ映像が流れる構成図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/architecture.gif)

スマホからはWebRTCで送り、[MediaMTX](https://github.com/bluenviron/mediamtx)がRTSPに変えます。WebRTCのままアプリに渡すと、受信側にもWebRTCの実装が必要です。RTSPなら、OpenCVやFFmpegがURLを指定するだけで読めます。

`camera` は、QRコードの表示、証明書の配布、接続の認証を受け持つ小さなサーバーです。OCRの部分は、自分のアプリに置き換えられます。

### 証明書が必要な理由

ブラウザの `getUserMedia` は、[HTTPSなどの安全な接続でしか使えません](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)。`http://192.168.x.x` で開いたページからは、カメラを使えません。

LAN内だけで使う `.local` の名前やプライベートIPアドレスには、公開の認証局から証明書を発行してもらえません。そこで、Macで認証局を作り、その証明書をスマホに信頼させます。外部のトンネルサービスを使ってHTTPSにする方法もありますが、採用していません。証明書を入れる手間がかかる代わりに、ページも映像もLANの中だけでやり取りできます。

![初回は証明書を入れてから撮影し、2回目はQRコードを読むだけで撮影に進む流れ](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/certificate.png)

スマホに認証局を信頼させると、その認証局の署名した証明書はどのサイトのものでも通ります。`start.sh` は、Mac用の証明書に署名した直後に認証局の秘密鍵を捨て、あとから別の証明書を作れないようにしています。

## iPhoneをつなぐ

MacとiPhoneを同じWi-Fiにつなぎ、Macで次を実行します。

```bash
./start.sh
```

http://localhost:8080 を開くと、冒頭の動画の最初に映っているQRコードの画面が出ます。iPhoneの標準カメラでQRコードを読み、Safariで開きます。初回は、証明書を入れる手順が表示されます。

<img src="https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/phone-setup.png" width="320" alt="スマホに表示される、証明書を入れる3つの手順">

1. 「ダウンロード」を押し、確認が出たら「許可」を押します。
2. 設定アプリを開き、上のほうに出る「プロファイルがダウンロード済み」からインストールします。iPhoneのパスコードを入力します。
3. 設定アプリの「一般」>「情報」>「証明書信頼設定」で、`Phone Camera` で始まる証明書をオンにします。
4. Safariに戻ると撮影ページへ進みます。カメラの使用を許可し、「撮影を始める」を押します。

手順3を飛ばすと、証明書は入っていてもHTTPSの接続には使われません。[Appleのサポート文書](https://support.apple.com/ja-jp/102390)にも、手動で入れた証明書は信頼の設定が別に必要だと書かれています。

証明書は暗号化されていないHTTPで配ります。途中ですり替えられていないかを確かめるときは、QRコードの下の「証明書が本物かを確かめる」を開き、iPhoneに表示される指紋と見比べてください。

QRコードを読んでから撮影が始まるまで、初回は約3分でした。2回目からは、QRコードを読んで「撮影を始める」を押すだけです。

![iPhoneの映像から銘板の文字を読み取ったMacの画面](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/iphone-live.png)

「見本を開く」を押すと、撮影用の文字が別のタブに出ます。手近に撮るものがないときに使えます。

### つながらないとき

| 症状 | 確かめること |
| --- | --- |
| QRコードのページが開かない | 同じWi-Fiにいるか。来客用のWi-Fiなど、端末どうしの通信を止めるネットワークでは使えない |
| 同じWi-Fiなのに開かない | `./start.sh --ip` で起動し直す。QRコードの宛先が、Macの名前からIPアドレスに変わる |
| 準備ページから進まない | 「証明書信頼設定」のスイッチ |
| 前は使えたのに、映像が届かない | MacのIPアドレスが変わっていないか。`./start.sh` をもう一度実行する |

`--ip` に切り替えると、証明書が作り直されることがあります。その場合は、iPhoneにも入れ直します。

## 自分のアプリから読む

OpenCVで読む最小の例が [`examples/opencv/read.py`](https://github.com/aRaikoFunakami/phone-camera-rtsp/blob/main/examples/opencv/read.py) です。

```python
import os, time
import cv2

while True:
    cap = cv2.VideoCapture(os.environ["CAMERA_URL"])
    while cap.isOpened():
        ok, frame = cap.read()
        if not ok:   # スマホを替えたときなどに途切れる。開き直せば続きが届く
            break
        print(frame.shape, flush=True)
    cap.release()
    time.sleep(1)
```

別のComposeプロジェクトにあるアプリからは、ネットワークに参加してURLを渡します。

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

パスワードは `start.sh` が作り、`.env` の `READER_PASS` に書きます。起動するときに、このファイルを指定します。

```bash
docker compose --env-file ../phone-camera-rtsp/.env up
```

iPhoneで撮影している間に `(720, 1280, 3)` のような行が流れ続ければ、映像を読めています。縦に構えると、縦と横の数字が入れ替わります。

OCRの画面が要らないときは `./start.sh camera` で起動し、http://localhost:8892 のQRコードを使います。コンテナではなくMac上のプログラムから読むときは、ホスト名を `127.0.0.1` にします。

## 作る途中で起きた問題

最初は、MediaMTXに付属する配信ページをスマホで開いていました。このページでは、前面カメラで始まる、映像の圧縮方式にAV1が選ばれて受信側で読めない、背面カメラが黒い画面になる、という問題が出ました。この3つを避けるため、撮影ページを自作しました。

前面カメラは `facingMode` の指定で、AV1は `setCodecPreferences` でH.264だけを候補にして避けました。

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

背面カメラが黒くなる原因は特定できていません。対策として、前に使ったカメラを止めてから次を開き、映像が黒いままなら別の背面カメラを順に開きます。

### コンテナのIPアドレスはスマホから届かない

WebRTCは、映像の送り先の候補を相手に伝えてからつなぎます。MediaMTXがコンテナの中で調べたIPアドレスを伝えても、スマホからは届きません。`start.sh` がMacのIPアドレスを調べ、それを候補として渡しています。

映像はUDPではなくTCPで受けます。MacのDocker環境には、コンテナへUDPを通さない設定のものがあるためです。Wi-Fiが不安定な場所では、失われたデータの再送を待つ分、UDPより遅れが増える可能性があります。

### コンテナを再起動すると、スマホが戻れない

QRコードには1回だけ使えるトークンが入っていて、撮影ページはそれを配信用の鍵に引き換えます。当初は鍵をメモリだけに置いていたため、`camera` コンテナを再起動すると鍵が無効になり、QRコードの読み直しが必要でした。

いまは鍵のハッシュと期限をボリュームに残しています。擬似的なスマホを使った試験では、`camera` とMediaMTXを再起動してから8秒で、何も操作せずに映像が戻りました。

### iPhoneでは、動画だけしか全画面にできない

iPhoneのSafariで全画面にすると、標準の動画プレーヤーに切り替わります。自作のボタンや文字は重ねられません。

「3行 読めました」や「つなぎ直しています」といった状態は、映像と一緒に `canvas` へ描き、それを動画として再生して見せています。Macへ送るのは、文字を描く前の映像です。全画面で映像をタップすると一時停止ボタンが出ますが、押しても送信は止まりません。

## 遅延とOCRの速さ

スマホで撮った映像がコンテナに届くまでは、約0.11秒でした。この仕組みの試作版で4回測った値で、誤差は±0.05秒ほどです。公開版の実機では、1280×720、毎秒30コマ、約2.4Mbpsで届いていました。

OCRには[RapidOCR](https://github.com/RapidAI/RapidOCR)を使い、GPUなし、CPU 4個までの設定で動かしました。

| 映したもの | 1回の読み取り |
| --- | --- |
| iPhoneで撮った見本（2〜4行） | おおむね80〜130ミリ秒 |
| iPhoneで撮った22行の文字 | 約800ミリ秒 |
| 同梱の動画（全12行、中央値） | 100ミリ秒 |

毎秒30コマをすべて読むと、処理が追いつきません。そこで、毎秒10回まで絵の変化を調べ、前に読んだものと同じ絵と、動いている途中の絵は読まずに捨てます。同じ文字が2回続けて読めたら、一覧に加えます。

![同じ絵と動いている途中の絵を飛ばし、止まった絵だけを2回読む図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/ocr-frames.png)

同梱の動画では、調べたコマの96%を読まずに済み、12行すべてを正しく読めました。ただし、この割合は映すものによって変わります。冒頭の撮影では65〜84%でした。

小さい文字は手ぶれに弱く、ぶれを加えた評価用の画像では誤り率が約40%になりました。大きい文字への影響はほとんどありませんでした。画面に「動いています」と出たときは、スマホを止めると読めます。

## 使う前に知っておくこと

同時につなげるスマホは1台です。新しいスマホでQRコードを読むと、前のスマホは外れます。

iPhoneの画面を消すか、別のアプリに切り替えると、映像は止まります。Safariに戻ると自動でつなぎ直します。10分を超える連続撮影と、発熱や電池の減り方は測っていません。据え置きの監視カメラのように使う場合は、先に確認が必要です。

RTSPとMacの画面は、LANに公開していません。RTSPにはパスワードも必要です。スマホ用のページはLAN内の端末から開けますが、配信にはQRコードのトークンが必要です。トークンは15分、引き換えた鍵は12時間で切れます。

証明書の期限は365日です。会社が管理するiPhoneでは、証明書の追加が制限されていることがあります。

使い終わったら、iPhoneの「設定」>「一般」>「VPNとデバイス管理」から `Phone Camera` で始まるプロファイルを削除します。Mac側は次のコマンドで片付きます。

```bash
docker compose down -v
```

## ライセンスと参考資料

このリポジトリのコードはMIT Licenseです。使っている部品のライセンスは [THIRD_PARTY_NOTICES.md](https://github.com/aRaikoFunakami/phone-camera-rtsp/blob/main/THIRD_PARTY_NOTICES.md) に記載しています。

- [MediaMTX: WebRTC clients](https://mediamtx.org/docs/publish/webrtc-clients)
- [MDN: MediaDevices.getUserMedia()](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [Docker Desktop: USB/IP](https://docs.docker.com/desktop/features/usbip/)
- [Apple: 手動でインストールした証明書プロファイルを信頼する](https://support.apple.com/ja-jp/102390)
- [Can I use: requestFullscreen](https://caniuse.com/mdn-api_element_requestfullscreen)
