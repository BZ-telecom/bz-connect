import { phone, settings } from "../app/state";
import { isComplete, loadHistory } from "../data/settings";
import { dtmfFeedback, unlockAudio } from "../services/tones";
import { sendDtmfKey, setMinimized } from "./call/screen";
import { $, toast } from "./dom";
import { showView } from "./navigation";
import { loadPrefs, withAreaCode } from "../data/prefs";

const KEYS: [string, string][] = [
  ["1", ""],
  ["2", "ABC"],
  ["3", "DEF"],
  ["4", "GHI"],
  ["5", "JKL"],
  ["6", "MNO"],
  ["7", "PQRS"],
  ["8", "TUV"],
  ["9", "WXYZ"],
  ["*", ""],
  ["0", "+"],
  ["#", ""],
];

export function buildKeypad(container: HTMLElement, onKey: (k: string) => void, onLong?: (k: string) => void) {
  for (const [k, sub] of KEYS) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "key";
    b.innerHTML = `<span>${k}</span><small>${sub}</small>`;
    let longTimer: number | undefined;
    let longFired = false;
    b.addEventListener("pointerdown", () => {
      longFired = false;
      if (onLong) longTimer = window.setTimeout(() => ((longFired = true), onLong(k)), 600);
    });
    b.addEventListener("pointerup", () => window.clearTimeout(longTimer));
    b.addEventListener("pointerleave", () => window.clearTimeout(longTimer));
    b.addEventListener("click", () => {
      if (!longFired) onKey(k);
    });
    container.appendChild(b);
  }
}

export const numberInput = $<HTMLInputElement>("#number");

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
};

export async function startCall(number: string) {
  if (!number.trim()) return;
  unlockAudio();
  if (phone.regState !== "registered") {
    toast(isComplete(settings) ? "Pas encore connecté au PBX…" : "Configure d'abord ton compte dans Réglages");
    if (!isComplete(settings)) showView("settings");
    return;
  }
  try {
    await ensureMicrophone();
    setMinimized(false); // l'écran d'appel réapparaît (l'appel précédent passe en attente)
    await phone.dial(withAreaCode(number, loadPrefs().areaCode));
    numberInput.value = "";
  } catch (e) {
    toast((e as Error).message);
  }
}

export async function ensureMicrophone() {
  // Déclenche la demande d'autorisation micro avant le premier appel
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch {
    throw new Error("Accès au micro refusé — autorise-le dans les réglages du navigateur / de l'app");
  }
}

export function initDialer() {
  buildKeypad(
    $("#keypad"),
    (k) => {
      dtmfFeedback(k);
      numberInput.value += k;
    },
    (k) => {
      if (k === "0") numberInput.value += "+"; // appui long sur 0 = +
    },
  );

  // Effacer : un caractère par clic ; maintenu 1,5 seconde = tout le champ
  const back = $("#backspace");
  let eraseTimer: number | undefined;
  let erasedAll = false;
  back.addEventListener("pointerdown", () => {
    erasedAll = false;
    window.clearTimeout(eraseTimer);
    eraseTimer = window.setTimeout(() => {
      erasedAll = true;
      numberInput.value = "";
      navigator.vibrate?.(40);
    }, 1500);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) back.addEventListener(ev, () => window.clearTimeout(eraseTimer));
  back.addEventListener("contextmenu", (e) => e.preventDefault()); // appui long sur écran tactile
  back.addEventListener("click", () => {
    if (erasedAll) return void (erasedAll = false);
    numberInput.value = numberInput.value.slice(0, -1);
  });

  // Seulement des chiffres, * # et + (saisie, collage, saisie automatique)
  numberInput.addEventListener("input", () => {
    const v = numberInput.value;
    const clean = v.replace(/[^\d*#+]/g, "");
    if (clean === v) return;
    const pos = (numberInput.selectionStart ?? v.length) - (v.length - clean.length);
    numberInput.value = clean;
    numberInput.setSelectionRange(Math.max(0, pos), Math.max(0, pos));
  });

  numberInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void startCall(numberInput.value);
  });

  $("#call-btn").addEventListener("click", () => {
    // Bouton vert sans numéro = rappeler le dernier numéro composé (comme un téléphone de bureau)
    if (!numberInput.value.trim()) {
      const last = loadHistory().find((h) => h.direction === "out");
      if (last) numberInput.value = last.number;
      return;
    }
    void startCall(numberInput.value);
  });

  // Raccourcis clavier (PC) : composer, appeler, répondre, DTMF, fermer les fenêtres
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!$("#sheet").hidden) {
      if (e.key === "Escape") $("#sheet-cancel").click();
      return;
    }
    if (!$("#qr-scanner").hidden) {
      if (e.key === "Escape") $("#qr-cancel").click();
      return;
    }
    const c = phone.call;
    if (c) {
      if (isTyping(e.target)) return;
      if (c.direction === "in" && c.state === "ringing" && e.key === "Enter") {
        e.preventDefault();
        $("#btn-answer").click();
      } else if (c.state === "active" && /^[0-9*#]$/.test(e.key)) {
        sendDtmfKey(e.key);
      }
      return;
    }
    if (isTyping(e.target) || !$("#view-keypad").classList.contains("active")) return;
    if (/^[0-9*#+]$/.test(e.key)) {
      e.preventDefault();
      dtmfFeedback(e.key);
      numberInput.value += e.key;
    } else if (e.key === "Backspace") {
      e.preventDefault();
      numberInput.value = numberInput.value.slice(0, -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      void startCall(numberInput.value);
    }
  });

  // Coller un numéro n'importe où sur l'écran Téléphone (ex. depuis un courriel ou un CRM)
  document.addEventListener("paste", (e) => {
    if (isTyping(e.target) || phone.call || !$("#view-keypad").classList.contains("active")) return;
    const text = e.clipboardData?.getData("text") ?? "";
    const cleaned = text.replace(/^tel:/i, "").replace(/[^\d*#+]/g, "");
    if (!cleaned) return;
    e.preventDefault();
    numberInput.value = cleaned;
  });
}
