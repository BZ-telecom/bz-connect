// Réveil par notification push (« wake on call ») — côté JavaScript.
//
// Déroulé d'un appel entrant quand l'app dort :
//   1. FreePBX demande à la passerelle d'envoyer un push (APNs VoIP / FCM) aux mobiles de l'extension.
//   2. Le code natif affiche aussitôt l'écran d'appel du système (CallKit sur iOS, notification
//      plein écran sur Android) puis transmet l'événement « incomingPush » au JS.
//   3. Le JS se connecte en SIP, prévient la passerelle (« ready ») : FreePBX fait sonner l'app.
//   4. L'INVITE arrive : il est rattaché à l'écran natif. Si l'utilisateur a déjà décroché,
//      on répond automatiquement ; s'il a refusé, on rejette.
// Le plugin natif « BzCall » se trouve dans native/ios et native/android.

import type { PluginListenerHandle } from "@capacitor/core";
import { BzCallNative } from "./bzcall";
import type { Settings } from "../data/settings";
import type { Phone } from "../sip/phone";

export interface IncomingPush {
  id: string; // identifiant d'appel secret, généré par la passerelle
  from: string;
  name: string;
  gw: string; // URL publique de la passerelle
  at?: number; // horodatage de réception (Android)
}

type EndReason = "remote" | "unanswered" | "failed" | "elsewhere";

interface BzCallPlugin {
  /** Les écouteurs sont branchés : le natif peut livrer les événements mis en file. */
  ready(): Promise<void>;
  getTokens(): Promise<{ platform: "ios" | "android"; token: string }>;
  askNotificationPermission(): Promise<void>;
  /** Ferme l'écran d'appel natif. */
  endCall(o: { id: string; reason?: EndReason }): Promise<void>;
  /** Réponse depuis l'interface de l'app (iOS : informe CallKit ; Android : retire la notification). */
  reportAnswered(o: { id: string }): Promise<void>;
  /** L'écran d'appel de l'app est visible : la notification Android devient inutile. */
  callUiShown(o: { id: string }): Promise<void>;
  /** Notification d'appel pour un INVITE reçu pendant que l'app tourne en arrière-plan. */
  showIncoming(o: { id: string; from: string; name: string }): Promise<void>;
  /** Haut-parleur (Android : AudioManager ; iPhone : AVAudioSession) */
  setSpeaker(o: { on: boolean }): Promise<void>;
  /** iPhone : aligne le bouton muet de l'écran d'appel CallKit */
  setMuted(o: { id: string; muted: boolean }): Promise<void>;
  /** Plantage natif du lancement précédent (Android), effacé après lecture */
  getLastCrash(): Promise<{ crash?: string; at?: number }>;
  /** Android : service au premier plan pendant la communication (micro écran éteint). */
  setCallActive(o: { active: boolean }): Promise<void>;
  addListener(event: "incomingPush", cb: (d: IncomingPush) => void): Promise<PluginListenerHandle>;
  addListener(
    event: "callAnswered" | "callEnded" | "callCancelled",
    cb: (d: { id: string }) => void,
  ): Promise<PluginListenerHandle>;
  addListener(event: "callMuted", cb: (d: { id: string; muted: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(event: "callHeld", cb: (d: { id: string; held: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(event: "callDtmf", cb: (d: { id: string; digits: string }) => void): Promise<PluginListenerHandle>;
  addListener(
    event: "tokenChanged",
    cb: (d: { platform: "ios" | "android"; token: string }) => void,
  ): Promise<PluginListenerHandle>;
}

// Enregistré une seule fois pour toute l'app (voir ./bzcall.ts)
const BzCall = BzCallNative as unknown as BzCallPlugin;

/** Haut-parleur sur iPhone / Android (sans effet dans un navigateur) */
export async function setNativeSpeaker(on: boolean) {
  try {
    await BzCall.setSpeaker({ on });
  } catch {
    /* plugin absent (navigateur) */
  }
}

/** Plantage natif survenu au lancement précédent (Android) */
export async function nativeLastCrash(): Promise<{ crash?: string; at?: number }> {
  try {
    return await BzCall.getLastCrash();
  } catch {
    return {};
  }
}

export interface WakeHost {
  phone: Phone;
  platform: string; // "ios" | "android"
  getSettings(): Settings;
  /** Se connecte si besoin et résout quand l'enregistrement SIP est fait (ou false). */
  ensureRegistered(): Promise<boolean>;
}

interface Pending {
  push: IncomingPush;
  callId?: string; // appel SIP rattaché
  answered: boolean; // décroché sur l'écran natif
  declined: boolean; // refusé sur l'écran natif
  linked: boolean; // l'INVITE SIP est arrivé
  poll?: number;
  timeout?: number;
}

export interface Claim {
  native: boolean; // appel piloté par l'écran natif
  silent: boolean; // ne pas faire sonner l'app (le système sonne déjà, ou c'est déjà décroché)
}

const PUSH_MAX_AGE_MS = 60_000;
const INVITE_TIMEOUT_MS = 45_000;

export class WakeManager {
  private pending?: Pending;
  private registeredKey = "";

  constructor(private host: WakeHost) {}

  async start() {
    await BzCall.addListener("incomingPush", (p) => void this.onIncomingPush(p));
    await BzCall.addListener("callAnswered", ({ id }) => this.onNativeAnswer(id));
    await BzCall.addListener("callEnded", ({ id }) => this.onNativeEnd(id));
    await BzCall.addListener("callCancelled", ({ id }) => this.onCancelled(id));
    await BzCall.addListener("callMuted", ({ id, muted }) => {
      if (this.isCurrent(id)) this.host.phone.setMute(muted, this.pending?.callId);
    });
    await BzCall.addListener("callHeld", ({ id, held }) => {
      if (this.isCurrent(id)) void this.host.phone.setHold(held, this.pending?.callId).catch(() => {});
    });
    await BzCall.addListener("callDtmf", ({ id, digits }) => {
      if (this.isCurrent(id)) for (const d of digits) this.host.phone.sendDtmf(d, this.pending?.callId);
    });
    await BzCall.addListener("tokenChanged", () => void this.registerDevice(true));
    await BzCall.ready(); // livre les événements reçus pendant que le JS dormait
    await BzCall.askNotificationPermission().catch(() => {});
    await this.registerDevice();
  }

  // ------------------------------------------------------------ enregistrement de l'appareil

  /** Déclare ce téléphone à la passerelle pour le compte courant. */
  async registerDevice(force = false) {
    const s = this.host.getSettings();
    if (!s.pushUrl || !s.pushToken || !s.username) return;
    let tok: { platform: string; token: string };
    try {
      tok = await BzCall.getTokens();
    } catch {
      return;
    }
    if (!tok.token) return; // jeton pas encore reçu : « tokenChanged » relancera
    const key = `${s.username}@${s.domain}|${tok.token}`;
    if (!force && key === this.registeredKey) return;
    try {
      const res = await fetch(`${s.pushUrl}/v1/devices`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ext: s.username,
          domain: s.domain,
          auth: s.pushToken,
          platform: tok.platform,
          token: tok.token,
        }),
      });
      if (res.ok) this.registeredKey = key;
      else console.warn("[wake] enregistrement refusé", res.status);
    } catch (e) {
      console.warn("[wake] passerelle injoignable", e);
    }
  }

  /** Retire ce téléphone de la passerelle (compte supprimé de l'appareil). */
  async unregisterDevice(s: Settings) {
    if (!s.pushUrl || !s.pushToken) return;
    try {
      const { token } = await BzCall.getTokens();
      if (!token) return;
      await fetch(`${s.pushUrl}/v1/devices`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ext: s.username, domain: s.domain, auth: s.pushToken, token }),
      });
    } catch {
      /* ignore */
    }
    this.registeredKey = "";
  }

  // ------------------------------------------------------------ appel entrant par push

  hasPending() {
    return !!this.pending;
  }

  /** Ce téléphone est inscrit à la passerelle : il peut être réveillé par un push. */
  isPushReady() {
    return !!this.registeredKey;
  }

  /**
   * INVITE reçu alors que l'app tourne en arrière-plan (pas de push) : on affiche la
   * notification d'appel du système, avec Répondre / Refuser.
   */
  localIncoming(call: { id: string; remote: string; remoteName?: string }) {
    this.clearPending();
    const id = `local-${Date.now().toString(36)}`;
    this.pending = {
      callId: call.id,
      push: { id, from: call.remote, name: call.remoteName || call.remote, gw: "" },
      answered: false,
      declined: false,
      linked: true,
    };
    void BzCall.showIncoming({ id, from: call.remote, name: call.remoteName || call.remote });
  }

  /**
   * L'app revient à l'écran pendant que ça sonne : on retire la notification, l'app sonne
   * elle-même. Retourne true si l'app doit reprendre la sonnerie.
   */
  appBecameVisible(): boolean {
    const p = this.pending;
    if (!p || !p.linked || p.answered || this.host.platform !== "android") return false;
    void BzCall.callUiShown({ id: p.push.id });
    return true;
  }

  private isCurrent(id: string) {
    return this.pending?.push.id === id;
  }

  private async onIncomingPush(push: IncomingPush) {
    if (push.at && Date.now() - push.at > PUSH_MAX_AGE_MS) return; // événement périmé
    if (this.pending?.push.id === push.id) return;
    this.clearPending();
    const p: Pending = { push, answered: false, declined: false, linked: false };
    this.pending = p;
    p.timeout = window.setTimeout(() => {
      if (this.pending === p && !p.linked) this.finish("unanswered");
    }, INVITE_TIMEOUT_MS);

    const ok = await this.host.ensureRegistered();
    if (this.pending !== p) return;
    if (!ok) {
      this.finish("failed");
      return;
    }
    if (p.declined) return;
    // Prévient FreePBX que l'app est prête à recevoir l'INVITE
    await this.gw(p, "ready", "POST");
    // Si l'appelant raccroche avant l'INVITE, l'écran natif doit s'arrêter de sonner
    p.poll = window.setInterval(async () => {
      if (this.pending !== p || p.linked) return;
      const st = await this.gw(p, "status", "GET");
      if (st === "cancelled" || st === "gone") this.finish("remote");
    }, 2000);
  }

  private async gw(p: Pending, action: "ready" | "decline" | "status", method: "GET" | "POST") {
    try {
      const res = await fetch(`${p.push.gw}/v1/calls/${p.push.id}/${action}`, { method });
      const j = (await res.json()) as { state?: string };
      return j.state ?? "";
    } catch {
      return "";
    }
  }

  /**
   * Appelé quand un INVITE arrive. Si un push est en attente, l'appel lui est rattaché.
   * Retourne comment l'interface de l'app doit se comporter.
   */
  claimIncoming(appVisible: boolean, callId: string): Claim {
    const p = this.pending;
    if (!p || p.linked) return { native: false, silent: false };
    p.linked = true;
    p.callId = callId;
    window.clearInterval(p.poll);
    window.clearTimeout(p.timeout);
    if (p.declined) {
      void this.host.phone.decline(callId);
      return { native: true, silent: true };
    }
    if (p.answered) {
      void this.answerSip();
      return { native: true, silent: true };
    }
    // Android, app à l'écran : on retire la notification et l'app sonne elle-même.
    // iOS : CallKit sonne déjà, l'app reste silencieuse.
    if (this.host.platform === "android" && appVisible) {
      void BzCall.callUiShown({ id: p.push.id });
      return { native: true, silent: false };
    }
    return { native: true, silent: true };
  }

  private onNativeAnswer(id: string) {
    const p = this.pending;
    if (!p || p.push.id !== id || p.answered) return;
    p.answered = true;
    const c = this.host.phone.allCalls.find((x) => x.id === p.callId);
    if (p.linked && c?.direction === "in" && c.state === "ringing") void this.answerSip();
  }

  private async answerSip() {
    try {
      await this.host.phone.answer(this.pending?.callId);
      void BzCall.setCallActive({ active: true });
    } catch {
      this.finish("failed");
    }
  }

  private onNativeEnd(id: string) {
    const p = this.pending;
    if (!p || p.push.id !== id) return;
    const c = this.host.phone.allCalls.find((x) => x.id === p.callId);
    if (!p.linked) {
      p.declined = true; // le natif a déjà prévenu la passerelle (« decline »)
      this.clearPending();
      return;
    }
    if (c?.direction === "in" && c.state === "ringing") void this.host.phone.decline(p.callId);
    else void this.host.phone.hangup(p.callId);
  }

  private onCancelled(id: string) {
    if (this.isCurrent(id) && !this.pending!.linked) this.clearPending();
  }

  /** Réponse avec le bouton de l'app (et non l'écran natif). */
  answeredInApp() {
    const p = this.pending;
    if (!p) return;
    p.answered = true;
    void BzCall.reportAnswered({ id: p.push.id });
    void BzCall.setCallActive({ active: true });
  }

  /** Fin de l'appel SIP rattaché : on ferme l'écran natif. */
  sipCallEnded(callId: string, answered: boolean) {
    const p = this.pending;
    if (!p || (p.callId && p.callId !== callId)) return;
    this.finish(answered ? "remote" : "unanswered");
  }

  /** Muet changé dans l'app : aligne l'écran d'appel natif (iPhone / CallKit). */
  muteChanged(muted: boolean, callId: string) {
    const p = this.pending;
    if (p && p.callId === callId) void BzCall.setMuted({ id: p.push.id, muted }).catch(() => {});
  }

  private finish(reason: EndReason) {
    const p = this.pending;
    if (!p) return;
    void BzCall.endCall({ id: p.push.id, reason });
    void BzCall.setCallActive({ active: false });
    this.clearPending();
  }

  private clearPending() {
    if (!this.pending) return;
    window.clearInterval(this.pending.poll);
    window.clearTimeout(this.pending.timeout);
    this.pending = undefined;
  }
}
