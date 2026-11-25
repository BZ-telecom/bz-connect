import { ensureRegistered } from "../app/connection";
import { settings } from "../app/state";
import { desktop, isNative } from "../platform/runtime";
import { enableWebPush, webPushEnabled, webPushSupported, type WebCallPush } from "../services/webpush";
import { $, toast } from "./dom";

let webPending: (WebCallPush & { at: number }) | undefined;

/** Vrai si l'utilisateur vient de toucher « Répondre » sur la notification (moins de 45 s). */
export function takePendingAnswer() {
  const answer = !!webPending?.answer && Date.now() - webPending.at < 45_000;
  webPending = undefined;
  return answer;
}

export async function onWebCallPush(p: WebCallPush) {
  webPending = { ...p, at: Date.now() };
  window.setTimeout(() => {
    if (webPending?.id === p.id) webPending = undefined;
  }, 45_000);
  if (p.answer) desktop?.showWindow();
  // Se connecter puis prévenir la passerelle : le PBX fait alors sonner cet appareil
  if (await ensureRegistered()) {
    try {
      await fetch(`${p.gw}/v1/calls/${p.id}/ready`, { method: "POST" });
    } catch {
      /* le PBX tentera quand même l'appel */
    }
  }
}

export async function renderWebPushButton() {
  const btn = $<HTMLButtonElement>("#webpush-btn");
  const show = !isNative && webPushSupported() && !!settings.pushUrl && !!settings.pushToken;
  btn.hidden = !show || (await webPushEnabled());
}

export function initWebPush() {
  $("#webpush-btn").addEventListener("click", async () => {
    const r = await enableWebPush(settings);
    const msg: Record<string, string> = {
      enabled: "Notifications d'appel activées sur ce navigateur",
      denied: "Notifications refusées : autorise-les dans les réglages du navigateur",
      unsupported:
        "Ce navigateur ne gère pas les notifications push (iPhone : ajoute d'abord l'app à l'écran d'accueil)",
      "no-gateway": "Aucune passerelle push configurée pour ce compte",
      error: "Impossible d'activer les notifications (certificat HTTPS valide requis)",
    };
    toast(msg[r], 6000);
    void renderWebPushButton();
  });
}
