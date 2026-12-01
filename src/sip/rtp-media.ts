import type {
  BodyAndContentType,
  Session,
  SessionDescriptionHandler,
  SessionDescriptionHandlerFactory,
  SessionDescriptionHandlerOptions,
} from "sip.js";
import type { SipBridge } from "../platform/runtime";
import { RTP_CODECS, SAMPLE_RATE } from "./codecs/rtp-codecs";
import type { CallMedia, MediaConnection, MediaSender } from "./media";

/** Lien SIP ouvert : l'adresse locale sert dans le SDP (c=). */
export interface RtpLink {
  bridge: SipBridge;
  localAddress: string;
}

type Direction = "sendrecv" | "sendonly" | "recvonly" | "inactive";

interface RemoteMedia {
  address: string;
  port: number;
  payloads: number[];
  dtmf?: number;
  direction: Direction;
}

const G722 = 9;
const PCMU = 0;
const PCMA = 8;
// Ordre de préférence de nos offres (G.722 = audio HD) ; en réponse, on suit l'ordre du correspondant
const SUPPORTED = [G722, PCMU, PCMA];
const DTMF_DEFAULT = 101;

const handlers = new Map<string, RtpSessionDescriptionHandler>();
const hooked = new WeakSet<SipBridge>();
let nextId = 0;

export function rtpSessionDescriptionHandlerFactory(link: RtpLink): SessionDescriptionHandlerFactory {
  if (!hooked.has(link.bridge)) {
    hooked.add(link.bridge);
    link.bridge.onRtp((callId, pcm) => handlers.get(callId)?.play(pcm));
  }
  return (_session: Session, options?: object) =>
    new RtpSessionDescriptionHandler(link, (options ?? {}) as { audio?: MediaTrackConstraints | boolean });
}

export function parseSdp(sdp: string): RemoteMedia | undefined {
  const lines = sdp.split(/\r?\n/);
  let address = "";
  let direction: Direction = "sendrecv";
  let media: RemoteMedia | undefined;
  let inAudio = false;
  for (const line of lines) {
    if (line.startsWith("m=")) {
      if (media) break; // seule la première section audio compte
      const m = line.match(/^m=audio (\d+)(?:\/\d+)? RTP\/AVP((?: \d+)*)/);
      inAudio = !!m;
      if (m)
        media = {
          address,
          port: Number(m[1]),
          payloads: m[2].trim().split(/\s+/).filter(Boolean).map(Number),
          direction,
        };
      continue;
    }
    const c = line.match(/^c=IN IP4 (\S+)/);
    if (c) {
      if (media && inAudio) media.address = c[1];
      else address = c[1];
      continue;
    }
    const dir = line.match(/^a=(sendrecv|sendonly|recvonly|inactive)\s*$/);
    if (dir) {
      if (media && inAudio) media.direction = dir[1] as Direction;
      else if (!media) direction = dir[1] as Direction;
      continue;
    }
    const ev = line.match(/^a=rtpmap:(\d+) telephone-event\/8000/i);
    if (ev && media && inAudio) media.dtmf = Number(ev[1]);
  }
  return media;
}

const ANSWER_DIRECTION: Record<Direction, Direction> = {
  sendrecv: "sendrecv",
  sendonly: "recvonly",
  recvonly: "sendonly",
  inactive: "inactive",
};

/**
 * Média d'un appel en SIP classique : SDP RTP/AVP en G.722 (audio HD) ou G.711 (u-law, A-law),
 * avec DTMF RFC 4733. La voix passe par electron/sip-udp.cjs (ou le pont Android) ; ici on capte
 * le micro et on joue la voix reçue, dans un contexte audio à 16 kHz.
 */
export class RtpSessionDescriptionHandler implements SessionDescriptionHandler, CallMedia {
  readonly id = `rtp-${Date.now().toString(36)}-${nextId++}`;
  readonly peerConnection: MediaConnection;

  private readonly link: RtpLink;
  private readonly audio: MediaTrackConstraints | boolean;
  private ctx?: AudioContext;
  private capture?: AudioWorkletNode;
  private playback?: AudioWorkletNode;
  private source?: MediaStreamAudioSourceNode;
  private output?: MediaStreamAudioDestinationNode;
  private mic?: MediaStream;
  private localPort = 0;
  private ready?: Promise<void>;
  private readonly sender: MediaSender & { track: MediaStreamTrack | null };
  private readonly silent = new MediaStream();
  private remote?: RemoteMedia;
  private remoteOffer?: RemoteMedia;
  private localOfferPending = false;
  private payloadType = PCMU;
  private dtmfType = DTMF_DEFAULT;
  private readonly sessionId = Math.floor(Math.random() * 1e9);
  private version = 0;
  private closed = false;

  constructor(link: RtpLink, options: { audio?: MediaTrackConstraints | boolean }) {
    this.link = link;
    this.audio = options.audio ?? true;
    handlers.set(this.id, this);
    this.sender = {
      track: null,
      replaceTrack: async (track) => this.useTrack(track),
    };
    this.peerConnection = {
      getSenders: () => [this.sender],
      signalingState: "stable",
      iceConnectionState: "connected",
      addEventListener: () => {
        /* pas d'ICE en RTP classique */
      },
    };
  }

  get remoteMediaStream(): MediaStream {
    return this.output?.stream ?? this.silent;
  }

  hasDescription(contentType: string) {
    return contentType === "application/sdp";
  }

  async getDescription(options?: SessionDescriptionHandlerOptions): Promise<BodyAndContentType> {
    await this.prepare(options);
    const hold = !!(options as { hold?: boolean } | undefined)?.hold;
    let body: string;
    if (this.remoteOffer) {
      body = this.sdp(ANSWER_DIRECTION[this.remoteOffer.direction], [this.payloadType], this.remoteOffer.dtmf);
      this.remoteOffer = undefined;
    } else {
      body = this.sdp(hold ? "sendonly" : "sendrecv", SUPPORTED, DTMF_DEFAULT);
      this.localOfferPending = true;
    }
    return { body, contentType: "application/sdp" };
  }

  async setDescription(sdp: string): Promise<void> {
    const media = parseSdp(sdp);
    if (!media) throw new Error("SDP sans flux audio RTP/AVP");
    const offer = !this.localOfferPending;
    this.localOfferPending = false;
    const codec = media.payloads.find((pt) => SUPPORTED.includes(pt));
    if (codec === undefined && media.port !== 0) throw new Error("Aucun codec commun (G.722 ou G.711 requis)");
    if (codec !== undefined) this.payloadType = codec;
    if (media.dtmf !== undefined) this.dtmfType = media.dtmf;
    this.remote = media;
    if (offer) this.remoteOffer = media;
    await this.prepare();
    // Notre sens est l'inverse du leur (offre comme réponse) ; 0.0.0.0 = ancienne façon de mettre en attente
    const ours = ANSWER_DIRECTION[media.direction];
    const reachable = media.port !== 0 && media.address !== "0.0.0.0";
    const sending = reachable && (ours === "sendrecv" || ours === "sendonly");
    this.link.bridge.rtpRemote(
      this.id,
      reachable ? media.address : "",
      media.port,
      this.payloadType,
      this.dtmfType,
      sending,
    );
  }

  async rollbackDescription() {
    this.localOfferPending = false;
    this.remoteOffer = undefined;
  }

  sendDtmf(tones: string): boolean {
    if (!this.remote?.port) return false;
    let chain = Promise.resolve(true);
    for (const tone of tones) chain = chain.then(() => this.link.bridge.rtpDtmf(this.id, tone));
    void chain.catch(() => {});
    return true;
  }

  /** Voix reçue (16 kHz, 16 bits) */
  play(pcm: Int16Array) {
    this.playback?.port.postMessage(pcm, [pcm.buffer]);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    handlers.delete(this.id);
    this.link.bridge.rtpClose(this.id);
    this.mic?.getTracks().forEach((t) => t.stop());
    this.capture?.port.close();
    this.playback?.port.close();
    void this.ctx?.close().catch(() => {});
  }

  // ------------------------------------------------------------------ interne

  private prepare(options?: SessionDescriptionHandlerOptions) {
    this.ready ??= this.setup(options);
    return this.ready;
  }

  private async setup(options?: SessionDescriptionHandlerOptions) {
    const constraints = (options?.constraints as { audio?: MediaTrackConstraints | boolean } | undefined)?.audio;
    const [{ port }, mic] = await Promise.all([
      this.link.bridge.rtpOpen(this.id),
      navigator.mediaDevices.getUserMedia({ audio: constraints ?? this.audio, video: false }),
    ]);
    if (this.closed) {
      mic.getTracks().forEach((t) => t.stop());
      throw new Error("Appel terminé");
    }
    this.localPort = port;
    this.mic = mic;

    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
    this.ctx = ctx;
    await ctx.audioWorklet.addModule(new URL("./worklets/bz-audio.js", document.baseURI).href);
    this.capture = new AudioWorkletNode(ctx, "bz-capture", { numberOfInputs: 1, numberOfOutputs: 1 });
    this.capture.port.onmessage = (e: MessageEvent<Int16Array>) => this.link.bridge.rtpSend(this.id, e.data);
    // La capture doit être reliée à la sortie pour être traitée : gain nul, rien n'est entendu
    const mute = ctx.createGain();
    mute.gain.value = 0;
    this.capture.connect(mute).connect(ctx.destination);

    this.playback = new AudioWorkletNode(ctx, "bz-playback", { numberOfInputs: 0, numberOfOutputs: 1 });
    this.output = ctx.createMediaStreamDestination();
    this.playback.connect(this.output);

    this.useTrack(mic.getAudioTracks()[0] ?? null);
    await ctx.resume().catch(() => {});
  }

  private useTrack(track: MediaStreamTrack | null) {
    this.source?.disconnect();
    this.source = undefined;
    this.sender.track = track;
    if (track && this.ctx && this.capture) {
      this.source = this.ctx.createMediaStreamSource(new MediaStream([track]));
      this.source.connect(this.capture);
    }
  }

  private sdp(direction: Direction, payloads: number[], dtmf: number | undefined) {
    const address = this.link.localAddress || "0.0.0.0";
    const types = dtmf !== undefined ? [...payloads, dtmf] : payloads;
    const lines = [
      "v=0",
      `o=- ${this.sessionId} ${this.version++} IN IP4 ${address}`,
      "s=BZ Connect",
      `c=IN IP4 ${address}`,
      "t=0 0",
      `m=audio ${this.localPort} RTP/AVP ${types.join(" ")}`,
      // Horloge RTP de G.722 annoncée à 8000 Hz (RFC 3551), comme pour G.711
      ...payloads.map((pt) => `a=rtpmap:${pt} ${RTP_CODECS[pt].name}/8000`),
      ...(dtmf !== undefined ? [`a=rtpmap:${dtmf} telephone-event/8000`, `a=fmtp:${dtmf} 0-16`] : []),
      "a=ptime:20",
      `a=${direction}`,
    ];
    return lines.join("\r\n") + "\r\n";
  }
}
