import { logActivity } from "../services/activity";
import { isComplete } from "../data/settings";
import type { RegState } from "../sip/phone";
import { $, el, sheet, toast } from "../ui/dom";
import { renderIdentity } from "../ui/identity";
import { showView } from "../ui/navigation";
import { pendingLineSync, renderRegText, syncLineToPbx } from "../ui/settings/line";
import { myName, phone, settings } from "./state";

export let lastRegDetail = "";

export const REG_LABEL: Record<RegState, string> = {
  offline: "Hors ligne",
  connecting: "Connexion…",
  registered: "Connecté",
  error: "Erreur",
};

// redémarré, Wi-Fi → 4G…), l'app réessaie seule : 5 s, 10 s, 20 s, 40 s puis toutes les minutes.
// Un refus du mot de passe (401/403) est réessayé lentement (toutes les 5 min).
let autoRetry = 0;

let autoRetryTimer: number | undefined;

let autoRetryAt = 0;

function scheduleAutoReconnect() {
  window.clearTimeout(autoRetryTimer);
  const st = phone.regState;
  if (st === "registered") {
    autoRetry = 0;
    return;
  }
  if (st === "connecting" || !isComplete(settings)) return;
  if (st === "offline" && !lastRegDetail) return; // hors ligne volontaire / pas encore connecté
  const authRefused = /^Refus (401|403|404)/.test(lastRegDetail);
  const delay = authRefused ? 300_000 : Math.min(60_000, 5_000 * 2 ** autoRetry);
  autoRetry++;
  autoRetryAt = Date.now() + delay;
  autoRetryTimer = window.setTimeout(retryNow, delay);
}

function retryNow() {
  window.clearTimeout(autoRetryTimer);
  if (!isComplete(settings) || phone.allCalls.length) return;
  if (phone.regState === "error" || (phone.regState === "offline" && lastRegDetail)) void connect();
}

/** Page HTTPS du serveur Asterisk, pour accepter un certificat auto-signé (ex. PBX sur une IP locale). */
function certPageUrl(): string | undefined {
  try {
    const u = new URL(settings.wssUrl);
    return u.protocol === "wss:" ? `https://${u.host}/httpstatus` : undefined;
  } catch {
    return undefined;
  }
}

/** Connexion SIP si besoin, puis attente de l'enregistrement (réveil par push). */
export async function ensureRegistered(): Promise<boolean> {
  if (!isComplete(settings)) return false;
  if (phone.regState === "registered") return true;
  if (phone.regState !== "connecting") void connect();
  return phone.waitRegistered(10000);
}

export async function connect() {
  try {
    // Le nom du profil est celui envoyé aux correspondants (en-tête From SIP)
    await phone.connect({ ...settings, displayName: myName() });
  } catch {
    /* l'erreur est déjà affichée via onRegState */
  }
}

export function initConnection() {
  phone.onRegState = (state, detail) => {
    logActivity(state === "error" ? "error" : "info", "sip", `Connexion au PBX : ${state}${detail ? ` — ${detail}` : ""}`);
    const pill = $("#reg-pill");
    pill.dataset.state = state;
    renderRegText();
    if (state === "registered" && pendingLineSync) syncLineToPbx();
    const tbExt = document.getElementById("tb-ext");
    if (tbExt) tbExt.textContent = settings.username ? `${settings.username} · ` : "";
    lastRegDetail = detail ?? "";
    if (state === "error" && detail && autoRetry === 0) toast(detail, 6000);
    renderIdentity();
    scheduleAutoReconnect();
  };

  // Retour du réseau, retour dans l'app : on réessaie tout de suite
  window.addEventListener("offline", () => logActivity("warn", "réseau", "Connexion internet perdue"));
  window.addEventListener("online", () => {
    logActivity("info", "réseau", "Connexion internet rétablie");
    autoRetry = 0;
    retryNow();
    phone.networkChanged(); // appel en cours : on garde l'appel sur le nouveau réseau
  });

  // Passage Wi-Fi ↔ cellulaire (Android, Chrome) : même chose
  (navigator as Navigator & { connection?: EventTarget }).connection?.addEventListener?.("change", () =>
    phone.networkChanged(),
  );

  phone.onNetwork = (st) => {
    logActivity(st === "failed" ? "error" : "info", "réseau", `Appel et changement de réseau : ${st}`);
    if (st === "recovering") toast("Changement de réseau — l'appel est maintenu, reconnexion de la voix…", 4000);
    else if (st === "recovered") toast("Appel rétabli", 2500);
    else toast("Impossible de rétablir la voix : le PBX a refusé la renégociation", 5000);
  };

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && phone.regState === "error") retryNow();
  });

  window.setInterval(() => {
    // Indication du prochain essai dans l'infobulle de la pastille
    const pill = $("#reg-pill");
    pill.title =
      phone.regState === "error" && autoRetryAt > Date.now()
        ? `Nouvelle tentative dans ${Math.ceil((autoRetryAt - Date.now()) / 1000)} s — touche pour réessayer maintenant`
        : "";
  }, 1000);

  $("#reg-pill").addEventListener("click", async () => {
    if (phone.regState === "error" || phone.regState === "offline") {
      if (!isComplete(settings)) return showView("settings");
      const certUrl = certPageUrl();
      // Échec de connexion WebSocket (pas un refus 401/403) : souvent le certificat auto-signé
      if (phone.regState === "error" && certUrl && !/^Refus/.test(lastRegDetail)) {
        const body = el("div");
        body.append(
          el("p", "muted small", lastRegDetail),
          el(
            "p",
            undefined,
            "Si le PBX utilise un certificat auto-signé (adresse IP locale, par exemple), le navigateur " +
              "doit d'abord l'accepter : ouvre la page du serveur, choisis « Avancé → Continuer », " +
              "puis reviens ici et touche la pastille pour réessayer.",
          ),
          el("p", "muted small", certUrl),
        );
        const open = await sheet({
          title: "Connexion au PBX impossible",
          body,
          ok: "Ouvrir la page du serveur",
          cancel: "Réessayer",
        });
        if (open) window.open(certUrl, "_blank", "noopener");
        else void connect();
        return;
      }
      if (lastRegDetail) toast(lastRegDetail, 6000);
      void connect();
    } else {
      toast(`${REG_LABEL[phone.regState]} : ${settings.username}@${settings.domain}`);
    }
  });
}
