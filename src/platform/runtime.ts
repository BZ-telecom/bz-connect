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
  sip?: SipBridge;
}

export const capacitor = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
export const isNative = !!capacitor?.isNativePlatform?.();
/** "ios", "android" ou "web" */
export const platform = capacitor?.getPlatform?.() ?? "web";
export const desktop = (window as unknown as { bzDesktop?: DesktopBridge }).bzDesktop;
