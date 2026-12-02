// SIP classique (UDP) et voix RTP pour l'app de bureau.
// La pile SIP (SIP.js) reste dans l'interface ; ce module ne fait que transporter :
//  - les messages SIP entre l'interface et le PBX (une socket UDP) ;
//  - la voix de chaque appel (une socket RTP par appel, G.722 ou G.711, DTMF RFC 4733).
// Utilise par electron/main.cjs, et par les tests sans Electron.

const dgram = require("node:dgram");
const dns = require("node:dns/promises");
const nodeCrypto = require("node:crypto");

const KEEPALIVE_MS = 25_000; // garde la translation NAT ouverte entre deux enregistrements
const FRAME = 160; // 20 ms en unites d'horloge RTP (8000 Hz, aussi pour G.722)

// ------------------------------------------------------------------ codecs
// G.722 (audio HD) et G.711, en 16 kHz : genere depuis src/sip/codecs/rtp-codecs.ts
const {
  RTP_CODECS,
  RTP_TICKS_PER_FRAME,
  linearToUlaw,
  ulawToLinear,
  linearToAlaw,
  alawToLinear,
} = require("./rtp-codecs.cjs");
const CODECS = RTP_CODECS;

// ------------------------------------------------------------------ RTP

const DTMF_EVENTS = "0123456789*#ABCD";

class RtpSession {
  /**
   * @param {(pcm: Int16Array) => void} onAudio  voix recue, decodee (16 kHz)
   */
  constructor(onAudio) {
    this.onAudio = onAudio;
    this.socket = dgram.createSocket("udp4");
    this.remote = undefined; // { address, port }
    this.payloadType = 0;
    this.dtmfType = 101;
    this.ssrc = nodeCrypto.randomBytes(4).readUInt32BE(0);
    this.seq = nodeCrypto.randomBytes(2).readUInt16BE(0);
    this.timestamp = nodeCrypto.randomBytes(4).readUInt32BE(0);
    this.marker = true;
    this.sending = true;
    this.dtmfBusy = Promise.resolve();
    this.inDtmf = false;
    this.stats = { sent: 0, received: 0 };
    this.encoder = undefined; // { type, codec }
    this.decoders = new Map(); // type RTP -> décodeur
    this.socket.on("message", (msg, rinfo) => this.receive(msg, rinfo));
    this.socket.on("error", () => {});
  }

  /** Ouvre la socket et renvoie le port local. */
  open() {
    return new Promise((resolve, reject) => {
      this.socket.once("error", reject);
      this.socket.bind(0, () => {
        this.socket.off("error", reject);
        resolve(this.socket.address().port);
      });
    });
  }

  /** Destination et codec choisis par la negociation SDP. */
  setRemote(address, port, payloadType, dtmfType, sending) {
    this.remote = address && port ? { address, port } : undefined;
    if (CODECS[payloadType]) this.payloadType = payloadType;
    if (dtmfType) this.dtmfType = dtmfType;
    this.sending = sending !== false;
  }

  /** Envoie 20 ms de voix (320 echantillons a 16 kHz, 16 bits). */
  sendAudio(pcm) {
    if (!this.remote) return;
    if (this.inDtmf) {
      this.timestamp = (this.timestamp + RTP_TICKS_PER_FRAME) >>> 0; // pas de voix pendant une touche
      return;
    }
    if (this.encoder?.type !== this.payloadType)
      this.encoder = { type: this.payloadType, codec: CODECS[this.payloadType].create() };
    // En attente (sendonly cote distant) on envoie du silence pour garder le NAT ouvert
    const payload = this.encoder.codec.encode(this.sending ? pcm : new Int16Array(pcm.length));
    this.write(this.payloadType, payload, this.timestamp);
    this.timestamp = (this.timestamp + RTP_TICKS_PER_FRAME) >>> 0;
  }

  /** Touche DTMF (RFC 4733) : 8 paquets de 20 ms puis 3 paquets de fin. */
  sendDtmf(digit) {
    const event = DTMF_EVENTS.indexOf(String(digit).toUpperCase());
    if (event < 0 || !this.remote) return Promise.resolve(false);
    this.dtmfBusy = this.dtmfBusy.then(async () => {
      this.inDtmf = true;
      const ts = this.timestamp;
      const volume = 10;
      for (let i = 1; i <= 8; i++) {
        this.write(this.dtmfType, Buffer.from([event, volume, (i * FRAME) >> 8, (i * FRAME) & 0xff]), ts, i === 1);
        await new Promise((r) => setTimeout(r, 20));
      }
      const end = 9 * FRAME;
      for (let i = 0; i < 3; i++)
        this.write(this.dtmfType, Buffer.from([event, 0x80 | volume, end >> 8, end & 0xff]), ts);
      this.inDtmf = false;
    });
    return this.dtmfBusy.then(() => true);
  }

  write(payloadType, payload, timestamp, marker) {
    const header = Buffer.allocUnsafe(12);
    header[0] = 0x80;
    header[1] = ((marker || this.marker ? 0x80 : 0) | payloadType) & 0xff;
    header.writeUInt16BE(this.seq, 2);
    header.writeUInt32BE(timestamp >>> 0, 4);
    header.writeUInt32BE(this.ssrc, 8);
    this.marker = false;
    this.seq = (this.seq + 1) & 0xffff;
    this.stats.sent++;
    this.socket.send(Buffer.concat([header, payload]), this.remote.port, this.remote.address);
  }

  receive(msg) {
    if (msg.length < 12 || msg[0] >> 6 !== 2) return;
    const csrc = msg[0] & 0x0f;
    let offset = 12 + csrc * 4;
    if (msg[0] & 0x10) {
      if (msg.length < offset + 4) return;
      offset += 4 + msg.readUInt16BE(offset + 2) * 4;
    }
    let end = msg.length;
    if (msg[0] & 0x20) end -= msg[msg.length - 1]; // bourrage
    const type = msg[1] & 0x7f;
    if (!CODECS[type] || end <= offset) return; // DTMF entrant, bruit de confort : ignores
    let decoder = this.decoders.get(type);
    if (!decoder) this.decoders.set(type, (decoder = CODECS[type].create()));
    const pcm = decoder.decode(msg.subarray(offset, end));
    this.stats.received++;
    this.onAudio(pcm);
  }

  close() {
    try {
      this.socket.close();
    } catch {
      /* deja fermee */
    }
    this.encoder = undefined;
    this.decoders.clear();
  }
}

// ------------------------------------------------------------------ SIP

/** Adresse IP locale utilisee pour joindre le PBX (interface reseau choisie par le systeme). */
function localAddressFor(address, port) {
  return new Promise((resolve) => {
    const probe = dgram.createSocket("udp4");
    probe.on("error", () => {
      probe.close();
      resolve("0.0.0.0");
    });
    probe.connect(port, address, () => {
      const local = probe.address().address;
      probe.close();
      resolve(local);
    });
  });
}

const firstLine = (text) => text.split(/\r?\n/, 1)[0];

class SipUdpLink {
  /**
   * @param {{ onMessage: (text: string) => void, onRtp: (callId: string, pcm: Int16Array) => void, onError?: (e: Error) => void, onTrace?: (line: string) => void }} handlers
   */
  constructor(handlers) {
    this.handlers = handlers;
    this.socket = undefined;
    this.server = undefined;
    this.keepalive = undefined;
    this.rtp = new Map();
  }

  /** Ouvre la socket vers le PBX ; renvoie l'adresse et le port locaux. */
  async open(host, port) {
    this.close();
    const { address } = await dns.lookup(String(host), { family: 4 });
    this.server = { address, port: Number(port) || 5060 };
    const localAddress = await localAddressFor(address, this.server.port);
    const socket = dgram.createSocket("udp4");
    this.socket = socket;
    socket.on("message", (msg, rinfo) => {
      const text = msg.toString("utf8");
      if (!text.trim()) return; // CRLF de maintien
      if (rinfo.address !== address) {
        // seul le PBX peut parler sur ce lien
        this.trace(`ignore (${rinfo.address}:${rinfo.port})`, firstLine(text));
        return;
      }
      this.trace(`<<< ${rinfo.address}:${rinfo.port}`, text);
      this.handlers.onMessage(text);
    });
    socket.on("error", (e) => this.handlers.onError?.(e));
    await new Promise((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, () => {
        socket.off("error", reject);
        resolve();
      });
    });
    this.keepalive = setInterval(() => this.send("\r\n\r\n"), KEEPALIVE_MS);
    this.trace("ouvert", `local ${localAddress}:${socket.address().port} -> ${address}:${this.server.port}`);
    return { localAddress, localPort: socket.address().port, serverAddress: address };
  }

  send(text) {
    if (!this.socket || !this.server) throw new Error("Socket SIP fermee");
    this.socket.send(Buffer.from(String(text), "utf8"), this.server.port, this.server.address);
    if (String(text).trim()) this.trace(`>>> ${this.server.address}:${this.server.port}`, String(text));
  }

  trace(what, text) {
    if (!this.handlers.onTrace) return;
    const body = text.replace(/^(Authorization|Proxy-Authorization):.*$/gim, "$1: (masque)");
    this.handlers.onTrace(`--- ${new Date().toISOString()} ${what}\n${body.trimEnd()}\n`);
  }

  close() {
    clearInterval(this.keepalive);
    this.keepalive = undefined;
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        /* deja fermee */
      }
    }
    this.socket = undefined;
    for (const s of this.rtp.values()) s.close();
    this.rtp.clear();
  }

  async rtpOpen(callId) {
    this.rtpClose(callId);
    const session = new RtpSession((pcm) => this.handlers.onRtp(callId, pcm));
    this.rtp.set(callId, session);
    const port = await session.open();
    return { port };
  }

  rtpRemote(callId, address, port, payloadType, dtmfType, sending) {
    this.rtp.get(callId)?.setRemote(address, port, payloadType, dtmfType, sending);
  }

  rtpSend(callId, pcm) {
    this.rtp.get(callId)?.sendAudio(pcm);
  }

  rtpDtmf(callId, digit) {
    return this.rtp.get(callId)?.sendDtmf(digit) ?? Promise.resolve(false);
  }

  rtpStats(callId) {
    return this.rtp.get(callId)?.stats;
  }

  rtpClose(callId) {
    this.rtp.get(callId)?.close();
    this.rtp.delete(callId);
  }
}

module.exports = { SipUdpLink, RtpSession, linearToUlaw, ulawToLinear, linearToAlaw, alawToLinear };
