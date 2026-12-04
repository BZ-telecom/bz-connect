// Couche téléphonie : enveloppe SIP.js (UserAgent + Registerer + Inviter/Invitation + Subscriber).
// - Jusqu'à 2 appels simultanés (double appel, mise en attente, permutation)
// - Transfert direct (REFER) et transfert avec annonce (REFER + Replaces)
// - Messagerie vocale : voyant de messages (MWI, événement message-summary)
// - Voyants BLF : état des autres extensions (événement dialog)

import {
  Invitation,
  Inviter,
  Registerer,
  RegistererState,
  Session,
  SessionState,
  Subscriber,
  SubscriptionState,
  UserAgent,
  Web,
  type Notification as SipNotification,
  type URI,
} from "sip.js";
import { APP_VERSION } from "../config/version";
import { sipServerOf, type Settings } from "../data/settings";
import { sipBridge } from "../platform/sip-bridge";
import type { CallMedia } from "./media";
import { RtpSessionDescriptionHandler, rtpSessionDescriptionHandlerFactory, type RtpLink } from "./rtp-media";
import { UdpTransport } from "./udp-transport";

export type RegState = "offline" | "connecting" | "registered" | "error";

export interface CallInfo {
  id: string;
  direction: "in" | "out";
  remote: string; // numéro / user part
  remoteName?: string;
  state: "ringing" | "dialing" | "early" | "active";
  muted: boolean;
  held: boolean;
  startedAt?: number; // horodatage de la prise d'appel
  /** Appel de consultation d'un transfert avec annonce : id de l'appel à transférer */
  transferOf?: string;
}

export interface CallEnd {
  call: CallInfo;
  reason: string;
  answered: boolean;
  rejectedLocally: boolean;
}

export interface Mwi {
  waiting: boolean;
  newMessages: number;
  oldMessages: number;
}

/** État d'une extension surveillée (BLF) */
export type BlfState = "idle" | "ringing" | "busy" | "away" | "dnd" | "offline" | "unknown";

/** Nombre maximal d'appels simultanés (au-delà : « occupé ») */
const MAX_CALLS = 2;

/** Attend la promesse au plus `ms` millisecondes (les erreurs sont ignorées). */
function withTimeout(p: Promise<unknown>, ms: number): Promise<unknown> {
  return Promise.race([p.catch(() => undefined), new Promise((r) => window.setTimeout(r, ms))]);
}

interface CallCtx {
  info: CallInfo;
  session: Session;
  endReason: string;
  rejectedLocally: boolean;
  /** Renégociation du chemin de la voix en cours (changement de réseau) */
  restarting?: boolean;
  iceTimer?: number;
}

let seq = 0;

/** Média d'un appel, en WebRTC comme en SIP classique */
function mediaOf(session?: Session): CallMedia | undefined {
  const h = session?.sessionDescriptionHandler;
  return h instanceof Web.SessionDescriptionHandler || h instanceof RtpSessionDescriptionHandler ? h : undefined;
}

export class Phone {
  private ua?: UserAgent;
  private registerer?: Registerer;
  private settings?: Settings;
  private reconnectTimer?: number;
  private reconnectAttempts = 0;
  private stopping = false;
  private calls = new Map<string, CallCtx>();
  private activeId?: string;
  private mwiSub?: Subscriber;
  private blfSubs = new Map<string, Subscriber[]>();
  /** État reçu par extension, par événement : « dialog » (comme Yealink / Grandstream) et « presence » */
  private blfParts = new Map<string, { dialog?: BlfState; presence?: BlfState }>();
  /** Diagnostic : état de chaque abonnement (« 7001 dialog » → « OK », « refusé »…) */
  readonly blfStatus = new Map<string, string>();
  private blfWanted = new Set<string>();
  /** Abonnements BLF à envoyer, par paquets (voir pumpBlf) */
  private blfQueue: string[] = [];
  private blfTimer?: number;

  regState: RegState = "offline";
  /** Ne pas déranger : les appels entrants sont refusés (occupé → messagerie vocale). */
  dnd = false;
  /** Contraintes du micro (choix du périphérique, annulation d'écho…) */
  micConstraints: () => MediaTrackConstraints | boolean = () => true;
  mwi: Mwi = { waiting: false, newMessages: 0, oldMessages: 0 };
  blf = new Map<string, BlfState>();

  // Callbacks branchés par l'interface
  onRegState: (state: RegState, detail?: string) => void = () => {};
  /** Un appel a changé (état, attente, muet…) : réafficher l'écran d'appel */
  onCallUpdate: (call: CallInfo) => void = () => {};
  /** Nouvel appel entrant. `waiting` = un autre appel est déjà en cours (double appel). */
  onIncoming: (call: CallInfo, waiting: boolean) => void = () => {};
  onCallEnded: (end: CallEnd) => void = () => {};
  onMwi: (mwi: Mwi) => void = () => {};
  onBlf: (ext: string, state: BlfState) => void = () => {};
  /** Changement de réseau pendant un appel : « recovering » puis « recovered » ou « failed » */
  onNetwork: (state: "recovering" | "recovered" | "failed") => void = () => {};
  /** Le transport a été rétabli pendant des appels : relancer la voix après l'enregistrement */
  private recoverAfterRegister = false;
  /** Conférence à 3 : mixage des voix dans l'app (fonctionne avec n'importe quel PBX) */
  private conf?: {
    ac: AudioContext;
    ids: string[];
    micGain: GainNode;
    originals: Map<string, MediaStreamTrack>;
    playback: MediaStreamAudioDestinationNode;
  };

  constructor(private remoteAudio: HTMLAudioElement) {
    window.addEventListener("online", () => this.scheduleReconnect(0));
  }

  // ------------------------------------------------------------------ accès aux appels

  /** Appel affiché / dont on entend le son (compatibilité : « l'appel en cours ») */
  get call(): CallInfo | undefined {
    return this.activeId ? this.calls.get(this.activeId)?.info : undefined;
  }

  /** Tous les appels, l'actif en premier */
  get allCalls(): CallInfo[] {
    const list = [...this.calls.values()].map((c) => c.info);
    return list.sort((a, b) => (a.id === this.activeId ? -1 : b.id === this.activeId ? 1 : 0));
  }

  /** Les autres appels que l'appel affiché (en attente, ou entrant en double appel) */
  get otherCalls(): CallInfo[] {
    return this.allCalls.filter((c) => c.id !== this.activeId);
  }

  private ctx(id?: string): CallCtx | undefined {
    return this.calls.get(id ?? this.activeId ?? "");
  }

  // ------------------------------------------------------------------ compte

  async connect(settings: Settings) {
    await this.disconnect();
    if (settings.transport === "udp" && !sipBridge)
      throw new Error("SIP classique UDP indisponible sur cet appareil");
    this.settings = settings;
    this.stopping = false;

    const uri = UserAgent.makeURI(`sip:${settings.username}@${settings.domain}`);
    if (!uri) throw new Error("Adresse SIP invalide (vérifie l'extension et le domaine)");

    this.setReg("connecting");

    const iceServers: RTCIceServer[] = settings.stunServer ? [{ urls: settings.stunServer }] : [];
    const udp = this.usesUdp(settings);
    const server = sipServerOf(settings);
    const link: RtpLink | undefined = udp ? { bridge: sipBridge!, localAddress: "" } : undefined;
    // SIP classique (app de bureau) : transport UDP et média RTP à la place de WebSocket et WebRTC
    const transport = link
      ? {
          transportConstructor: UdpTransport,
          transportOptions: {
            bridge: link.bridge,
            host: server.host,
            port: server.port,
            traceSip: settings.debug,
            onLocalAddress: (address: string, port: number) => {
              link.localAddress = address;
              // Contact = adresse réelle de la socket, pour que le PBX puisse nous appeler
              const contact = (this.ua as unknown as { contact?: { uri: URI } } | undefined)?.contact;
              if (contact) {
                // Au nom du poste (sip:300@…), comme les téléphones de bureau : le SBC de BZ retrouve
                // le destinataire des appels entrants par ce nom
                contact.uri.user = settings.username;
                contact.uri.host = address;
                contact.uri.port = port;
              }
            },
          },
          contactParams: { transport: "udp" },
          forceRport: true,
          sessionDescriptionHandlerFactory: rtpSessionDescriptionHandlerFactory(link),
        }
      : { transportOptions: { server: settings.wssUrl, traceSip: settings.debug } };

    const ua = new UserAgent({
      uri,
      displayName: settings.displayName || settings.username,
      authorizationUsername: settings.authUser || settings.username,
      // Mot de passe en clair, ou hachage HA1 (MD5 user:realm:password) comme le permet Linphone
      ...(settings.password ? { authorizationPassword: settings.password } : { authorizationHa1: settings.ha1 }),
      ...transport,
      logLevel: settings.debug ? "debug" : "warn",
      userAgentString: `BZ-Connect/${APP_VERSION} (SIP.js)`,
      sessionDescriptionHandlerFactoryOptions: {
        iceGatheringTimeout: 1500,
        peerConnectionConfiguration: { iceServers },
      },
      delegate: {
        onInvite: (invitation: Invitation) => this.handleInvite(invitation),
        // MWI non sollicité (Asterisk avec « mailboxes » sur l'AOR)
        onNotify: (n: SipNotification) => this.handleNotify(n),
        onDisconnect: (error?: Error) => {
          if (this.stopping) return;
          this.setReg("error", error ? `Connexion perdue : ${error.message}` : "Connexion perdue");
          // Pendant un appel : on garde l'appel et on se reconnecte tout de suite (Wi-Fi ↔ 4G)
          if (this.calls.size) {
            this.onNetwork("recovering");
            this.reconnectAttempts = 0;
            this.scheduleReconnect(300);
          } else this.scheduleReconnect();
        },
        onConnect: () => {
          this.reconnectAttempts = 0;
          if (this.calls.size) this.recoverAfterRegister = true;
          void this.register();
        },
      },
    });
    this.ua = ua;

    this.registerer = new Registerer(ua, { expires: 300 });
    this.registerer.stateChange.addListener((state) => {
      if (state === RegistererState.Registered) {
        this.setReg("registered");
        this.startSubscriptions();
        if (this.recoverAfterRegister) {
          this.recoverAfterRegister = false;
          void this.recoverCalls();
        }
      } else if (state === RegistererState.Unregistered && !this.stopping && this.regState === "registered")
        this.setReg("offline");
    });

    try {
      await ua.start(); // onConnect déclenche l'enregistrement
    } catch (e) {
      this.setReg(
        "error",
        udp
          ? `Impossible de joindre ${server.host}:${server.port} (adresse ou pare-feu ?)`
          : `Impossible de joindre ${settings.wssUrl} (certificat, port 8089 ou pare-feu ?)`,
      );
      this.scheduleReconnect();
      throw e;
    }
  }

  private async register() {
    if (!this.registerer) return;
    try {
      await this.registerer.register({
        requestDelegate: {
          onReject: (res) => {
            const code = res.message.statusCode;
            const hint =
              code === 401 || code === 403
                ? " — vérifie l'extension et le mot de passe (Secret)"
                : code === 404
                  ? " — extension inconnue"
                  : "";
            this.setReg("error", `Refus ${code} ${res.message.reasonPhrase}${hint}`);
          },
        },
      });
    } catch (e) {
      this.setReg("error", `Enregistrement impossible : ${(e as Error).message}`);
    }
  }

  async disconnect() {
    this.stopping = true;
    window.clearTimeout(this.reconnectTimer);
    const ua = this.ua;
    const registerer = this.registerer;
    this.ua = undefined;
    this.registerer = undefined;
    // Chaque étape est bornée dans le temps : avec un serveur injoignable (certificat refusé,
    // réseau coupé), SIP.js peut attendre très longtemps une réponse qui ne viendra jamais.
    for (const id of [...this.calls.keys()]) await withTimeout(this.hangup(id), 2000);
    this.stopSubscriptions();
    if (registerer?.state === RegistererState.Registered) await withTimeout(registerer.unregister(), 2000);
    if (ua) await withTimeout(ua.stop(), 3000);
    this.setReg("offline");
  }

  private scheduleReconnect(delayMs?: number) {
    if (this.stopping || !this.ua) return;
    window.clearTimeout(this.reconnectTimer);
    // Pendant un appel : essais rapprochés (l'appel attend), sinon espacés
    const delay =
      delayMs ??
      (this.calls.size
        ? Math.min(3000, 500 * 2 ** this.reconnectAttempts++)
        : Math.min(30000, 2000 * 2 ** this.reconnectAttempts++));
    this.reconnectTimer = window.setTimeout(async () => {
      if (!this.ua || this.stopping) return;
      try {
        await this.ua.reconnect(); // onConnect relance register()
      } catch {
        this.scheduleReconnect();
      }
    }, delay);
  }

  /** Attend l'enregistrement SIP (utilisé au réveil par notification push). */
  waitRegistered(timeoutMs: number): Promise<boolean> {
    const start = Date.now();
    return new Promise((resolve) => {
      const tick = () => {
        if (this.regState === "registered") return resolve(true);
        if (Date.now() - start > timeoutMs) return resolve(false);
        window.setTimeout(tick, 100);
      };
      tick();
    });
  }

  private setReg(state: RegState, detail?: string) {
    this.regState = state;
    this.onRegState(state, detail);
  }

  // ------------------------------------------------------------------ appels

  private targetUri(number: string) {
    const clean = number.trim();
    if (clean.startsWith("sip:")) return UserAgent.makeURI(clean);
    if (clean.includes("@")) return UserAgent.makeURI(`sip:${clean}`);
    return UserAgent.makeURI(`sip:${clean.replace(/[\s\-().]/g, "")}@${this.settings?.domain}`);
  }

  /** Appel sortant. Un appel en cours est d'abord mis en attente (double appel). */
  async dial(number: string, opts: { transferOf?: string } = {}) {
    if (!this.ua || this.regState !== "registered") throw new Error("Pas enregistré sur le PBX");
    if (this.calls.size >= MAX_CALLS) throw new Error("Déjà deux appels en cours");
    const target = this.targetUri(number);
    if (!target) throw new Error("Numéro invalide");

    await this.holdActiveIfNeeded();

    const inviter = new Inviter(this.ua, target, {
      sessionDescriptionHandlerOptions: { constraints: { audio: this.micConstraints(), video: false } },
    });
    const info: CallInfo = {
      id: `c${++seq}`,
      direction: "out",
      remote: target.user ?? number,
      state: "dialing",
      muted: false,
      held: false,
      transferOf: opts.transferOf,
    };
    const ctx = this.track(inviter, info);
    this.activeId = info.id;
    this.onCallUpdate(info);

    await inviter.invite({
      requestDelegate: {
        onProgress: (res) => {
          // 180/183 : ça sonne chez le correspondant
          if (res.message.statusCode === 180 || res.message.statusCode === 183) {
            info.state = "early";
            this.onCallUpdate(info);
          }
        },
        onReject: (res) => {
          const c = res.message.statusCode;
          ctx.endReason =
            c === 486 || c === 600
              ? "Occupé"
              : c === 404
                ? "Numéro introuvable"
                : c === 480
                  ? "Indisponible"
                  : c === 487
                    ? "Annulé"
                    : `${c} ${res.message.reasonPhrase}`;
        },
      },
    });
  }

  private handleInvite(invitation: Invitation) {
    if (this.calls.size >= MAX_CALLS) {
      void invitation.reject({ statusCode: 486 });
      return;
    }
    const waiting = this.calls.size > 0;
    const rid = invitation.remoteIdentity;
    const info: CallInfo = {
      id: `c${++seq}`,
      direction: "in",
      remote: rid.uri.user ?? "Inconnu",
      remoteName: rid.displayName || undefined,
      state: "ringing",
      muted: false,
      held: false,
    };
    const ctx = this.track(invitation, info);
    if (this.dnd) {
      // Ne pas déranger : refus immédiat, l'appel apparaît comme manqué dans l'historique
      ctx.endReason = "Ne pas déranger";
      void invitation.reject({ statusCode: 486 }).catch(() => {});
      return;
    }
    // Pas d'autre appel : cet appel devient l'appel affiché. Sinon il attend une réponse.
    if (!waiting) this.activeId = info.id;
    this.onIncoming(info, waiting);
  }

  /** Répondre. En double appel, l'appel en cours est mis en attente d'abord. */
  async answer(id?: string) {
    const ctx = this.ctx(id ?? this.firstRinging()?.info.id);
    const s = ctx?.session;
    if (!ctx || !(s instanceof Invitation) || s.state !== SessionState.Initial) return;
    if (ctx.info.id !== this.activeId) await this.holdActiveIfNeeded();
    this.activeId = ctx.info.id;
    await s.accept({
      sessionDescriptionHandlerOptions: { constraints: { audio: this.micConstraints(), video: false } },
    });
  }

  private firstRinging(): CallCtx | undefined {
    return [...this.calls.values()].find((c) => c.info.direction === "in" && c.info.state === "ringing");
  }

  async decline(id?: string) {
    const ctx = this.ctx(id ?? this.firstRinging()?.info.id);
    const s = ctx?.session;
    if (!ctx || !(s instanceof Invitation) || s.state !== SessionState.Initial) return;
    ctx.rejectedLocally = true;
    // 486 : FreePBX renvoie alors vers la messagerie vocale (selon la config de l'extension)
    await s.reject({ statusCode: 486 });
  }

  async hangup(id?: string) {
    const ctx = this.ctx(id);
    if (!ctx) return;
    const s = ctx.session;
    switch (s.state) {
      case SessionState.Initial:
      case SessionState.Establishing:
        if (s instanceof Inviter) await s.cancel();
        else if (s instanceof Invitation) {
          ctx.rejectedLocally = true;
          await s.reject();
        }
        break;
      case SessionState.Established:
        await s.bye();
        break;
    }
  }

  private track(session: Session, info: CallInfo): CallCtx {
    const ctx: CallCtx = { info, session, endReason: "", rejectedLocally: false };
    this.calls.set(info.id, ctx);

    session.delegate = {
      onBye: (bye) => {
        ctx.endReason = "Le correspondant a raccroché";
        void bye.accept().catch(() => {}); // 200 OK, sinon le PBX renvoie le BYE
      },
    };

    session.stateChange.addListener((state) => {
      if (state === SessionState.Established) {
        this.watchMedia(ctx);
        info.state = "active";
        info.startedAt = Date.now();
        if (info.id === this.activeId) this.playActiveAudio();
        this.onCallUpdate(info);
      } else if (state === SessionState.Terminated) {
        this.calls.delete(info.id);
        if (this.conf?.ids.includes(info.id)) this.stopConference();
        if (this.activeId === info.id) {
          // L'autre appel (en attente) devient l'appel affiché ; il reste en attente
          this.activeId = this.calls.keys().next().value;
          this.playActiveAudio();
        }
        this.onCallEnded({
          call: info,
          reason: ctx.endReason || (info.startedAt ? "Appel terminé" : "Appel annulé"),
          answered: !!info.startedAt,
          rejectedLocally: ctx.rejectedLocally,
        });
      }
    });
    return ctx;
  }

  private sdh(ctx?: CallCtx): CallMedia | undefined {
    return mediaOf(ctx?.session);
  }

  /** SIP classique : seulement dans l'app de bureau, qui fournit les sockets UDP. */
  private usesUdp(settings: Settings) {
    return settings.transport === "udp" && !!sipBridge;
  }

  /** Le son entendu est toujours celui de l'appel affiché */
  private playActiveAudio() {
    if (this.conf) {
      // Conférence : on entend les deux correspondants
      this.remoteAudio.srcObject = this.conf.playback.stream;
      void this.remoteAudio.play().catch(() => {});
      return;
    }
    const h = this.sdh(this.ctx());
    this.remoteAudio.srcObject = h ? h.remoteMediaStream : null;
    if (h) {
      this.remoteAudio.play().catch(() => {
        /* sera relancé au prochain geste utilisateur */
      });
    }
  }

  /**
   * Muet fiable : après chaque renégociation (attente, re-INVITE du serveur), SIP.js peut
   * réactiver le micro. On réapplique l'état voulu dès que la négociation est terminée.
   */
  private watchMedia(ctx: CallCtx) {
    const pc = this.sdh(ctx)?.peerConnection;
    if (!pc) return;
    pc.addEventListener("signalingstatechange", () => {
      if (pc.signalingState === "stable") this.applyMic(ctx);
    });
    // Chemin de la voix coupé (changement de réseau, Wi-Fi perdu) : on le renégocie
    pc.addEventListener("iceconnectionstatechange", () => {
      const st = pc.iceConnectionState;
      window.clearTimeout(ctx.iceTimer);
      if (st === "failed") void this.restartMedia(ctx);
      else if (st === "disconnected")
        // « disconnected » se rétablit souvent seul : on laisse 2,5 s avant d'agir
        ctx.iceTimer = window.setTimeout(() => {
          if (pc.iceConnectionState === "disconnected") void this.restartMedia(ctx);
        }, 2500);
      else if ((st === "connected" || st === "completed") && ctx.restarting) {
        ctx.restarting = false;
        this.onNetwork("recovered");
      }
    });
    this.applyMic(ctx);
  }

  /** Changement de réseau signalé par le système (navigateur, téléphone) pendant un appel. */
  networkChanged() {
    if (!this.ua) return;
    if (this.settings && this.usesUdp(this.settings)) {
      // SIP classique : nouvelle adresse locale → on rouvre la socket et on se réenregistre
      if (this.calls.size) {
        this.onNetwork("recovering");
        this.recoverAfterRegister = true;
      }
      void this.ua.reconnect().catch(() => this.scheduleReconnect(0));
      return;
    }
    if (!this.calls.size) return;
    if (this.ua.isConnected()) void this.recoverCalls();
    else {
      this.onNetwork("recovering");
      this.reconnectAttempts = 0;
      this.scheduleReconnect(0);
    }
  }

  /** Relance la voix de tous les appels établis (après reconnexion au PBX). */
  private async recoverCalls() {
    for (const ctx of [...this.calls.values()]) await this.restartMedia(ctx);
  }

  /**
   * ICE restart : re-INVITE avec de nouvelles adresses (nouveau réseau). L'appel continue, avec
   * une coupure de 1 à 3 secondes. L'état d'attente (hold) est conservé.
   */
  private async restartMedia(ctx: CallCtx) {
    const s = ctx.session;
    if (s.state !== SessionState.Established || ctx.restarting) return;
    if (!this.ua?.isConnected()) {
      // Le transport est tombé aussi : la reconnexion relancera la voix
      this.onNetwork("recovering");
      this.recoverAfterRegister = true;
      this.scheduleReconnect(0);
      return;
    }
    ctx.restarting = true;
    this.onNetwork("recovering");
    const opts = (s.sessionDescriptionHandlerOptionsReInvite ?? {}) as Web.SessionDescriptionHandlerOptions & {
      offerOptions?: RTCOfferOptions;
    };
    opts.offerOptions = { ...(opts.offerOptions ?? {}), iceRestart: true };
    s.sessionDescriptionHandlerOptionsReInvite = opts;
    const done = (ok: boolean) => {
      delete opts.offerOptions?.iceRestart;
      if (!ok) {
        ctx.restarting = false;
        this.onNetwork("failed");
      }
    };
    try {
      await new Promise<void>((resolve, reject) => {
        s.invite({
          requestDelegate: {
            onAccept: () => resolve(),
            onReject: () => reject(new Error("renégociation refusée")),
          },
        }).catch(reject);
      });
      done(true);
      // Pas d'événement ICE (ex. chemin déjà rétabli) : considéré comme rétabli après 4 s
      window.setTimeout(() => {
        if (ctx.restarting) {
          ctx.restarting = false;
          this.onNetwork("recovered");
        }
      }, 4000);
    } catch {
      done(false);
    }
  }

  private applyMic(ctx: CallCtx) {
    if (this.conf?.ids.includes(ctx.info.id)) {
      // Pistes envoyées = mélange (micro + autre correspondant) : toujours actives
      this.sdh(ctx)
        ?.peerConnection?.getSenders()
        .forEach((sender) => sender.track && (sender.track.enabled = true));
      this.conf.micGain.gain.value = ctx.info.muted ? 0 : 1;
      return;
    }
    const enabled = !ctx.info.muted && !ctx.info.held;
    this.sdh(ctx)
      ?.peerConnection?.getSenders()
      .forEach((sender) => {
        if (sender.track?.kind === "audio") sender.track.enabled = enabled;
      });
  }

  // ------------------------------------------------------------------ conférence

  get inConference() {
    return !!this.conf;
  }
  get conferenceIds(): string[] {
    return this.conf ? [...this.conf.ids] : [];
  }

  /**
   * Conférence à 3 : réunit les deux appels en cours. Chaque correspondant reçoit le micro +
   * la voix de l'autre ; on entend les deux. Tout se fait dans l'app (Web Audio), sans ConfBridge.
   */
  async startConference() {
    if (this.conf) return;
    const ctxs = [...this.calls.values()].filter((c) => c.session.state === SessionState.Established);
    if (ctxs.length < 2) throw new Error("Il faut deux appels en cours pour faire une conférence");
    const two = ctxs.slice(0, 2);
    for (const c of two) if (c.info.held) await this.setHold(false, c.info.id);

    const ac = new AudioContext();
    await ac.resume().catch(() => {});
    const senderOf = (c: CallCtx) =>
      this.sdh(c)
        ?.peerConnection?.getSenders()
        .find((x) => x.track?.kind === "audio");
    const originals = new Map<string, MediaStreamTrack>();
    for (const c of two) {
      const t = senderOf(c)?.track;
      if (!t) throw new Error("Son de l'appel indisponible");
      originals.set(c.info.id, t);
    }
    // Micro : la piste du premier appel (même micro pour les deux)
    const mic = ac.createMediaStreamSource(new MediaStream([originals.get(two[0].info.id)!]));
    const micGain = ac.createGain();
    micGain.gain.value = two[0].info.muted ? 0 : 1;
    mic.connect(micGain);
    const remoteOf = (c: CallCtx) => {
      const st = this.sdh(c)?.remoteMediaStream;
      return st && st.getAudioTracks().length ? ac.createMediaStreamSource(st) : undefined;
    };
    const [ra, rb] = [remoteOf(two[0]), remoteOf(two[1])];
    const playback = ac.createMediaStreamDestination();
    ra?.connect(playback);
    rb?.connect(playback);
    // Ce que reçoit A : micro + B ; ce que reçoit B : micro + A
    const toA = ac.createMediaStreamDestination();
    const toB = ac.createMediaStreamDestination();
    micGain.connect(toA);
    micGain.connect(toB);
    rb?.connect(toA);
    ra?.connect(toB);
    await senderOf(two[0])!.replaceTrack(toA.stream.getAudioTracks()[0]);
    await senderOf(two[1])!.replaceTrack(toB.stream.getAudioTracks()[0]);

    this.conf = { ac, ids: two.map((c) => c.info.id), micGain, originals, playback };
    // Muet commun
    const muted = two.some((c) => c.info.muted);
    for (const c of two) {
      c.info.muted = muted;
      this.applyMic(c);
    }
    micGain.gain.value = muted ? 0 : 1;
    this.playActiveAudio();
    for (const c of two) this.onCallUpdate(c.info);
  }

  /** Fin de la conférence (un participant a raccroché) : l'appel restant redevient normal. */
  private stopConference() {
    const conf = this.conf;
    if (!conf) return;
    this.conf = undefined;
    for (const id of conf.ids) {
      const c = this.calls.get(id);
      const sender = this.sdh(c)
        ?.peerConnection?.getSenders()
        .find((x) => x.track?.kind === "audio");
      const orig = conf.originals.get(id);
      if (c && sender && orig) {
        void sender.replaceTrack(orig).catch(() => {});
        this.applyMic(c);
        this.onCallUpdate(c.info);
      }
    }
    void conf.ac.close().catch(() => {});
    this.playActiveAudio();
  }

  /** Raccroche toute la conférence. */
  async hangupConference() {
    const ids = this.conferenceIds;
    for (const id of ids) await this.hangup(id).catch(() => {});
  }

  /** Sons d'un appel (pour l'enregistrement) */
  mediaFor(id?: string): { remote?: MediaStream; local?: MediaStreamTrack } {
    const h = this.sdh(this.ctx(id));
    const local = h?.peerConnection
      ?.getSenders()
      .map((x) => x.track)
      .find((t): t is MediaStreamTrack => t?.kind === "audio");
    return { remote: h?.remoteMediaStream, local: local ?? undefined };
  }

  /**
   * Compose un code de service du PBX en arrière-plan (ex. *78 = ne pas déranger chez FreePBX),
   * sans écran d'appel : on écoute la confirmation sans la jouer, puis on raccroche.
   * Résout true si le PBX a répondu au code.
   */
  featureCode(code: string): Promise<boolean> {
    const ua = this.ua;
    if (!ua || this.regState !== "registered") return Promise.reject(new Error("Pas enregistré sur le PBX"));
    const target = this.targetUri(code);
    if (!target) return Promise.reject(new Error("Numéro invalide"));
    const inviter = new Inviter(ua, target, {
      sessionDescriptionHandlerOptions: { constraints: { audio: this.micConstraints(), video: false } },
    });
    return new Promise((resolve) => {
      let ok = false;
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(guard);
        resolve(ok);
      };
      const end = () => {
        if (inviter.state === SessionState.Established) void inviter.bye().catch(() => {});
        else if (inviter.state === SessionState.Establishing) void inviter.cancel().catch(() => {});
      };
      const guard = window.setTimeout(() => {
        end();
        done();
      }, 9000);
      inviter.stateChange.addListener((st) => {
        if (st === SessionState.Established) {
          ok = true;
          // Micro coupé : seul le PBX parle (message de confirmation)
          mediaOf(inviter)
            ?.peerConnection?.getSenders()
            .forEach((x) => x.track && (x.track.enabled = false));
          window.setTimeout(() => {
            end();
            done();
          }, 2500);
        } else if (st === SessionState.Terminated) done();
      });
      inviter.invite().catch(() => done());
    });
  }

  // ------------------------------------------------------------------ en appel

  setMute(muted: boolean, id?: string) {
    const ctx = this.ctx(id);
    if (!ctx) return;
    // En conférence, le muet vaut pour tout le monde
    if (this.conf?.ids.includes(ctx.info.id))
      for (const cid of this.conf.ids) {
        const c = this.calls.get(cid);
        if (c && c !== ctx) {
          c.info.muted = muted;
          this.onCallUpdate(c.info);
        }
      }
    ctx.info.muted = muted;
    this.applyMic(ctx);
    this.onCallUpdate(ctx.info);
  }

  async setHold(held: boolean, id?: string) {
    const ctx = this.ctx(id);
    const s = ctx?.session;
    if (!ctx || !s || s.state !== SessionState.Established) return;
    if (ctx.info.held === held) return;
    // Même mécanisme que SimpleUser de SIP.js : re-INVITE en sendonly/inactive
    const opts = (s.sessionDescriptionHandlerOptionsReInvite ?? {}) as Web.SessionDescriptionHandlerOptions;
    opts.hold = held;
    s.sessionDescriptionHandlerOptionsReInvite = opts;
    await new Promise<void>((resolve, reject) => {
      s.invite({
        requestDelegate: {
          onAccept: () => resolve(),
          onReject: () => reject(new Error("Mise en attente refusée par le PBX")),
        },
      }).catch(reject);
    });
    ctx.info.held = held;
    this.applyMic(ctx);
    this.onCallUpdate(ctx.info);
  }

  private async holdActiveIfNeeded() {
    const a = this.ctx();
    if (a && a.info.state === "active" && !a.info.held) await this.setHold(true, a.info.id);
  }

  /** Double appel : passe à l'autre appel (l'actuel est mis en attente, l'autre repris). */
  async swap(toId?: string) {
    const target = toId ?? this.otherCalls.find((c) => c.state === "active")?.id;
    if (!target || target === this.activeId) return;
    await this.holdActiveIfNeeded();
    this.activeId = target;
    await this.setHold(false, target);
    this.playActiveAudio();
    const info = this.ctx(target)?.info;
    if (info) this.onCallUpdate(info);
  }

  sendDtmf(tone: string, id?: string) {
    const ctx = this.ctx(id);
    const s = ctx?.session;
    if (!s || s.state !== SessionState.Established) return;
    // RFC 4733 via RTCDTMFSender (mode par défaut d'Asterisk), sinon SIP INFO
    if (this.sdh(ctx)?.sendDtmf(tone)) return;
    void s.info({
      requestOptions: {
        body: {
          contentDisposition: "render",
          contentType: "application/dtmf-relay",
          content: `Signal=${tone}\r\nDuration=160`,
        },
      },
    });
  }

  /** Transfert direct (aveugle) */
  async blindTransfer(number: string, id?: string) {
    const ctx = this.ctx(id);
    const s = ctx?.session;
    if (!ctx || !s || s.state !== SessionState.Established) throw new Error("Aucun appel établi");
    const target = this.targetUri(number);
    if (!target) throw new Error("Numéro invalide");
    ctx.endReason = `Transféré vers ${target.user}`;
    await s.refer(target); // Asterisk enverra ensuite un BYE
    this.hangupLater(ctx.info.id);
  }

  /**
   * Après un transfert, le PBX raccroche normalement nos appels lui-même. Par sécurité, si un
   * appel transféré est encore ouvert quelques secondes plus tard, on le raccroche.
   */
  private hangupLater(...ids: string[]) {
    window.setTimeout(() => {
      for (const id of ids) if (this.calls.has(id)) void this.hangup(id).catch(() => {});
    }, 3000);
  }

  /** Transfert avec annonce, étape 1 : l'appel est mis en attente et on appelle le destinataire. */
  async startConsultTransfer(number: string) {
    const original = this.ctx();
    if (!original || original.info.state !== "active") throw new Error("Aucun appel établi");
    await this.dial(number, { transferOf: original.info.id });
  }

  /**
   * Transfert avec annonce, étape 2 : relie l'appelant au destinataire consulté
   * (REFER avec Replaces), puis le PBX raccroche nos deux appels.
   */
  async completeConsultTransfer(consultId?: string) {
    const consult = this.ctx(consultId);
    const originalId = consult?.info.transferOf;
    const original = originalId ? this.calls.get(originalId) : undefined;
    if (!consult || !original) throw new Error("Aucun transfert en cours");
    if (consult.session.state !== SessionState.Established) throw new Error("Le destinataire n'a pas encore répondu");
    original.endReason = `Transféré vers ${consult.info.remoteName || consult.info.remote}`;
    consult.endReason = "Transfert effectué";
    await original.session.refer(consult.session);
    this.hangupLater(original.info.id, consult.info.id);
  }

  // ------------------------------------------------------------------ messagerie vocale (MWI)

  private parseMwi(body: string): Mwi | undefined {
    if (!/Messages-Waiting/i.test(body)) return undefined;
    const waiting = /Messages-Waiting:\s*yes/i.test(body);
    const m = body.match(/Voice-Message:\s*(\d+)\/(\d+)/i);
    return { waiting, newMessages: m ? Number(m[1]) : waiting ? 1 : 0, oldMessages: m ? Number(m[2]) : 0 };
  }

  private setMwi(m?: Mwi) {
    if (!m) return;
    this.mwi = m;
    this.onMwi(m);
  }

  private handleNotify(n: SipNotification) {
    const mwi = this.parseMwi(n.request.body ?? "");
    void n.accept();
    this.setMwi(mwi);
  }

  // ------------------------------------------------------------------ voyants BLF

  /**
   * État d'une extension à partir d'un NOTIFY « presence » (PIDF) d'Asterisk :
   *   <basic>closed</basic> + « Unavailable » → déconnecté (aucun appareil enregistré)
   *   note « Ringing »                        → ça sonne
   *   « On the phone » / on-the-phone / hold → en ligne
   *   sinon (« Ready »)                       → disponible
   * Les corps dialog-info (event « dialog ») sont aussi compris, par compatibilité.
   */
  private parseBlf(xml: string): BlfState {
    const body = xml.toLowerCase();
    if (!body.trim()) return "unknown";
    if (body.includes("<dialog-info")) {
      const states = [...body.matchAll(/<state[^>]*>\s*([a-z]+)\s*<\/state>/g)].map((m) => m[1]);
      if (states.includes("confirmed")) return "busy";
      if (states.some((s) => s === "early" || s === "proceeding" || s === "trying")) return "ringing";
      return "idle";
    }
    const note = (body.match(/<note[^>]*>([^<]*)<\/note>/)?.[1] ?? "").trim();
    // Statut choisi par la personne (presence state d'Asterisk : CustomPresence dans le hint)
    const pres = body.match(/<digium_presence[^>]*type="([a-z_]+)"/)?.[1] ?? "";
    const basic = (body.match(/<basic>\s*([a-z]+)\s*<\/basic>/)?.[1] ?? "").trim();
    if (note.includes("ringing")) return "ringing";
    if (pres === "dnd") return "dnd";
    if (note.includes("on the phone") || note.includes("on hold") || /<[a-z]*:?on-the-phone\b/.test(body))
      return "busy";
    if (basic === "closed" || note.includes("unavailable")) return "offline";
    if (pres === "away" || pres === "xa" || /<[a-z]*:?away\b/.test(body)) return "away";
    return "idle";
  }

  /**
   * Liste des extensions à surveiller, par ordre de priorité (places de garde, touches, annuaire).
   * Pas de limite : tout l'annuaire est suivi ; les abonnements partent par paquets (pumpBlf).
   */
  setBlfTargets(exts: string[]) {
    this.blfWanted = new Set(exts.filter((e) => /^\d{2,6}$/.test(e)));
    if (this.regState === "registered") this.syncBlf();
  }

  private startSubscriptions() {
    if (!this.ua || !this.settings) return;
    // MWI
    if (!this.mwiSub) {
      const me = UserAgent.makeURI(`sip:${this.settings.username}@${this.settings.domain}`);
      if (me) {
        const sub = new Subscriber(this.ua, me, "message-summary", { expires: 3600 });
        sub.delegate = {
          onNotify: (n: SipNotification) => {
            const mwi = this.parseMwi(n.request.body ?? "");
            void n.accept();
            this.setMwi(mwi);
          },
        };
        sub.subscribe().catch(() => {});
        this.mwiSub = sub;
      }
    }
    this.syncBlf();
  }

  /**
   * Voyants d'occupation : deux abonnements par extension, comme un téléphone de bureau.
   *  - « dialog » (dialog-info) : exactement ce qu'utilisent les touches BLF Yealink / Grandstream
   *    → libre, ça sonne, en ligne ;
   *  - « presence » (PIDF) : en plus, déconnecté (aucun appareil), absent, ne pas déranger.
   * Si le PBX refuse l'un des deux, l'autre suffit.
   */
  private syncBlf() {
    if (!this.ua || !this.settings) return;
    for (const [ext, subs] of this.blfSubs) {
      if (!this.blfWanted.has(ext)) {
        subs.forEach((x) => void x.unsubscribe().catch(() => {}));
        this.blfSubs.delete(ext);
        this.blfParts.delete(ext);
        this.blf.delete(ext);
        this.blfStatus.delete(`${ext} dialog`);
        this.blfStatus.delete(`${ext} presence`);
      }
    }
    const queued = new Set(this.blfQueue);
    for (const ext of this.blfWanted) if (!this.blfSubs.has(ext) && !queued.has(ext)) this.blfQueue.push(ext);
    this.pumpBlf();
  }

  /**
   * Envoie les abonnements par paquets de 10 extensions (20 SUBSCRIBE) toutes les 250 ms, dans
   * l'ordre de priorité : un grand annuaire ne crée pas de rafale vers le PBX.
   */
  private pumpBlf() {
    if (this.blfTimer !== undefined) return;
    const step = () => {
      this.blfTimer = undefined;
      if (!this.ua || !this.settings) return;
      for (const ext of this.blfQueue.splice(0, 10)) {
        if (!this.blfWanted.has(ext) || this.blfSubs.has(ext)) continue;
        const target = UserAgent.makeURI(`sip:${ext}@${this.settings.domain}`);
        if (!target) continue;
        const subs = (["dialog", "presence"] as const).map((event) => this.blfSubscribe(ext, target, event));
        this.blfSubs.set(ext, subs);
      }
      if (this.blfQueue.length) this.blfTimer = window.setTimeout(step, 250);
    };
    step();
  }

  private blfSubscribe(ext: string, target: URI, event: "dialog" | "presence"): Subscriber {
    const key = `${ext} ${event}`;
    const sub = new Subscriber(this.ua!, target, event, {
      expires: 600,
      extraHeaders: [`Accept: ${event === "dialog" ? "application/dialog-info+xml" : "application/pidf+xml"}`],
    });
    this.blfStatus.set(key, "en attente du PBX");
    sub.delegate = {
      onNotify: (n: SipNotification) => {
        const st = this.parseBlf(n.request.body ?? "");
        void n.accept();
        this.blfStatus.set(key, `OK (${st})`);
        const parts = { ...this.blfParts.get(ext), [event]: st };
        this.blfParts.set(ext, parts);
        this.publishBlf(ext);
      },
    };
    sub.stateChange.addListener((st) => {
      if (st !== SubscriptionState.Terminated) return;
      const subs = this.blfSubs.get(ext);
      if (!subs?.includes(sub)) return; // désabonnement volontaire
      const hadNotify = this.blfStatus.get(key)?.startsWith("OK");
      this.blfStatus.set(key, hadNotify ? "terminé par le PBX" : "refusé par le PBX (hint manquant ?)");
      const parts = { ...this.blfParts.get(ext) };
      delete parts[event];
      this.blfParts.set(ext, parts);
      this.publishBlf(ext);
      // Nouvel essai de cet abonnement dans une minute
      window.setTimeout(() => {
        const cur = this.blfSubs.get(ext);
        if (!cur || this.regState !== "registered" || !this.ua) return;
        const i = cur.indexOf(sub);
        if (i >= 0) cur[i] = this.blfSubscribe(ext, target, event);
      }, 60_000);
    });
    sub.subscribe().catch(() => this.blfStatus.set(key, "échec de l'envoi"));
    return sub;
  }

  /** Combine « dialog » et « presence » en un seul voyant. */
  private publishBlf(ext: string) {
    const { dialog, presence } = this.blfParts.get(ext) ?? {};
    let st: BlfState = "unknown";
    if (dialog === "ringing" || presence === "ringing") st = "ringing";
    else if (presence === "dnd") st = "dnd";
    else if (dialog === "busy" || presence === "busy") st = "busy";
    else if (presence === "offline") st = "offline";
    else if (presence === "away") st = "away";
    else if (dialog === "idle" || presence === "idle") st = "idle";
    if (this.blf.get(ext) === st) return;
    this.blf.set(ext, st);
    this.onBlf(ext, st);
  }

  private stopSubscriptions() {
    void this.mwiSub?.dispose().catch(() => {});
    this.mwiSub = undefined;
    window.clearTimeout(this.blfTimer);
    this.blfTimer = undefined;
    this.blfQueue = [];
    const all = [...this.blfSubs.values()].flat();
    this.blfSubs.clear(); // vidé d'abord : les fins d'abonnement ne relancent rien
    all.forEach((x) => void x.dispose().catch(() => {}));
    this.blfParts.clear();
    this.blfStatus.clear();
    this.blf.clear();
  }
}
