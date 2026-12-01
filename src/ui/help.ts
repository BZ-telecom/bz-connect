// Aide : comment joindre le support de BZ Télécom (barre latérale, ou Réglages sur téléphone)
import { desktop } from "../platform/runtime";
import { startCall } from "./dialer";
import { $, el, sheet } from "./dom";

export const SUPPORT_EMAIL = "telecom@bzinc.ca";
export const SUPPORT_PHONE = "4186666663";
const SUPPORT_PHONE_LABEL = "418 666-6663";

/** Ouvre un lien externe (courriel) : navigateur du système sur ordinateur, app de courriel ailleurs. */
export function openExternal(url: string) {
  if (desktop) window.open(url, "_blank", "noopener");
  else location.href = url;
}

const MAIL_ICON =
  '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>';
const PHONE_ICON =
  '<svg viewBox="0 0 24 24"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" /></svg>';

function contactButton(icon: string, label: string, onClick: () => void) {
  const b = el("button", "secondary wide help-contact");
  b.type = "button";
  b.innerHTML = icon;
  b.append(el("span", undefined, label));
  b.setAttribute("data-no-i18n", "");
  b.addEventListener("click", onClick);
  return b;
}

export async function helpSheet() {
  const body = el("div", "help");
  body.append(
    el("p", "muted", "L'équipe de BZ Télécom peut t'aider. Écris-nous un courriel ou appelle-nous."),
    contactButton(MAIL_ICON, SUPPORT_EMAIL, () => {
      openExternal(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("BZ Connect : demande d'aide")}`);
      $<HTMLButtonElement>("#sheet-ok").click();
    }),
    contactButton(PHONE_ICON, SUPPORT_PHONE_LABEL, () => {
      $<HTMLButtonElement>("#sheet-ok").click();
      void startCall(SUPPORT_PHONE);
    }),
  );
  await sheet({ title: "Besoin d'aide ?", body, ok: "Fermer", cancel: false });
}
