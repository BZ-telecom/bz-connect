// Réglages ajoutés en 1.2.1 : indicatif régional, « Sonner aussi sur », lancement au démarrage,
// durée de l'historique, rapport au support.
import { lastRegDetail } from "../../app/connection";
import { phone, settings } from "../../app/state";
import { APP_VERSION } from "../../config/version";
import type { HistoryDays } from "../../data/prefs";
import { t } from "../../i18n/index";
import { desktop, isNative, platform } from "../../platform/runtime";
import { crashReportText } from "../../services/crash";
import { $, toast } from "../dom";
import { SUPPORT_EMAIL, openExternal } from "../help";
import { applyHistoryRetention } from "../history";
import { prefs, setPrefs } from "./preferences";

// ------------------------------------------------------------------ indicatif régional

function initAreaCode() {
  const input = $<HTMLInputElement>("#pref-area");
  input.value = prefs.areaCode;
  input.addEventListener("input", () => (input.value = input.value.replace(/\D/g, "").slice(0, 3)));
  input.addEventListener("change", () => {
    const v = input.value;
    if (v && v.length !== 3) {
      toast("L'indicatif régional a 3 chiffres (ex. 418)");
      input.value = prefs.areaCode;
      return;
    }
    setPrefs({ areaCode: v });
    toast(v ? `Les numéros à 7 chiffres seront composés avec le ${v}` : "Indicatif régional retiré");
  });
}

// ------------------------------------------------------------------ sonner aussi sur

const canChooseOutput = () =>
  !isNative && "setSinkId" in AudioContext.prototype && !!navigator.mediaDevices?.enumerateDevices;

async function fillRingAlso() {
  const sel = $<HTMLSelectElement>("#pref-ringalso");
  const devices = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(
    (d) => d.kind === "audiooutput" && d.deviceId !== "default" && d.deviceId !== "communications",
  );
  sel.replaceChildren(new Option(t("Non"), ""), new Option(t("Sortie par défaut du système"), "default"));
  devices.forEach((d, i) => sel.append(new Option(d.label || `${t("Sortie audio")} ${i + 1}`, d.deviceId)));
  const known =
    prefs.ringAlso === "" || prefs.ringAlso === "default" || devices.some((d) => d.deviceId === prefs.ringAlso);
  // Périphérique débranché : on garde le choix, il resservira quand il sera rebranché
  if (!known) sel.append(new Option(t("Périphérique débranché"), prefs.ringAlso));
  sel.value = prefs.ringAlso;
}

function initRingAlso() {
  if (!canChooseOutput()) return;
  $("#pref-ringalso-row").hidden = false;
  void fillRingAlso();
  navigator.mediaDevices.addEventListener?.("devicechange", () => void fillRingAlso());
  $<HTMLSelectElement>("#pref-ringalso").addEventListener("change", (e) =>
    setPrefs({ ringAlso: (e.target as HTMLSelectElement).value }),
  );
}

// ------------------------------------------------------------------ lancement au démarrage

function initStartup() {
  if (!desktop?.getStartup || !desktop.setStartup) return;
  const sw = $<HTMLInputElement>("#pref-startup");
  $("#pref-startup-row").hidden = false;
  void desktop.getStartup().then((on) => (sw.checked = on));
  sw.addEventListener("change", async () => {
    const on = await desktop!.setStartup!(sw.checked);
    sw.checked = on;
    toast(on ? "BZ Connect se lancera au démarrage de l'ordinateur" : "Lancement au démarrage désactivé");
  });
}

// ------------------------------------------------------------------ historique

function renderHistoryDays() {
  document
    .querySelectorAll<HTMLButtonElement>("#pref-history button")
    .forEach((b) => b.classList.toggle("active", Number(b.dataset.v) === prefs.historyDays));
}

function initHistoryDays() {
  renderHistoryDays();
  document.querySelectorAll<HTMLButtonElement>("#pref-history button").forEach((b) =>
    b.addEventListener("click", () => {
      setPrefs({ historyDays: Number(b.dataset.v) as HistoryDays });
      renderHistoryDays();
      applyHistoryRetention();
    }),
  );
}

// ------------------------------------------------------------------ rapport au support

function reportHeader(): string {
  const where = desktop ? `bureau ${desktop.platform}` : isNative ? `app ${platform}` : "web / PWA";
  return crashReportText(
    `BZ Connect ${APP_VERSION} (${where}) — ${new Date().toLocaleString("fr-CA")}
Poste : ${settings.username || "aucun"}@${settings.domain || "?"} (${settings.transport || "wss"}) — état : ${phone.regState} ${lastRegDetail}
Voyants : ${[...phone.blfStatus].map(([k, v]) => `${k}=${v}`).join(" ; ") || "aucun"}
${navigator.userAgent}`,
  );
}

/** Téléchargement du diagnostic (téléphone, navigateur) ; retourne le nom du fichier. */
function downloadText(text: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const name = `BZ-Connect-diagnostic-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return name;
}

/** Diagnostic téléchargé en fichier, puis courriel au support prêt à recevoir la pièce jointe. */
async function sendReport() {
  const text = reportHeader();
  let file = "";
  try {
    file = desktop?.supportReport ? await desktop.supportReport(text) : downloadText(text);
  } catch {
    file = downloadText(text);
  }
  const subject = `Diagnostic BZ Connect — poste ${settings.username || "?"}`;
  const body = `Bonjour,\n\nVoici le diagnostic de BZ Connect (poste ${settings.username || "?"}).\nLe fichier « ${file} » est dans le dossier Téléchargements : joins-le à ce courriel.\n\nDescription du problème :\n\n`;
  openExternal(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
  toast(`Diagnostic enregistré dans Téléchargements : joins « ${file} » au courriel`, 9000);
}

export function initSettingsExtras() {
  initAreaCode();
  initRingAlso();
  initStartup();
  initHistoryDays();
  $("#pref-report").addEventListener("click", () => void sendReport());
}
