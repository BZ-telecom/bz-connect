import { BRAND } from "../../config/brand";
import { activate } from "../../app/accounts";
import { addingAccount, settings } from "../../app/state";
import { TEST_ENV } from "../../config/test-env";
import { defaultWss, emptySettings, hostOnly, isComplete, manualParkSlots, sipServerOf, type Settings } from "../../data/settings";
import { sipBridge } from "../../platform/sip-bridge";
import { unlockAudio } from "../../services/tones";
import { $, toast } from "../dom";
import { renderAccount } from "./account-card";
import { showPanel } from "./panels";

export const form = $<HTMLFormElement>("#settings-form");

const FORM_FIELDS = [
  "displayName",
  "username",
  "authUser",
  "password",
  "domain",
  "wssUrl",
  "sipServer",
  "stunServer",
  "pushUrl",
  "pushToken",
  "voicemailNumber",
  "voicemailBox",
  "parkNumber",
  "parkSlots",
  "pickupGroup",
  "pickupPrefix",
] as const;

/** Remplit le formulaire manuel avec un compte (vide pour un nouveau compte). */
export function fillFormFor(s: Settings) {
  fillForm(s);
  renderAccount();
}

export function fillForm(s: Settings) {
  for (const k of FORM_FIELDS) {
    const input = form.elements.namedItem(k) as HTMLInputElement;
    input.value = s[k] ?? "";
  }
  (form.elements.namedItem("debug") as HTMLInputElement).checked = s.debug;
  // Nouveau compte dans l'app de bureau : SIP classique par défaut, comme Acrobits
  transportSelect.value = sipAvailable() ? (s.username ? s.transport : "udp") : "wss";
  syncTransport();
  const pass = form.elements.namedItem("password") as HTMLInputElement;
  pass.placeholder = !s.password && s.ha1 ? "•••••• (fourni par la configuration)" : "";
  $<HTMLFieldSetElement>("#account-fields").disabled = s.locked;
  renderAccount();
}

function readForm(): Settings {
  const debug = (form.elements.namedItem("debug") as HTMLInputElement).checked;
  if (settings.locked && !addingAccount) return { ...settings, debug }; // champs désactivés : on garde la config reçue
  const get = (k: string) => ((form.elements.namedItem(k) as HTMLInputElement).value ?? "").trim();
  const transport = sipAvailable() && get("transport") === "udp" ? "udp" : "wss";
  const sipServer = transport === "udp" ? get("sipServer") : "";
  const domain = hostOnly(get("domain")) || (sipServer ? sipServerOf({ ...emptySettings(), sipServer }).host : "");
  const password = (form.elements.namedItem("password") as HTMLInputElement).value;
  // Nouveau compte : on part d'un compte vide (rien n'est repris du compte actif)
  const base = addingAccount ? emptySettings() : settings;
  return {
    ...base,
    displayName: get("displayName"),
    username: get("username"),
    authUser: get("authUser"),
    password,
    ha1: password ? "" : base.ha1, // un mot de passe saisi remplace le HA1 provisionné
    domain,
    wssUrl: get("wssUrl") || defaultWss(domain),
    transport,
    sipServer,
    stunServer: get("stunServer"),
    pushUrl: get("pushUrl").replace(/\/$/, ""),
    pushToken: get("pushToken"),
    voicemailNumber: get("voicemailNumber") || "*97",
    voicemailBox: get("voicemailBox"),
    parkNumber: get("parkNumber") || "70",
    parkSlots: manualParkSlots(get("parkSlots"), addingAccount),
    pickupGroup: get("pickupGroup") || "*8",
    pickupPrefix: get("pickupPrefix") || "**",
    debug,
  };
}

// Remplit automatiquement l'URL WSS à partir du domaine
const domainInput = form.elements.namedItem("domain") as HTMLInputElement;

const wssInput = form.elements.namedItem("wssUrl") as HTMLInputElement;

let lastAutoWss = "";

const transportSelect = form.elements.namedItem("transport") as HTMLSelectElement;
const sipServerInput = form.elements.namedItem("sipServer") as HTMLInputElement;
let lastAutoDomain = "";

const sipAvailable = () => !!sipBridge;

/** Affiche les champs du mode choisi : serveur SIP (UDP) ou URL WebSocket (WebRTC). */
function syncTransport() {
  const udp = sipAvailable() && transportSelect.value === "udp";
  $("#transport-row").hidden = !sipAvailable();
  $("#sip-server-row").hidden = !udp;
  $("#wss-row").hidden = udp;
  wssInput.required = !udp;
  sipServerInput.required = udp;
  domainInput.required = !udp; // en SIP classique, le domaine se déduit du serveur
}

// Défini dans src/test-env.ts ; seulement avec « npm run dev », jamais dans une version de production
export const TEST_SERVER = import.meta.env.DEV ? TEST_ENV.server.trim() : "";

export function initManualForm() {
  // Interception réservée à BZ Queue
  document.querySelectorAll<HTMLElement>(".pickup-field").forEach((l) => (l.hidden = !BRAND.callPickup));
  transportSelect.addEventListener("change", syncTransport);
  sipServerInput.addEventListener("input", () => {
    if (!domainInput.value || domainInput.value === lastAutoDomain) {
      const host = sipServerInput.value.trim()
        ? sipServerOf({ ...emptySettings(), sipServer: sipServerInput.value }).host
        : "";
      domainInput.value = lastAutoDomain = host;
    }
  });
  syncTransport();

  domainInput.addEventListener("input", () => {
    if (!wssInput.value || wssInput.value === lastAutoWss) {
      lastAutoWss = defaultWss(domainInput.value.trim());
      wssInput.value = lastAutoWss;
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    unlockAudio();
    const next = readForm();
    if (!isComplete(next)) {
      toast("Remplis l'extension, le mot de passe et le domaine");
      return;
    }
    // Une page HTTPS ne peut pas ouvrir de WebSocket non chiffré (ws://) : le navigateur le bloque
    if (/^ws:\/\//i.test(next.wssUrl) && location.protocol === "https:") {
      toast("ws:// est bloqué depuis une page HTTPS : utilise wss://…:8089/ws", 7000);
      return;
    }
    const btn = form.querySelector<HTMLButtonElement>("button[type=submit]");
    if (btn) btn.disabled = true;
    try {
      await activate(next); // refusé : le formulaire reste affiché, rempli, avec le message d'erreur
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  if (TEST_SERVER) {
    $("#test-env").hidden = false;
    $("#test-server").textContent = `${TEST_SERVER} · wss://${TEST_SERVER}:8089/ws`;
    $("#test-cert").addEventListener("click", () =>
      window.open(`https://${TEST_SERVER}:8089/httpstatus`, "_blank", "noopener"),
    );
    $("#test-config").addEventListener("click", () => {
      if (settings.locked) {
        toast("Le compte actuel est géré par le fournisseur : retire-le d'abord");
        return;
      }
      showPanel("manual");
      domainInput.value = TEST_SERVER;
      wssInput.value = lastAutoWss = defaultWss(TEST_SERVER);
      const ext = form.elements.namedItem("username") as HTMLInputElement;
      const pass = form.elements.namedItem("password") as HTMLInputElement;
      (ext.value ? pass : ext).focus();
    });
  }
}
