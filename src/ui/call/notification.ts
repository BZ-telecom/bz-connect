import { desktop } from "../../platform/runtime";
import { t } from "../../i18n/index";
import { closeWebPushNotifications } from "../../services/webpush";
import type { CallInfo } from "../../sip/phone";
import { displayName } from "../format";

// Notifications système (PWA / app de bureau en arrière-plan)
let notif: Notification | undefined;

export function notifyIncoming(c: CallInfo) {
  if (!("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
  notif = new Notification(t("Appel entrant"), {
    body: displayName(c) !== c.remote ? `${displayName(c)} (${c.remote})` : c.remote,
    tag: "incoming-call",
    requireInteraction: true,
    icon: "./icons/icon-192.png",
  });
  notif.onclick = () => {
    desktop?.showWindow();
    window.focus();
    notif?.close();
  };
}

export function closeNotification() {
  notif?.close();
  notif = undefined;
  closeWebPushNotifications();
}
