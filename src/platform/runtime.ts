import type { UpdateCheck } from "../services/updates";

type CapacitorGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string };

/** SIP classique (UDP) et voix RTP, fournis par electron/sip-udp.cjs. */
export interface SipBridge {
  open(host: string, port: number): Promise<{ localAddress: string; localPort: number; serverAddress: string }>;
  send(text: string): void;
  close(): void;
  onMessage(cb: (text: string) => void): void;
  onError(cb: (message: string) => void): void;
  rtpOpen(callId: string): Promise<{ port: number }>;
  rtpRemote(
    callId: string,
    address: string,
    port: number,
    payloadType: number,
    dtmfType: number,
    sending: boolean,
  ): void;
  rtpSend(callId: string, pcm: Int16Array): void;
  rtpDtmf(callId: string, digit: string): Promise<boolean>;
  rtpClose(callId: string): void;
  onRtp(cb: (callId: string, pcm: Int16Array) => void): void;
}

/** Ce qu'affiche la mini-fenêtre d'appel flottante (electron/mini-call.html) */
export interface MiniCallState {
  name: string;
  number: string;
  /** Début de la communication (ms) ; absent tant que l'appel n'est pas pris */
  since?: number;
  muted: boolean;
  held: boolean;
  /** Le bouton Attente est disponible (pas en conférence) */
  canHold: boolean;
  /** Appel entrant qui sonne : carte « Appel entrant » (Répondre / Refuser) si l'app est réduite */
  ringing?: boolean;
  /** Initiales affichées dans le rond de la carte d'appel entrant */
  initials?: string;
}

/** Fonctions exposées par electron/preload.cjs (app de bureau uniquement). */
export interface DesktopBridge {
  platform: string;
  showWindow(): void;
  setBadge(n: number): void;
  setTheme?(theme: "dark" | "light"): void;
  onDial?(cb: (url: string) => void): void;
  /** "default" : déjà l'app par défaut ; "picker" : choix de Windows affiché ; "settings" : Paramètres ouverts */
  setDefaultCallApp?(): Promise<"default" | "picker" | "settings" | "failed">;
  isDefaultCallApp?(): Promise<boolean>;
  getStartup?(): Promise<boolean>;
  setStartup?(on: boolean): Promise<boolean>;
  /** Enregistre le diagnostic dans Téléchargements ; retourne le nom du fichier. */
  supportReport?(header: string): Promise<string>;
  checkUpdate?(): Promise<UpdateCheck>;
  /** Compte géré : requête HTTPS au serveur de provisioning faite par Electron (pas de CORS) */
  managedFetch?(
    url: string,
    init: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: string; redirect?: RequestRedirect },
  ): Promise<{ status: number; body: string; url?: string; contentType?: string; etag?: string }>;
  /** Appel manqué : notification du système avec les boutons Rappeler et Plus tard */
  notifyMissed?(n: { number: string; name: string; title: string; body: string; callback: string; later: string }): void;
  /** Bouton (ou clic) d'une notification d'appel manqué */
  onMissedAction?(cb: (action: "callback" | "later" | "open", number: string, name: string) => void): void;
  /** Mini-fenêtre d'appel (app réduite) : état de l'appel en cours, ou null s'il n'y en a pas */
  setCallState?(state: MiniCallState | null): void;
  /** Bouton de la mini-fenêtre ("mute", "hold", "hangup" ; « afficher » est géré par Electron)
   *  ou de la carte d'appel entrant ("answer", "decline") */
  /** Hauteurs des 5 barres de l'égaliseur (0 à 1) pour la mini-fenêtre ; null = pas de son */
  miniLevels?(levels: number[] | null): void;
  onMiniAction?(cb: (action: "mute" | "hold" | "hangup" | "answer" | "decline") => void): void;
  sip?: SipBridge;
}

export const capacitor = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
export const isNative = !!capacitor?.isNativePlatform?.();
/** "ios", "android" ou "web" */
export const platform = capacitor?.getPlatform?.() ?? "web";
export const desktop = (window as unknown as { bzDesktop?: DesktopBridge }).bzDesktop;
