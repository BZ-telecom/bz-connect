import { accountsSheet, logout } from "../../app/accounts";
import { phone } from "../../app/state";
import { desktop } from "../../platform/runtime";
import { effectiveLang, effectiveTheme, loadPrefs, micConstraints, savePrefs, type Prefs } from "../../data/prefs";
import { setLang } from "../../i18n/index";
import { setToneDevices } from "../../services/tones";
import { linksSheet } from "../click-to-call";
import { helpSheet } from "../help";
import { $ } from "../dom";
import { audioSheet } from "./audio";
import { forwardSheet, setDnd, statusSheet } from "./line";

export let prefs: Prefs = loadPrefs();

export function applyTheme() {
  const th = effectiveTheme(prefs.theme);
  document.documentElement.dataset.theme = th;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", th === "light" ? "#ffffff" : "#0b0b0d");
  desktop?.setTheme?.(th);
  // Barre latérale et écran de connexion : le bouton nomme le thème vers lequel on passe
  for (const id of ["side-theme-label", "login-theme-label"]) {
    const lab = document.getElementById(id);
    if (lab) lab.textContent = th === "light" ? "Thème sombre" : "Thème clair";
  }
  document
    .querySelectorAll<HTMLButtonElement>("#pref-theme button")
    .forEach((b) => b.classList.toggle("active", b.dataset.v === prefs.theme));
}

export function applyLang() {
  setLang(effectiveLang(prefs.lang));
  document
    .querySelectorAll<HTMLButtonElement>("#pref-lang button")
    .forEach((b) => b.classList.toggle("active", b.dataset.v === prefs.lang));
}

export function applyAudioOutputs() {
  setToneDevices({ ringer: prefs.audio.ringerId, speaker: prefs.audio.speakerId, ringAlso: prefs.ringAlso });
  const a = document.getElementById("remote-audio") as
    | (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> })
    | null;
  if (a?.setSinkId && "setSinkId" in HTMLMediaElement.prototype)
    void a.setSinkId(prefs.audio.speakerId).catch(() => {});
}

export function setPrefs(p: Partial<Prefs>) {
  prefs = { ...prefs, ...p };
  savePrefs(prefs);
  applyTheme();
  applyLang();
  applyAudioOutputs();
}

export function initPreferences() {
  phone.micConstraints = () => micConstraints(prefs.audio);

  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => prefs.theme === "auto" && applyTheme());

  applyTheme();

  applyLang();

  applyAudioOutputs();

  $("#pref-status").addEventListener("click", () => void statusSheet());

  $("#side-account").addEventListener("click", () => void statusSheet());

  $("#pref-dnd").addEventListener("change", (e) => void setDnd((e.target as HTMLInputElement).checked));

  $("#dnd-banner").addEventListener("click", () => void setDnd(false));

  $("#pref-forward").addEventListener("click", () => void forwardSheet());

  $("#pref-accounts").addEventListener("click", () => void accountsSheet());

  $("#side-switch").addEventListener("click", () => void accountsSheet());

  $("#side-logout").addEventListener("click", () => void logout());

  $("#side-help").addEventListener("click", () => void helpSheet());

  $("#pref-help").addEventListener("click", () => void helpSheet());

  $("#pref-audio").addEventListener("click", () => void audioSheet());

  $("#pref-links").addEventListener("click", () => void linksSheet());

  const toggleTheme = () => setPrefs({ theme: effectiveTheme(prefs.theme) === "light" ? "dark" : "light" });
  $("#side-theme").addEventListener("click", toggleTheme);
  document.getElementById("login-theme")?.addEventListener("click", toggleTheme);

  document
    .querySelectorAll<HTMLButtonElement>("#pref-theme button")
    .forEach((b) => b.addEventListener("click", () => setPrefs({ theme: b.dataset.v as Prefs["theme"] })));

  document
    .querySelectorAll<HTMLButtonElement>("#pref-lang button")
    .forEach((b) => b.addEventListener("click", () => setPrefs({ lang: b.dataset.v as Prefs["lang"] })));
}
