import { activate } from "../../app/accounts";
import { setAddingAccount, settings } from "../../app/state";
import { BRAND } from "../../config/brand";
import { sipBridge } from "../../platform/sip-bridge";
import { defaultWss, emptySettings, isComplete, type Settings } from "../../data/settings";
import { fetchConfig } from "../../services/provisioning";
import { unlockAudio } from "../../services/tones";
import { $, toast } from "../dom";
import { managedSignIn } from "./managed";

// Écran « Compte géré » (méthode 1).
// - Courriel ou nom d'utilisateur + mot de passe + entreprise : serveur de provisioning BZ Connect.
// - « extension@serveur » (ex. 1001@sip44.bztelecom.ca) : connexion SIP directe, comme avant.

const loginForm = $<HTMLFormElement>("#login-form");
const COMPANY_KEY = "pbxphone.managedCompany";

const field = (name: string) => loginForm.elements.namedItem(name) as HTMLInputElement;

/** « 1001@serveur[:port] » ou « sip:1001@… » : compte SIP direct (extension numérique) */
const SIP_LOGIN = /^(?:sips?:)?(\d{2,8})(?:@([^\s:;>@]+)(?::(\d+))?)?$/i;
const isSipLogin = (v: string) => SIP_LOGIN.test(v.trim()) && (v.includes("@") || !!BRAND.defaultDomain);

/**
 * Compte SIP direct (poste@serveur[:port]) : étiquette « Compte SIP direct détecté », pas d'entreprise.
 * Courriel ou nom d'utilisateur : le champ Entreprise apparaît. Champ vide : ni l'un ni l'autre.
 */
function syncCompany() {
  const value = field("login").value.trim();
  const sip = isSipLogin(value);
  $("#login-company").hidden = sip || !value;
  const chip = document.getElementById("login-sip-chip");
  if (chip) chip.hidden = !sip || !value.includes("@");
}

async function sipLogin(login: string, password: string) {
  const m = login.match(SIP_LOGIN)!;
  const user = m[1];
  const domain = m[2] || BRAND.defaultDomain;
  const port = m[3];
  let next: Settings = {
    ...emptySettings(),
    debug: settings.debug,
    username: user,
    password,
    domain,
    wssUrl: defaultWss(domain),
    // App de bureau : SIP classique comme Acrobits (serveur:port tel que saisi)
    ...(sipBridge ? { transport: "udp" as const, sipServer: port ? `${domain}:${port}` : domain } : {}),
  };
  // Si un serveur de provisioning est défini pour la marque, il complète le compte
  if (BRAND.loginUrl) {
    const url = new URL(BRAND.loginUrl);
    url.searchParams.set("username", `${user}@${domain}`);
    const cfg = await fetchConfig(url.href, { auth: { user: `${user}@${domain}`, pass: password } });
    next = { ...next, ...cfg.settings, password: cfg.settings.password || password, locked: cfg.locked };
  }
  return next;
}

export function initLoginForm() {
  try {
    field("company").value = localStorage.getItem(COMPANY_KEY) ?? "";
  } catch {
    /* stockage indisponible */
  }
  field("login").addEventListener("input", syncCompany);
  syncCompany();

  // Œil : afficher ou masquer le mot de passe
  const eye = document.getElementById("login-eye");
  eye?.addEventListener("click", () => {
    const pw = field("password");
    const show = pw.type === "password";
    pw.type = show ? "text" : "password";
    eye.classList.toggle("on", show);
    eye.setAttribute("aria-label", show ? "Masquer le mot de passe" : "Afficher le mot de passe");
  });

  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    unlockAudio();
    const login = field("login").value.trim();
    const password = field("password").value;
    const company = field("company").value.trim();
    const btn = loginForm.querySelector<HTMLButtonElement>("button[type=submit]")!;

    let next: Settings;
    btn.disabled = true;
    try {
      if (isSipLogin(login)) next = await sipLogin(login, password);
      else {
        if (!company) {
          toast("Indique l'identifiant de ton entreprise (fourni par BZ Télécom)", 6000);
          field("company").focus();
          return;
        }
        if (!/^[a-z0-9][a-z0-9-]{0,62}$/i.test(company)) {
          toast("Identifiant d'entreprise invalide : lettres, chiffres et tirets seulement", 6000);
          return;
        }
        next = await managedSignIn(login, password, company);
        try {
          localStorage.setItem(COMPANY_KEY, company);
        } catch {
          /* rien à mémoriser */
        }
      }
    } catch (err) {
      toast((err as Error).message, 6000);
      return;
    } finally {
      btn.disabled = false;
    }

    setAddingAccount(isComplete(settings));
    // On n'entre dans l'app que si le PBX accepte les identifiants ; sinon on reste ici
    btn.disabled = true;
    try {
      if (await activate(next)) field("password").value = "";
      else field("password").select();
    } finally {
      btn.disabled = false;
    }
  });
}
