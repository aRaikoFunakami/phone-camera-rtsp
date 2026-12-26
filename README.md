# できるだけ簡単に、スマホのカメラで撮影した動画をリアルタイムでサーバーに送る仕組みを構築してみた

スマホを、AIの外部カメラとして使えるかを検証しました。条件は2つです。スマホにアプリをインストールしないこと。スマホ側の操作を極力減らすこと。

作ったのは、QRコードを読むとスマホのブラウザがカメラになり、撮っている映像がサーバーのアプリへ届き続ける仕組みです。サーバーにはMacを使い、受信側はすべてDockerで動かします。

![iPhoneで撮った文字を、Docker内のOCRが読み取っているMacの画面](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/iphone-to-docker.gif)

動画は、iPhone 16 Proでディスプレイの文字を撮り、Macの画面に結果を出しているところです。待ち時間を約4秒切り詰めていますが、再生速度は変えていません。

映像の受け取り手には、AIエージェントの代わりにOCR（画像から文字を読み取る処理）を置きました。AIエージェントを組み込むと課金が発生するため、今回のPoCでは避けています。OCRはMacの中だけで動き、映像が届いているか、正しく読める画質かを文字で確かめられます。AIエージェントにつないだ動作は、まだ確かめていません。

コードは [aRaikoFunakami/phone-camera-rtsp](https://github.com/aRaikoFunakami/phone-camera-rtsp) にあります。

## スマホ側の操作はどこまで減ったか

アプリのインストールと、文字の入力による接続設定はなくせました。2回目からの操作は、QRコードを読み、「撮影を始める」を押すだけです。Safariがカメラの使用許可を改めて求めたときは、許可も必要です。

初回だけは、証明書を入れる操作が残りました。証明書は、通信の相手が本物かをスマホが確かめるためのデータです。iPhoneのパスコードの入力と設定アプリの操作があり、QRコードを読んでから撮影が始まるまで約3分かかっています。

![初回は証明書を入れてから撮影し、2回目はQRコードを読むだけで撮影に進む流れ](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/certificate.png)

## 映像がサーバーに届くまで

![スマホからWebRTCでMediaMTXへ、MediaMTXからRTSPでアプリへ映像が流れる構成図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/architecture.gif)

スマホとMacは同じWi-Fiにつなぎます。映像は、スマホからMacまでと、Macの中でアプリに渡すところで、別の方式を使います。図の線に書いたWebRTCとRTSPが、その方式の名前です。

### スマホからサーバーへはWebRTC

WebRTCは、ブラウザで映像や音声をリアルタイムにやり取りするための規格です。ビデオ会議のWebサービスなどで使われています。スマホのブラウザに最初から入っているので、アプリを足さずにカメラの映像を送れます。

動画ファイルを作って送る方法では、撮り終えるか、一定の長さがたまるまで待つ必要があります。WebRTCは撮ったそばから少しずつ送るため、撮影しながらサーバーで処理できます。

### サーバーの中ではRTSP

RTSPは、映像の配信を始めたり止めたりするための規格で、ネットワークカメラなどで使われています。`rtsp://` で始まるURLを指定すると、映像を受け取れます。

![WebRTCは条件を相談してから映像を送り、RTSPはURLを指定して映像を取りに行くことを比べた図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/webrtc-rtsp.png)

WebRTCのままでも映像は受け取れますが、その場合は、図の左側の相談をアプリにも実装しなければなりません。RTSPなら、画像処理ライブラリのOpenCVや動画ツールのFFmpegに、URLを渡すだけで読めます。OCRをAIに替えるときも、同じURLを読めば済みます。

WebRTCからRTSPへの変換は、映像の中継サーバー [MediaMTX](https://github.com/bluenviron/mediamtx) に任せています。図の `camera` は、QRコードの表示、証明書の配布、接続してよいスマホかどうかの確認を受け持つ、自作の小さなサーバーです。

### ほかの方法を選ばなかった理由

次の2つは検討だけで、動作は試していません。

- **スマホに配信用のアプリを入れる**: カメラの映像をサーバーへ送るアプリは、すでにあります。ただ、使う人がアプリをインストールし、送り先のサーバーのアドレスを設定画面に打ち込まなければなりません。アプリを入れず、操作も減らしたいという今回の狙いに合わないので、使いませんでした。
- **iPhoneの連係カメラを使う**: iPhoneをMacのカメラとして使える機能です。映像が届くのはMacまでで、Dockerの中のアプリへ渡す仕組みが別に要ります。

Macにつないだカメラを、Dockerへ直接渡すこともできません。MacのDockerは、Macの上で動く仮想のLinuxの中でコンテナを動かしています。Docker Desktopの[FAQ](https://docs.docker.com/desktop/troubleshoot-and-support/faqs/general/)にも、USB機器を直接渡す機能はないと書かれています。

## 証明書が必要な理由

ブラウザは、[安全な接続で開いたページにしかカメラを使わせません](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)。安全な接続とは、主にHTTPSのことです。HTTPSは、Webページの通信に使うHTTPを暗号化し、さらに接続先が本物かを確かめられるようにした方式です。

本物かどうかの確認に使うのが、サーバーの証明書です。証明書には「認証局」と呼ばれる発行元の署名が付いています。スマホには信頼する認証局の一覧が最初から入っていて、そのどれかが署名した証明書なら接続を許します。

ところが、今回のサーバーは手元のMacです。`my-mac.local` のような家庭や社内のネットワークだけで通じる名前には、公開の認証局から証明書を発行してもらえません。そこで、Macの中に自分用の認証局を作り、それを信頼するようスマホに登録します。初回に入れる「証明書」は、この認証局のものです。

外部のトンネルサービス（手元のサーバーに、インターネットからつながるHTTPSのURLを付けるサービス）を使う方法もありますが、採用していません。証明書を入れる手間がかかる代わりに、ページも映像も同じWi-Fiの中だけでやり取りできます。

認証局を信頼したスマホは、その認証局が署名した証明書なら、どのサイトのものでも受け入れます。悪用を防ぐため、起動スクリプトは、Mac用の証明書に署名した直後に、署名に使う秘密の鍵を捨てます。そのため、あとから別の証明書を作ることはできません。

## 動かす

確認した環境は次のとおりです。

- Mac（Apple M3 Pro）、macOS 26.5.2
- Colima 0.10.3（CPU 8個、メモリ16GB）、Docker Engine 29.5.2、Docker Compose 2.40.2
- iPhone 16 Pro、iOS 27.2.1、Safari
- MediaMTX 1.23.0、RapidOCR 3.10.1、ONNX Runtime 1.32.0

Docker DesktopとAndroidの実機では確認していません。起動スクリプトの `start.sh` はmacOSのコマンドを使うため、LinuxとWindowsでは動きません。

### スマホなしでOCRだけを動かす

同梱の動画を、スマホの映像の代わりに読ませます。証明書は要りません。

```bash
git clone https://github.com/aRaikoFunakami/phone-camera-rtsp.git
cd phone-camera-rtsp
docker compose up demo
```

`OCR ready` と表示されたら、Macのブラウザで http://localhost:8080 を開きます。動画の文字に印が付き、右の一覧に行が増えれば動いています。`Ctrl+C` で止まります。

### iPhoneをつなぐ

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

証明書を受け取る時点では、まだHTTPSを使えないため、暗号化されていないHTTPで配ります。途中ですり替えられていないかを確かめるときは、QRコードの下の「証明書が本物かを確かめる」を開きます。表示される値は証明書の内容から計算した「指紋」で、内容が違えば値も変わります。iPhoneの証明書の詳細に出るSHA-256の値と見比べてください。

![iPhoneの映像から銘板の文字を読み取ったMacの画面](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/iphone-live.png)

Macの画面の「見本を開く」を押すと、撮影用の文字が別のタブに出ます。手近に撮るものがないときに使えます。

### つながらないとき

| 症状 | 確かめること |
| --- | --- |
| QRコードのページが開かない | 同じWi-Fiにいるか。来客用のWi-Fiなど、端末どうしの通信を止めるネットワークでは使えない |
| 同じWi-Fiなのに開かない | `./start.sh --ip` で起動し直す。QRコードの宛先が、Macの名前（`〜.local`）からIPアドレスに変わる |
| 準備ページから進まない | 「証明書信頼設定」のスイッチ |
| 前は使えたのに、映像が届かない | MacのIPアドレスが変わっていないか。`./start.sh` をもう一度実行する |

IPアドレスは、ネットワークの中で機器を区別する番号です。Wi-Fiにつなぎ直すと変わることがあります。`--ip` に切り替えると、証明書が作り直されることがあります。その場合は、iPhoneにも入れ直します。

## OCRを自分のアプリやAIに替える

映像を読む最小の例が [`examples/opencv/read.py`](https://github.com/aRaikoFunakami/phone-camera-rtsp/blob/main/examples/opencv/read.py) です。`frame` に1コマ分の画像が入ります。AIに渡すときは、`print` の行を置き換えます。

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

別のComposeプロジェクトにあるアプリからは、同じDockerネットワークに参加して、RTSPのURLを渡します。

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

URLは、`rtsp://ユーザー名:パスワード@サーバー名:ポート番号/映像の名前` という並びです。パスワードは `start.sh` が作り、`.env` の `READER_PASS` に書きます。起動するときに、このファイルを指定します。

```bash
docker compose --env-file ../phone-camera-rtsp/.env up
```

iPhoneで撮影している間に `(720, 1280, 3)` のような行が流れ続ければ、映像を読めています。

毎秒30コマをすべてAIのAPIに送ると、その回数だけ利用料がかかることがあります。後で説明する、同じ絵を飛ばす処理がここでも使えます。

OCRの画面が要らないときは `./start.sh camera` で起動し、http://localhost:8892 のQRコードを使います。Dockerの外で動くMac上のプログラムから読むときは、URLのサーバー名を `127.0.0.1` にします。

## 作る途中で起きた問題

### 既製の配信ページでは、映像をうまく受け取れなかった

MediaMTXには、ブラウザから映像を送るためのページが付属しています。最初はこれをスマホで開いていましたが、3つの問題が出ました。前面カメラで始まること。映像を受信側で読めないこと。背面カメラが黒い画面になることです。

受信側で読めなかったのは、映像の圧縮方式にAV1が選ばれたときです。映像はそのままでは大きすぎるため、圧縮して送ります。その方式がコーデックで、送る側と受け取る側の両方が対応していなければなりません。WebRTCでは、使うコーデックを最初の相談で決めます。

撮影ページを自作し、背面カメラを指定したうえで、相談の候補をH.264というコーデックだけに絞りました。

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

### Dockerの中のIPアドレスは、スマホから届かない

WebRTCの相談では、映像の宛先になるIPアドレスも伝えます。MediaMTXはコンテナの中で動いているので、自分で調べたIPアドレスはDockerの中でしか通じません。それをスマホに伝えても、映像は届きません。

![Dockerの中のIPアドレス宛てでは届かず、MacのIPアドレス宛てなら届くことを示す図](https://raw.githubusercontent.com/aRaikoFunakami/phone-camera-rtsp/main/docs/images/address.png)

`start.sh` がMacのIPアドレスを調べ、MediaMTXはそれを宛先としてスマホに伝えます。図の番号は例です。

映像の運び方も変えました。ネットワークでデータを運ぶ方式には、UDPとTCPがあります。UDPは届いたかを確かめずに送り続け、TCPは届かなかった分を送り直します。遅れにくいのはUDPですが、MacのDocker環境には、コンテナへUDPを通さない設定のものがあります。そのため、TCPで受けています。電波が不安定な場所では、送り直しを待つ分だけ、UDPより遅れる可能性があります。

### コンテナを再起動すると、スマホが戻れない

QRコードには、1回だけ使える合言葉（トークン）が入っています。撮影ページは、これを配信用の鍵に引き換えます。QRコードを写真に撮られても、使用済みなら配信には使えません。

当初は鍵をメモリだけに置いていたため、`camera` コンテナを再起動すると鍵が無効になり、QRコードの読み直しが必要でした。いまは、鍵から計算した照合用の値（ハッシュ）と期限をファイルに残しています。擬似的なスマホを使った試験では、`camera` とMediaMTXを再起動してから8秒で、何も操作せずに映像が戻りました。

### iPhoneでは、動画だけしか全画面にできない

iPhoneのSafariで全画面にすると、標準の動画プレーヤーに切り替わります。自作のボタンや文字は重ねられません。

「3行 読めました」や「つなぎ直しています」といった状態は、映像と一緒に1枚の絵として描き、それを動画として再生して見せています。サーバーへ送るのは、文字を描く前の映像です。全画面で映像をタップすると一時停止ボタンが出ますが、押しても送信は止まりません。

## 遅延とOCRの速さ

スマホで撮った映像がコンテナに届くまでは、約0.11秒でした。この仕組みの試作版で4回測った値で、誤差は±0.05秒ほどです。公開版の実機では、1280×720の映像が毎秒30コマで届いていました。通信量は約2.4Mbps、1分あたり約18MBです。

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

RTSPの映像とMacの画面は、同じWi-Fiのほかの機器からは開けません。スマホ用のページは開けますが、映像を送るにはQRコードのトークンが必要です。トークンは15分、引き換えた鍵は12時間で切れます。

証明書の期限は365日です。会社が管理するiPhoneでは、証明書の追加が制限されていることがあります。

使い終わったら、iPhoneの「設定」>「一般」>「VPNとデバイス管理」から `Phone Camera` で始まるプロファイルを削除します。Mac側は次のコマンドで片付きます。

```bash
docker compose down -v
```

## ライセンスと参考資料

このリポジトリのコードはMIT Licenseです。使っている部品のライセンスは [THIRD_PARTY_NOTICES.md](https://github.com/aRaikoFunakami/phone-camera-rtsp/blob/main/THIRD_PARTY_NOTICES.md) に記載しています。

- [MediaMTX: WebRTC clients](https://mediamtx.org/docs/publish/webrtc-clients)
- [MDN: MediaDevices.getUserMedia()](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [Docker Desktop: FAQ](https://docs.docker.com/desktop/troubleshoot-and-support/faqs/general/)
- [Apple: 手動でインストールした証明書プロファイルを信頼する](https://support.apple.com/ja-jp/102390)
- [Can I use: requestFullscreen](https://caniuse.com/mdn-api_element_requestfullscreen)
