// SIP classique (UDP) et voix RTP sur Android : même rôle que electron/sip-udp.cjs pour l'app
// de bureau. Le plugin natif BzUdp (android/app/bzcall/BzUdpPlugin.java) ne fait qu'ouvrir des
// sockets UDP et transporter des paquets ; la logique SIP/RTP reste ici.

import { registerPlugin } from "@capacitor/core";
import { RTP_CODECS, RTP_TICKS_PER_FRAME, type AudioCodec } from "../sip/codecs/rtp-codecs";
import type { SipBridge } from "./runtime";

interface UdpPacket {
  id: number;
  address: string;
  port: number;
  data: string; // base64
}

interface BzUdpPlugin {
  resolve(o: { host: string }): Promise<{ address: string }>;
  localAddress(o: { address: string; port: number }): Promise<{ address: string }>;
  bind(o: { rtp: boolean }): Promise<{ id: number; port: number }>;
  send(o: { id: number; address: string; port: number; data: string }): Promise<void>;
  close(o: { id: number }): Promise<void>;
  addListener(event: "packet", cb: (p: UdpPacket) => void): Promise<unknown>;
}

const BzUdp = registerPlugin<BzUdpPlugin>("BzUdp");

const KEEPALIVE_MS = 25_000; // garde la translation NAT ouverte entre deux enregistrements
const FRAME = RTP_TICKS_PER_FRAME; // 20 ms en unités d'horloge RTP (8000 Hz)
const DTMF_EVENTS = "0123456789*#ABCD";

const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
const fromBase64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
const random32 = () => crypto.getRandomValues(new Uint32Array(1))[0];

class RtpSession {
  remote: { address: string; port: number } | undefined;
  private payloadType = 0;
  private dtmfType = 101;
  private readonly ssrc = random32();
  private seq = random32() & 0xffff;
  private timestamp = random32();
  private marker = true;
  private sending = true;
  private inDtmf = false;
  private dtmfBusy: Promise<unknown> = Promise.resolve();
  // Un encodeur et un décodeur par appel (G.722 et le rééchantillonnage gardent un état)
  private encoder?: { type: number; codec: AudioCodec };
  private readonly decoders = new Map<number, AudioCodec>();

  constructor(
    readonly socket: number,
    private readonly onAudio: (pcm: Int16Array) => void,
  ) {}

  setRemote(address: string, port: number, payloadType: number, dtmfType: number, sending: boolean) {
    this.remote = address && port ? { address, port } : undefined;
    if (RTP_CODECS[payloadType]) this.payloadType = payloadType;
    if (dtmfType) this.dtmfType = dtmfType;
    this.sending = sending !== false;
  }

  /** 20 ms de voix (320 échantillons à 16 kHz). En attente, du silence garde le NAT ouvert. */
  sendAudio(pcm: Int16Array) {
    if (!this.remote) return;
    if (!this.inDtmf) {
      if (this.encoder?.type !== this.payloadType)
        this.encoder = { type: this.payloadType, codec: RTP_CODECS[this.payloadType].create() };
      const payload = this.encoder.codec.encode(this.sending ? pcm : new Int16Array(pcm.length));
      this.write(this.payloadType, payload, this.timestamp);
    }
    this.timestamp = (this.timestamp + RTP_TICKS_PER_FRAME) >>> 0;
  }

  /** Touche DTMF (RFC 4733) : 8 paquets de 20 ms puis 3 paquets de fin. */
  sendDtmf(digit: string): Promise<boolean> {
    const event = DTMF_EVENTS.indexOf(digit.toUpperCase());
    if (event < 0 || !this.remote) return Promise.resolve(false);
    this.dtmfBusy = this.dtmfBusy.then(async () => {
      this.inDtmf = true;
      const ts = this.timestamp;
      const volume = 10;
      for (let i = 1; i <= 8; i++) {
        const duration = i * FRAME;
        this.write(this.dtmfType, Uint8Array.of(event, volume, duration >> 8, duration & 0xff), ts, i === 1);
        await new Promise((r) => setTimeout(r, 20));
      }
      const end = 9 * FRAME;
      for (let i = 0; i < 3; i++)
        this.write(this.dtmfType, Uint8Array.of(event, 0x80 | volume, end >> 8, end & 0xff), ts);
      this.inDtmf = false;
    });
    return this.dtmfBusy.then(() => true);
  }

  private write(payloadType: number, payload: Uint8Array, timestamp: number, marker = false) {
    if (!this.remote) return;
    const packet = new Uint8Array(12 + payload.length);
    const view = new DataView(packet.buffer);
    packet[0] = 0x80;
    packet[1] = ((marker || this.marker ? 0x80 : 0) | payloadType) & 0xff;
    view.setUint16(2, this.seq);
    view.setUint32(4, timestamp >>> 0);
    view.setUint32(8, this.ssrc);
    packet.set(payload, 12);
    this.marker = false;
    this.seq = (this.seq + 1) & 0xffff;
    void BzUdp.send({ id: this.socket, ...this.remote, data: toBase64(packet) }).catch(() => {});
  }

  receive(msg: Uint8Array) {
    if (msg.length < 12 || msg[0] >> 6 !== 2) return;
    let offset = 12 + (msg[0] & 0x0f) * 4;
    if (msg[0] & 0x10) {
      if (msg.length < offset + 4) return;
      offset += 4 + ((msg[offset + 2] << 8) | msg[offset + 3]) * 4;
    }
    let end = msg.length;
    if (msg[0] & 0x20) end -= msg[msg.length - 1]; // bourrage
    const type = msg[1] & 0x7f;
    if (!RTP_CODECS[type] || end <= offset) return; // DTMF entrant, bruit de confort : ignorés
    let codec = this.decoders.get(type);
    if (!codec) this.decoders.set(type, (codec = RTP_CODECS[type].create()));
    this.onAudio(codec.decode(msg.subarray(offset, end)));
  }
}

/** Pont SIP/RTP de l'app Android, avec la même interface que celui de l'app de bureau. */
export function androidSipBridge(): SipBridge {
  let sip: { id: number; address: string; port: number } | undefined;
  let keepalive: ReturnType<typeof setInterval> | undefined;
  const rtp = new Map<string, RtpSession>();
  let onMessage: (text: string) => void = () => {};
  let onError: (message: string) => void = () => {};
  let onRtp: (callId: string, pcm: Int16Array) => void = () => {};
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  void BzUdp.addListener("packet", (p) => {
    if (sip && p.id === sip.id) {
      if (p.address !== sip.address) return; // seul le PBX peut parler sur ce lien
      const text = decoder.decode(fromBase64(p.data));
      if (text.trim()) onMessage(text); // les CRLF de maintien sont ignorés
      return;
    }
    for (const session of rtp.values()) {
      if (session.socket !== p.id) continue;
      session.receive(fromBase64(p.data));
      return;
    }
  });

  const closeSip = () => {
    clearInterval(keepalive);
    keepalive = undefined;
    if (sip) void BzUdp.close({ id: sip.id }).catch(() => {});
    sip = undefined;
  };

  const send = (text: string) => {
    if (!sip) throw new Error("Socket SIP fermée");
    BzUdp.send({ id: sip.id, address: sip.address, port: sip.port, data: toBase64(encoder.encode(text)) }).catch(
      (e: unknown) => onError(String((e as Error)?.message ?? e)),
    );
  };

  const rtpClose = (callId: string) => {
    const session = rtp.get(callId);
    if (session) void BzUdp.close({ id: session.socket }).catch(() => {});
    rtp.delete(callId);
  };

  return {
    async open(host, port) {
      closeSip();
      const { address } = await BzUdp.resolve({ host });
      const { address: localAddress } = await BzUdp.localAddress({ address, port });
      const { id, port: localPort } = await BzUdp.bind({ rtp: false });
      sip = { id, address, port };
      keepalive = setInterval(() => sip && send("\r\n\r\n"), KEEPALIVE_MS);
      return { localAddress, localPort, serverAddress: address };
    },
    send,
    close() {
      closeSip();
      for (const callId of [...rtp.keys()]) rtpClose(callId);
    },
    onMessage: (cb) => (onMessage = cb),
    onError: (cb) => (onError = cb),
    async rtpOpen(callId) {
      rtpClose(callId);
      const { id, port } = await BzUdp.bind({ rtp: true });
      rtp.set(callId, new RtpSession(id, (pcm) => onRtp(callId, pcm)));
      return { port };
    },
    rtpRemote(callId, address, port, payloadType, dtmfType, sending) {
      rtp.get(callId)?.setRemote(address, port, payloadType, dtmfType, sending);
    },
    rtpSend(callId, pcm) {
      rtp.get(callId)?.sendAudio(pcm);
    },
    rtpDtmf(callId, digit) {
      return rtp.get(callId)?.sendDtmf(digit) ?? Promise.resolve(false);
    },
    rtpClose,
    onRtp: (cb) => (onRtp = cb),
  };
}
