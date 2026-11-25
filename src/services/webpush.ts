// Notifications push web (PWA, navigateur) pour les appels entrants.
// Le navigateur reçoit un push de la passerelle même quand l'onglet est fermé (Chrome, Edge,
// Firefox sur ordinateur et Android ; iPhone seulement si l'app est ajoutée à l'écran d'accueil).
// Limites : c'est une notification (un son court), pas une sonnerie continue ni un écran
// d'appel ; le service worker exige un vrai certificat HTTPS (pas d'auto-signé).

import type { Settings } from "../data/settings";

export type WebPushStatus = "unsupported" | "no-gateway" | "denied" | "enabled" | "error";

export function webPushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

const b64urlToBytes = (s: string) => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

/**
 * Active les notifications d'appel sur ce navigateur. À appeler depuis un clic
 * (iPhone exige un geste de l'utilisateur pour demander l'autorisation).
 */
export async function enableWebPush(s: Settings): Promise<WebPushStatus> {
  if (!webPushSupported()) return "unsupported";
  if (!s.pushUrl || !s.pushToken) return "no-gateway";
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return "denied";
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const key = (await (await fetch(`${s.pushUrl}/v1/webpush/key`)).text()).trim();
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(key) });
    }
    const res = await fetch(`${s.pushUrl}/v1/devices`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ext: s.username,
        domain: s.domain,
        auth: s.pushToken,
        platform: "web",
        token: sub.endpoint,
        sub: sub.toJSON(),
      }),
    });
    return res.ok ? "enabled" : "error";
  } catch {
    return "error";
  }
}

export async function webPushEnabled(): Promise<boolean> {
  if (!webPushSupported() || Notification.permission !== "granted") return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!(await reg?.pushManager.getSubscription());
  } catch {
    return false;
  }
}

/** Ferme les notifications d'appel affichées par le service worker (l'app a pris le relais). */
export function closeWebPushNotifications() {
  if (!("serviceWorker" in navigator)) return;
  // Rejeté hors HTTPS (app de bureau en app://) : rien à fermer dans ce cas
  void navigator.serviceWorker
    .getRegistration()
    .then(async (reg) => {
      for (const n of (await reg?.getNotifications()) ?? []) if (n.tag?.startsWith("call-")) n.close();
    })
    .catch(() => {});
}

export interface WebCallPush {
  id: string;
  gw: string;
  from?: string;
  name?: string;
  answer?: boolean;
}

/**
 * Appel annoncé par un push web : le service worker prévient l'app (message), ou l'app est
 * ouverte par la notification (?call=…&gw=…&answer=1).
 */
export function listenWebCallPush(onPush: (p: WebCallPush) => void) {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (e: MessageEvent) => {
      const d = e.data as { type?: string } & WebCallPush;
      if (d?.type === "incoming_call" || d?.type === "answer") onPush({ ...d, answer: d.type === "answer" });
    });
  }
  const u = new URL(location.href);
  const id = u.searchParams.get("call");
  const gw = u.searchParams.get("gw");
  if (id && gw) {
    history.replaceState(null, "", location.pathname);
    onPush({ id, gw, answer: u.searchParams.get("answer") === "1" });
  }
}
