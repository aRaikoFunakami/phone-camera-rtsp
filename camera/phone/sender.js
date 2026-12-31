// 概要: カメラの映像を、WebRTC で MediaMTX へ送る。
//   つなぎ方は WHIP(RFC 9725): 送れる形式を POST すると、受け取る条件が返ってくる

import { authorization } from "./session.js";

const POST_TIMEOUT_MS = 10000;
const STALL_CHECK_MS = 2000;
const STALL_LIMIT = 2; // この回数続けてコマが増えていなければ、止まったとみなす

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** このブラウザは H.264 で送れない */
export class H264NotSupportedError extends Error {}

/** MediaMTX が断った。status は HTTP の状態コード */
export class RejectedError extends Error {
  constructor(status) {
    super(`WHIP ${status}`);
    this.status = status;
  }
}

export class Sender {
  #connection = null;

  /**
   * stream の映像を送り始める。
   * onConnected、onLost、onStalled は、つながった、切れた、コマが止まったときに呼ばれる。
   * signal が中断されたら、続きをやめて、どれも呼ばない。
   */
  async send(stream, { signal, onConnected, onLost, onStalled }) {
    const connection = new RTCPeerConnection();
    this.#connection = connection;
    offerVideo(connection, stream);

    connection.onconnectionstatechange = () => {
      if (signal.aborted) return;
      const state = connection.connectionState;
      if (state === "connected") {
        onConnected();
        watchFrames(connection, signal, onStalled);
      }
      if (state === "failed" || state === "disconnected") onLost();
    };

    await connection.setLocalDescription();
    const reply = await fetch(`https://${location.hostname}:8889/phone/whip`, {
      method: "POST",
      headers: { "Content-Type": "application/sdp", Authorization: authorization() },
      body: connection.localDescription.sdp,
      signal: AbortSignal.timeout(POST_TIMEOUT_MS),
    });
    signal.throwIfAborted();
    if (!reply.ok) throw new RejectedError(reply.status);
    await connection.setRemoteDescription({ type: "answer", sdp: await reply.text() });
  }

  close() {
    this.#connection?.close();
    this.#connection = null;
  }
}

/** H.264 だけで送ると伝える。ほかの形式だと、RTSP で読む側が対応していないことがある */
function offerVideo(connection, stream) {
  const h264 = RTCRtpSender.getCapabilities("video").codecs.filter(
    (codec) => codec.mimeType === "video/H264",
  );
  if (!h264.length) throw new H264NotSupportedError();
  const [track] = stream.getVideoTracks();
  connection
    .addTransceiver(track, { direction: "sendonly", streams: [stream] })
    .setCodecPreferences(h264);
}

/** 接続が生きたまま、コマだけが送られなくなることがある。それを見つける */
async function watchFrames(connection, signal, onStalled) {
  let lastCount = -1;
  let stalledChecks = 0;
  while (!signal.aborted && connection.connectionState !== "closed") {
    if (connection.connectionState === "connected" && !document.hidden) {
      const count = await countSentFrames(connection);
      stalledChecks = count === lastCount ? stalledChecks + 1 : 0;
      lastCount = count;
      if (stalledChecks >= STALL_LIMIT && !signal.aborted) return onStalled();
    }
    await sleep(STALL_CHECK_MS);
  }
}

async function countSentFrames(connection) {
  const stats = [...(await connection.getStats()).values()];
  return stats.find((entry) => entry.type === "outbound-rtp")?.framesSent ?? 0;
}
