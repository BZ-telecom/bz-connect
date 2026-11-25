import { activate } from "../../app/accounts";
import { setAddingAccount, settings } from "../../app/state";
import { BRAND } from "../../config/brand";
import { sipBridge } from "../../platform/sip-bridge";
import { defaultWss, emptySettings, isComplete, type Settings } from "../../data/settings";
import { fetchConfig } from "../../services/provisioning";
import { unlockAudio } from "../../services/tones";
import { $, toast } from "../dom";

const loginForm = $<HTMLFormElement>("#login-form");

export function initLoginForm() {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    unlockAudio();
    const login = (loginForm.elements.namedItem("login") as HTMLInputElement).value.trim();
    const password = (loginForm.elements.namedItem("password") as HTMLInputElement).value;
    const m = login.match(/^(?:sips?:)?([^@\s]+)(?:@([^\s:;>]+)(?::(\d+))?)?$/i);
    const user = m?.[1];
    const domain = m?.[2] || BRAND.defaultDomain;
    const port = m?.[3];
    if (!user || !domain) {
      toast("Utilise le format extension@serveur, par exemple 1001@pbx.monentreprise.ca", 6000);
      return;
    }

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
    // (nom affiché, WSS, verrouillage, notifications push…).
    if (BRAND.loginUrl) {
      try {
        const url = new URL(BRAND.loginUrl);
        url.searchParams.set("username", `${user}@${domain}`);
        const cfg = await fetchConfig(url.href, { auth: { user: `${user}@${domain}`, pass: password } });
        next = { ...next, ...cfg.settings, password: cfg.settings.password || password, locked: cfg.locked };
      } catch (err) {
        toast((err as Error).message, 6000);
        return;
      }
    }

    (loginForm.elements.namedItem("password") as HTMLInputElement).value = "";
    setAddingAccount(isComplete(settings));
    await activate(next);
  });
}
