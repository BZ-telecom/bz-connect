// Notification d'appel manqué, avec deux boutons : « Rappeler » et « Plus tard ».
//
//   - App de bureau (Windows, Mac, Linux) : notification du système, affichée par Electron
//     (Windows : boutons du toast ; Mac : boutons de la notification ; Linux : clic = ouvrir).
//   - Web / PWA : notification du service worker, avec les mêmes boutons.
//   - Sinon (app mobile sans notifications locales, permission refusée) : fenêtre dans l'app.
//
// « Rappeler » appelle tout de suite le numéro. « Plus tard » remet la notification dans 30 minutes
// (le rappel survit à un redémarrage de l'app).

import { ensureRegistered } from "../../app/connection";
import { settings } from "../../app/state";
import { contactName } from "../../data/contacts";
import { isComplete } from "../../data/settings";
import { t } from "../../i18n";
import { logActivity } from "../../services/activity";
import { desktop } from "../../platform/runtime";
import type { CallInfo } from "../../sip/phone";
import { startCall } from "../dialer";
import { sheet, toast } from "../dom";
import { showView } from "../navigation";

export type MissedAction = "callback" | "later" | "open";

const LATER_MS = 30 * 60_000;
const KEY = "pbxphone.missedLater";

interface Later {
  number: string;
  name: string;
  at: number;
}

const timers = new Map<string, number>();

function loadLater(): Later[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Later[];
    return Array.isArray(v) ? v.filter((l) => l && typeof l.number === "string" && typeof l.at === "number") : [];
  } catch {
    return [];
  }
}
function saveLater(list: Later[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* rappel pour cette session seulement */
  }
}

/** Appel entrant manqué : notification avec Rappeler / Plus tard */
export function notifyMissed(c: CallInfo) {
  const name = c.remoteName && c.remoteName !== c.remote ? c.remoteName : contactName(c.remote) || "";
  void show(c.remote, name, false);
}

async function show(number: string, name: string, reminder: boolean) {
  const title = t(reminder ? "Rappel : appel manqué" : "Appel manqué");
  const body = name ? `${name} (${number})` : number;
  logActivity("info", "appel", `Notification ${reminder ? "de rappel " : ""}d'appel manqué : ${body}`);
  const labels = { callback: t("Rappeler"), later: t("Plus tard") };

  // App de bureau : notification du système (Electron)
  if (desktop?.notifyMissed) {
    desktop.notifyMissed({ number, name, title, body, ...labels });
    return;
  }

  // Web / PWA : notification du service worker, avec boutons
  if ("serviceWorker" in navigator && "Notification" in window && Notification.permission === "granted") {
    const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
    if (reg) {
      await reg
        .showNotification(title, {
          body,
          tag: `missed-${number}`,
          icon: "./icons/icon-192.png",
          badge: "./icons/icon-192.png",
          requireInteraction: true,
          data: { type: "missed", number, name },
          // « actions » : Chrome, Edge, Android ; ignoré ailleurs (clic = ouvrir l'app)
          actions: [
            { action: "callback", title: labels.callback },
            { action: "later", title: labels.later },
          ],
        } as NotificationOptions)
        .catch(() => undefined);
      return;
    }
  }

  // Sinon : fenêtre dans l'app
  const ok = await sheet({ title, body, ok: labels.callback, cancel: labels.later });
  handleMissedAction(ok ? "callback" : "later", number, name);
}

/** Bouton de la notification (ou clic dessus) */
export function handleMissedAction(action: MissedAction, number: string, name = "") {
  if (!/^[+\d*#]{1,32}$/.test(number)) return;
  logActivity("action", "appel", `Appel manqué ${number} : ${action === "callback" ? "Rappeler" : action === "later" ? "Plus tard" : "ouvert"}`);
  if (action === "later") return remindLater(number, name);
  desktop?.showWindow();
  if (action === "open") return showView("history");
  void callBack(number);
}

async function callBack(number: string) {
  if (!isComplete(settings)) return toast("Configure d'abord ton compte dans Réglages");
  showView("keypad");
  if (!(await ensureRegistered())) return toast("Pas encore connecté au PBX…");
  await startCall(number);
}

function remindLater(number: string, name: string) {
  const list = loadLater().filter((l) => l.number !== number);
  const at = Date.now() + LATER_MS;
  list.push({ number, name, at });
  saveLater(list);
  schedule({ number, name, at });
  toast(t("Rappel dans 30 minutes"));
}

function schedule(l: Later) {
  window.clearTimeout(timers.get(l.number));
  timers.set(
    l.number,
    window.setTimeout(
      () => {
        timers.delete(l.number);
        saveLater(loadLater().filter((x) => x.number !== l.number));
        void show(l.number, l.name, true);
      },
      Math.max(1000, l.at - Date.now()),
    ),
  );
}

export function initMissedNotifications() {
  // Boutons des notifications de l'app de bureau
  desktop?.onMissedAction?.((a, number, name) => handleMissedAction(a, number, name));

  // Boutons des notifications web (service worker)
  navigator.serviceWorker?.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: string; action?: MissedAction; number?: string; name?: string } | undefined;
    if (d?.type === "missed-action" && d.number) handleMissedAction(d.action ?? "open", d.number, d.name ?? "");
  });

  // App ouverte par un bouton de notification web alors qu'elle était fermée
  const q = new URLSearchParams(location.search);
  const n = q.get("missed");
  if (n) {
    history.replaceState(null, "", location.pathname);
    window.setTimeout(() => handleMissedAction((q.get("action") as MissedAction) || "open", n, q.get("name") ?? ""), 1500);
  }

  // Rappels « Plus tard » en attente (survivent au redémarrage)
  for (const l of loadLater()) schedule(l);
}
