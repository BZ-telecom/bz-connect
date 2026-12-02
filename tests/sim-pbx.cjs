// Simulateur de PBX SIP (UDP) pour tester le mode SIP classique de Bz Direct (tests/sip-selftest.cjs).
// REGISTER avec authentification digest, SUBSCRIBE + NOTIFY, appels sortants (réponse
// automatique, écho de la voix), appel entrant à la demande, mise en attente, DTMF RFC 4733.
const dgram = require("node:dgram");
const nodeCrypto = require("node:crypto");
const { linearToUlaw } = require("../electron/sip-udp.cjs");

const md5 = (s) => nodeCrypto.createHash("md5").update(s).digest("hex");
const rand = () => nodeCrypto.randomBytes(6).toString("hex");

function parse(text) {
  const [head, ...rest] = text.split("\r\n\r\n");
  const body = rest.join("\r\n\r\n");
  const lines = head.split("\r\n");
  const start = lines.shift();
  const headers = {};
  for (const l of lines) {
    const i = l.indexOf(":");
    if (i < 0) continue;
    const k = l.slice(0, i).trim().toLowerCase();
    (headers[k] ??= []).push(l.slice(i + 1).trim());
  }
  const req = start.match(/^([A-Z]+) (\S+) SIP\/2\.0$/);
  const res = start.match(/^SIP\/2\.0 (\d+)/);
  return { start, method: req?.[1], uri: req?.[2], status: res ? Number(res[1]) : undefined, headers, body, h: (k) => headers[k]?.[0] };
}

function sdpMedia(sdp) {
  const port = Number(sdp.match(/^m=audio (\d+)/m)?.[1]);
  const address = sdp.match(/^c=IN IP4 (\S+)/m)?.[1];
  const payloads = (sdp.match(/^m=audio \d+ RTP\/AVP ([\d ]+)/m)?.[1] ?? "").trim().split(/\s+/).map(Number);
  const dir = sdp.match(/^a=(sendrecv|sendonly|recvonly|inactive)/m)?.[1] ?? "sendrecv";
  const dtmf = Number(sdp.match(/^a=rtpmap:(\d+) telephone-event/m)?.[1]) || undefined;
  return { port, address, payloads, dir, dtmf };
}

class SimPbx {
  constructor({ port = 5070, user = "6004", password = "pw", realm = "bz.test" } = {}) {
    Object.assign(this, { port, user, password, realm });
    this.sock = dgram.createSocket("udp4");
    this.log = [];
    this.calls = new Map();
    this.contact = undefined;
    this.events = { registered: 0, subscribes: 0, notifyAcked: 0, invites: 0, reinvites: [], byes: 0, dtmf: [], acks: 0 };
    this.sock.on("message", (m, r) => this.onMessage(m.toString(), r));
  }

  start() {
    return new Promise((res) => this.sock.bind(this.port, "127.0.0.1", res));
  }
  stop() {
    for (const c of this.calls.values()) c.rtp?.close();
    this.sock.close();
  }

  send(text, to) {
    this.log.push(">> " + text.split("\r\n")[0]);
    this.sock.send(Buffer.from(text), to.port, to.address);
  }

  reply(msg, rinfo, status, reason, extra = [], body = "") {
    const via = msg.headers.via.map((v, i) => (i === 0 ? v.replace(/;rport(?!=)/, `;rport=${rinfo.port}`) + `;received=${rinfo.address}` : v));
    let to = msg.h("to");
    if (status > 100 && !/;tag=/.test(to)) to += `;tag=${(msg.toTag ??= rand())}`;
    const lines = [
      `SIP/2.0 ${status} ${reason}`,
      ...via.map((v) => `Via: ${v}`),
      `From: ${msg.h("from")}`,
      `To: ${to}`,
      `Call-ID: ${msg.h("call-id")}`,
      `CSeq: ${msg.h("cseq")}`,
      ...extra,
      `Content-Length: ${Buffer.byteLength(body)}`,
      "",
      body,
    ];
    this.send(lines.join("\r\n"), rinfo);
  }

  challenge(msg, rinfo) {
    const auth = msg.h("authorization");
    if (!auth) {
      this.nonce = rand();
      this.reply(msg, rinfo, 401, "Unauthorized", [`WWW-Authenticate: Digest realm="${this.realm}", nonce="${this.nonce}", qop="auth", algorithm=MD5`]);
      return false;
    }
    const p = Object.fromEntries([...auth.matchAll(/(\w+)="?([^",]+)"?/g)].map((m) => [m[1], m[2]]));
    const ha1 = md5(`${p.username}:${this.realm}:${this.password}`);
    const ha2 = md5(`${msg.method}:${p.uri}`);
    const expected = p.qop ? md5(`${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
    if (p.username !== this.user || expected !== p.response) {
      this.reply(msg, rinfo, 403, "Forbidden");
      return false;
    }
    return true;
  }

  onMessage(text, rinfo) {
    if (!text.trim()) return; // maintien NAT
    const msg = parse(text);
    this.log.push("<< " + msg.start);
    if (msg.status) return this.onResponse(msg, rinfo);
    switch (msg.method) {
      case "REGISTER": {
        if (!this.challenge(msg, rinfo)) return;
        const contact = msg.h("contact");
        const expires = Number(msg.h("expires") ?? contact.match(/expires=(\d+)/)?.[1] ?? 300);
        this.contact = expires > 0 ? { header: contact, from: rinfo } : undefined;
        if (expires > 0) this.events.registered++;
        this.events.lastContact = contact;
        this.events.lastVia = msg.h("via");
        this.reply(msg, rinfo, 200, "OK", [`Contact: ${contact.replace(/;expires=\d+/, "")};expires=${expires}`, `Expires: ${expires}`]);
        return;
      }
      case "SUBSCRIBE": {
        this.events.subscribes++;
        msg.toTag = rand();
        this.reply(msg, rinfo, 200, "OK", [`Expires: ${msg.h("expires") ?? 3600}`, `Contact: <sip:sim@127.0.0.1:${this.port}>`]);
        // NOTIFY vers le Contact du client (requête entrante côté app : teste le chemin retour)
        const event = msg.h("event");
        const target = msg.h("contact").match(/<([^>]+)>/)?.[1] ?? msg.h("contact");
        const body = event === "message-summary" ? "Messages-Waiting: yes\r\nVoice-Message: 2/0 (0/0)\r\n" : "";
        const ctype = event === "message-summary" ? "application/simple-message-summary" : "application/dialog-info+xml";
        const dlg = event === "message-summary" ? body : `<?xml version="1.0"?>\r\n<dialog-info xmlns="urn:ietf:params:xml:ns:dialog-info" version="0" state="full" entity="${msg.uri}"/>\r\n`;
        const notify = [
          `NOTIFY ${target} SIP/2.0`,
          `Via: SIP/2.0/UDP 127.0.0.1:${this.port};branch=z9hG4bK${rand()};rport`,
          `From: ${msg.h("to")};tag=${msg.toTag}`,
          `To: ${msg.h("from")}`,
          `Call-ID: ${msg.h("call-id")}`,
          `CSeq: 1 NOTIFY`,
          `Contact: <sip:sim@127.0.0.1:${this.port}>`,
          `Event: ${event}`,
          `Subscription-State: active;expires=3600`,
          `Content-Type: ${ctype}`,
          `Content-Length: ${Buffer.byteLength(dlg)}`,
          "",
          dlg,
        ].join("\r\n");
        setTimeout(() => this.send(notify, rinfo), 50);
        return;
      }
      case "OPTIONS":
        return this.reply(msg, rinfo, 200, "OK");
      case "INVITE":
        return this.onInvite(msg, rinfo);
      case "ACK":
        this.events.acks++;
        return;
      case "BYE": {
        this.events.byes++;
        const c = this.calls.get(msg.h("call-id"));
        c?.rtp?.close();
        this.calls.delete(msg.h("call-id"));
        return this.reply(msg, rinfo, 200, "OK");
      }
      case "CANCEL":
        return this.reply(msg, rinfo, 200, "OK");
      case "NOTIFY":
      case "INFO":
      case "MESSAGE":
        return this.reply(msg, rinfo, 200, "OK");
      default:
        return this.reply(msg, rinfo, 405, "Method Not Allowed");
    }
  }

  async onInvite(msg, rinfo) {
    const callId = msg.h("call-id");
    const existing = this.calls.get(callId);
    if (existing) {
      // re-INVITE (attente / reprise / renégociation)
      const media = sdpMedia(msg.body);
      this.events.reinvites.push(media.dir);
      existing.remote = media;
      msg.toTag = existing.toTag;
      const answerDir = { sendonly: "recvonly", recvonly: "sendonly", inactive: "inactive", sendrecv: "sendrecv" }[media.dir];
      this.reply(msg, rinfo, 200, "OK", [`Contact: <sip:600@127.0.0.1:${this.port}>`, "Content-Type: application/sdp"], this.sdp(existing.rtpPort, media.payloads[0], answerDir));
      return;
    }
    if (!this.challenge(msg, rinfo)) return;
    this.events.invites++;
    this.reply(msg, rinfo, 100, "Trying");
    const media = sdpMedia(msg.body);
    const call = await this.openRtp(callId, media, true);
    msg.toTag = call.toTag = rand();
    this.reply(msg, rinfo, 180, "Ringing", [`Contact: <sip:600@127.0.0.1:${this.port}>`]);
    setTimeout(() => {
      this.reply(msg, rinfo, 200, "OK", [`Contact: <sip:600@127.0.0.1:${this.port}>`, "Content-Type: application/sdp"], this.sdp(call.rtpPort, call.pt, "sendrecv"));
    }, 300);
  }

  async openRtp(callId, media, echo) {
    const rtp = dgram.createSocket("udp4");
    await new Promise((r) => rtp.bind(0, "127.0.0.1", r));
    const pt = media.payloads.find((p) => p === 0 || p === 8) ?? 0;
    const call = { rtp, rtpPort: rtp.address().port, remote: media, pt, received: 0, energy: 0, dtmfPt: media.dtmf ?? 101, sent: 0 };
    this.calls.set(callId, call);
    rtp.on("message", (m) => {
      const ptIn = m[1] & 0x7f;
      if (ptIn === call.dtmfPt) {
        const ev = m[12], end = !!(m[13] & 0x80);
        if (end && this.events.dtmf.at(-1)?.ts !== m.readUInt32BE(4)) this.events.dtmf.push({ digit: "0123456789*#ABCD"[ev], ts: m.readUInt32BE(4) });
        return;
      }
      call.received++;
      // énergie : écart moyen au silence u-law (0xFF)
      let e = 0;
      for (let i = 12; i < m.length; i++) e += Math.abs((m[i] & 0x7f) - 0x7f);
      call.energy += e / (m.length - 12);
      if (echo && call.remote?.port && call.remote.dir !== "sendonly") {
        rtp.send(m, call.remote.port, call.remote.address); // écho : la voix revient au client
        call.sent++;
      }
    });
    return call;
  }

  sdp(port, pt, dir) {
    const name = pt === 8 ? "PCMA" : "PCMU";
    return ["v=0", `o=sim 1 ${Date.now() % 100000} IN IP4 127.0.0.1`, "s=sim", "c=IN IP4 127.0.0.1", "t=0 0", `m=audio ${port} RTP/AVP ${pt} 101`, `a=rtpmap:${pt} ${name}/8000`, "a=rtpmap:101 telephone-event/8000", "a=fmtp:101 0-16", `a=${dir}`, ""].join("\r\n");
  }

  /** Appel entrant vers le poste enregistré ; renvoie l'id d'appel. */
  async callClient(from = "7001") {
    if (!this.contact) throw new Error("aucun poste enregistré");
    const uri = this.contact.header.match(/<([^>]+)>/)[1];
    const callId = rand() + "@sim";
    const call = await this.openRtp(callId, { payloads: [0] }, false);
    call.incoming = true;
    call.fromTag = rand();
    call.uri = uri;
    call.to = this.contact.from;
    const sdp = this.sdp(call.rtpPort, 0, "sendrecv");
    call.inviteBranch = "z9hG4bK" + rand();
    const invite = [
      `INVITE ${uri} SIP/2.0`,
      `Via: SIP/2.0/UDP 127.0.0.1:${this.port};branch=${call.inviteBranch};rport`,
      `From: "Collègue" <sip:${from}@127.0.0.1>;tag=${call.fromTag}`,
      `To: <sip:${this.user}@127.0.0.1>`,
      `Call-ID: ${callId}`,
      `CSeq: 1 INVITE`,
      `Contact: <sip:${from}@127.0.0.1:${this.port}>`,
      `Max-Forwards: 70`,
      `Content-Type: application/sdp`,
      `Content-Length: ${Buffer.byteLength(sdp)}`,
      "",
      sdp,
    ].join("\r\n");
    this.send(invite, this.contact.from);
    return callId;
  }

  onResponse(msg, rinfo) {
    const callId = msg.h("call-id");
    const call = this.calls.get(callId);
    if (call?.incoming && /INVITE/.test(msg.h("cseq")) && msg.status === 200) {
      call.answered = true;
      call.toHeader = msg.h("to");
      call.remote = sdpMedia(msg.body);
      call.contact = msg.h("contact").match(/<([^>]+)>/)?.[1];
      const ack = [
        `ACK ${call.contact} SIP/2.0`,
        `Via: SIP/2.0/UDP 127.0.0.1:${this.port};branch=z9hG4bK${rand()};rport`,
        `From: "Collègue" <sip:7001@127.0.0.1>;tag=${call.fromTag}`,
        `To: ${call.toHeader}`,
        `Call-ID: ${callId}`,
        `CSeq: 1 ACK`,
        `Max-Forwards: 70`,
        `Content-Length: 0`,
        "",
        "",
      ].join("\r\n");
      this.send(ack, rinfo);
      // Tonalité 1 kHz envoyée au client pendant 3 s
      let seq = 1, ts = 0, n = 0;
      call.toneTimer = setInterval(() => {
        const pkt = Buffer.alloc(12 + 160);
        pkt[0] = 0x80; pkt[1] = 0; pkt.writeUInt16BE(seq++ & 0xffff, 2); pkt.writeUInt32BE(ts, 4); pkt.writeUInt32BE(0x1234, 8);
        for (let i = 0; i < 160; i++) {
          const v = Math.round(8000 * Math.sin((2 * Math.PI * 1000 * (ts + i)) / 8000));
          pkt[12 + i] = linearToUlaw(v);
        }
        ts += 160;
        call.rtp.send(pkt, call.remote.port, call.remote.address);
        call.sent++;
        if (++n >= 150) clearInterval(call.toneTimer);
      }, 20);
    }
  }

  /** Le correspondant raccroche (appel entrant). */
  hangupIncoming(callId) {
    const call = this.calls.get(callId);
    if (!call) return;
    clearInterval(call.toneTimer);
    const bye = [
      `BYE ${call.contact} SIP/2.0`,
      `Via: SIP/2.0/UDP 127.0.0.1:${this.port};branch=z9hG4bK${rand()};rport`,
      `From: "Collègue" <sip:7001@127.0.0.1>;tag=${call.fromTag}`,
      `To: ${call.toHeader}`,
      `Call-ID: ${callId}`,
      `CSeq: 2 BYE`,
      `Max-Forwards: 70`,
      `Content-Length: 0`,
      "",
      "",
    ].join("\r\n");
    this.send(bye, call.to);
    call.rtp.close();
    this.calls.delete(callId);
  }
}

module.exports = { SimPbx, parse, sdpMedia };
