import { ensureRegistered } from "../app/connection";
import { settings } from "../app/state";
import { desktop, isNative, platform } from "../platform/runtime";
import { contactName } from "../data/contacts";
import { isComplete } from "../data/settings";
import { numberInput, startCall } from "./dialer";
import { el, sheet, toast } from "./dom";
import { showView } from "./navigation";

/** Numéro à composer à partir d'un lien (tel:+1 514-555-1234, sip:7001@pbx, ?dial=…). */
function dialFromLink(raw: string): string | undefined {
  let v = raw.trim();
  try {
    const u = new URL(v);
    const q = u.searchParams.get("dial") ?? u.searchParams.get("call") ?? u.searchParams.get("n");
    if (q) v = q;
  } catch {
    /* pas une URL : déjà un numéro / lien */
  }
  v = decodeURIComponent(v).replace(/^web\+/i, "");
  const m = v.match(/^(tel|callto|sips?|bzdirect):(?:\/\/)?(?:call\/)?(.+)$/i);
  if (m) v = m[2];
  v = v.split(/[;?]/)[0];
  if (/@/.test(v)) {
    const [user, host] = v.split("@");
    return host && settings.domain && host.toLowerCase() !== settings.domain.toLowerCase()
      ? `sip:${user}@${host}`
      : user;
  }
  const n = v.replace(/[\s().\- ]/g, "");
  return /^[+\d*#]{2,}$/.test(n) ? n : undefined;
}

export const isDialLink = (u: string) => /^(tel|callto|sips?|bzdirect|web\+tel|web\+sip):|[?&](dial|call)=/i.test(u);

export async function handleDialLink(raw: string) {
  const n = dialFromLink(raw);
  if (!n) return toast("Lien d'appel non reconnu");
  desktop?.showWindow();
  if (!isComplete(settings)) return toast("Configure d'abord ton compte dans Réglages");
  numberInput.value = n;
  showView("keypad");
  const name = contactName(n);
  const ok = await sheet({ title: "Appeler ?", body: name ? `${name} · ${n}` : n, ok: "Appeler" });
  if (!ok) return;
  if (!(await ensureRegistered())) return toast("Pas encore connecté au PBX…");
  await startCall(n);
}

export async function linksSheet() {
  const body = el("div");
  const note = (txt: string) => body.append(el("p", "muted small", txt));
  if (desktop) {
    note(
      "Les liens tel:, sip: et callto: (sites web, Outlook, Teams, CRM) peuvent ouvrir Bz Direct sur cet ordinateur.",
    );
    const b = el("button", "primary wide", "Utiliser Bz Direct pour les appels");
    b.type = "button";
    b.addEventListener("click", () => void proposeCallApp());
    body.append(b);
  } else if (isNative && platform === "android") {
    note(
      "Quand tu touches un numéro de téléphone (site web, courriel, Contacts), Android propose Bz Direct : choisis « Toujours » pour qu'il soit utilisé à chaque fois.",
    );
  } else if (isNative && platform === "ios") {
    note(
      "Sur iPhone, les liens tel: ouvrent toujours l'app Téléphone d'Apple. Les liens sip: et bzdirect: ouvrent Bz Direct.",
    );
  } else if ("registerProtocolHandler" in navigator && location.protocol === "https:") {
    note("Ce navigateur peut ouvrir les liens tel: et sip: avec Bz Direct. Il te demandera une confirmation.");
    const b = el("button", "primary wide", "Ouvrir les liens d'appel avec Bz Direct");
    b.type = "button";
    b.addEventListener("click", () => {
      const target = `${location.origin}${location.pathname}?dial=%s`;
      try {
        navigator.registerProtocolHandler("tel", target);
        navigator.registerProtocolHandler("sip", target);
        toast("Demande envoyée : accepte-la dans la barre d'adresse si elle apparaît", 6000);
      } catch {
        toast("Ce navigateur a refusé (installe l'app ou utilise Chrome / Edge)");
      }
    });
    body.append(b);
  } else
    note(
      "Ce navigateur ne permet pas d'ouvrir les liens d'appel avec une app web. Installe l'app de bureau Bz Direct.",
    );
  await sheet({ title: "Clic pour appeler", body, ok: "Fermer", cancel: false });
}

/** Demande à Windows de proposer Bz Direct pour les liens d'appel (fenêtre de choix du système). */
async function proposeCallApp() {
  const r = await desktop?.setDefaultCallApp?.();
  if (r === "default") toast("Bz Direct est l'app d'appel par défaut", 5000);
  else if (r === "picker") toast("Choisis Bz Direct puis « Toujours » pour l'utiliser à chaque fois", 7000);
  else
    toast(
      desktop?.platform === "win32"
        ? "Dans Applications par défaut, choisis Bz Direct pour TEL et CALLTO"
        : "Impossible de changer l'app d'appel par défaut",
      8000,
    );
}

const ASKED_KEY = "bz.callAppAsked";

/** Windows : une seule fois, une fois le compte configuré, propose d'utiliser Bz Direct pour les appels. */
async function askCallAppOnce() {
  if (desktop?.platform !== "win32" || !desktop.setDefaultCallApp || !isComplete(settings)) return;
  try {
    if (localStorage.getItem(ASKED_KEY)) return;
  } catch {
    return;
  }
  if (await desktop.isDefaultCallApp?.()) return;
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    /* stockage indisponible */
  }
  const ok = await sheet({
    title: "Appeler avec Bz Direct ?",
    body: "Les numéros sur lesquels tu cliques (sites web, Outlook, Teams, CRM) pourront s'ouvrir dans Bz Direct. Windows va te demander de confirmer.",
    ok: "Utiliser Bz Direct",
    cancel: "Plus tard",
  });
  if (ok) await proposeCallApp();
}

export function initClickToCall() {
  desktop?.onDial?.((url) => void handleDialLink(url));
  window.setTimeout(() => void askCallAppOnce(), 4000);
}
