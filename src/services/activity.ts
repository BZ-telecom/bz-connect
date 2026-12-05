// Journal d'activité des 48 dernières heures, joint au rapport envoyé au support.
//
// On y trouve, horodaté :
//   - les actions de l'utilisateur : boutons touchés, onglets, cases cochées, réglages changés
//     (jamais le contenu tapé : mots de passe, numéros saisis, recherches)
//   - les événements téléphoniques : connexion au PBX, appels entrants / sortants / terminés
//   - tous les messages montrés à l'utilisateur (toasts)
//   - toutes les erreurs : exceptions, promesses rejetées, console.error et console.warn
//
// Le journal se vide tout seul : toute ligne de plus de 48 heures est effacée (au démarrage,
// à chaque écriture, puis toutes les heures). Il reste sur l'appareil (localStorage) et ne
// part que dans le rapport que l'utilisateur envoie lui-même au support.

import { redactSecrets } from "./redact";

export type ActivityLevel = "action" | "info" | "warn" | "error";

export interface ActivityEntry {
  t: number; // horodatage (ms)
  l: ActivityLevel;
  c: string; // catégorie : ui, appel, sip, message, erreur…
  m: string;
}

const KEY = "pbxphone.activity";
export const ACTIVITY_WINDOW_MS = 48 * 3_600_000;
const MAX_ENTRIES = 4000; // borne de sécurité pour le stockage local (~1 à 2 Mo au pire)
const MAX_MSG = 400;

let entries: ActivityEntry[] = [];
let loaded = false;
let flushTimer: number | undefined;
const lastSeen = new Map<string, number>(); // anti-rafale : même message répété

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (Array.isArray(raw)) entries = raw.filter((e): e is ActivityEntry => !!e && typeof (e as ActivityEntry).t === "number");
  } catch {
    entries = [];
  }
  prune();
}

/** Efface ce qui a plus de 48 heures (et l'excédent, du plus ancien au plus récent). */
function prune() {
  const limit = Date.now() - ACTIVITY_WINDOW_MS;
  const start = entries.findIndex((e) => e.t >= limit);
  entries = start === -1 ? [] : entries.slice(start);
  if (entries.length > MAX_ENTRIES) entries = entries.slice(entries.length - MAX_ENTRIES);
}

function flush() {
  window.clearTimeout(flushTimer);
  flushTimer = undefined;
  prune();
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    // Stockage plein : on garde la moitié la plus récente et on réessaie une fois
    entries = entries.slice(Math.floor(entries.length / 2));
    try {
      localStorage.setItem(KEY, JSON.stringify(entries));
    } catch {
      /* stockage indisponible : le journal reste en mémoire pour cette session */
    }
  }
}

const scheduleFlush = () => {
  if (flushTimer === undefined) flushTimer = window.setTimeout(flush, 2000);
};

/** Ajoute une ligne au journal. */
export function logActivity(level: ActivityLevel, category: string, message: string) {
  load();
  // Jamais de secret dans le journal (jetons, QR, codes, mots de passe) : voir ./redact.ts
  const m = redactSecrets(String(message ?? "")).replace(/\s+/g, " ").trim().slice(0, MAX_MSG);
  if (!m) return;
  const now = Date.now();
  const sig = `${level}|${category}|${m}`;
  if (now - (lastSeen.get(sig) ?? 0) < 3000) return; // même ligne en rafale : une seule fois
  lastSeen.set(sig, now);
  if (lastSeen.size > 500) lastSeen.clear();
  entries.push({ t: now, l: level, c: category, m });
  scheduleFlush();
}

export function activityEntries(): ActivityEntry[] {
  load();
  prune();
  return [...entries];
}

export function clearActivity() {
  entries = [];
  flush();
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const LEVEL: Record<ActivityLevel, string> = { action: "ACTION", info: "INFO  ", warn: "AVERT.", error: "ERREUR" };

/** Journal en texte, pour le rapport au support. */
export function activityText(): string {
  const list = activityEntries();
  if (!list.length) return "Aucune activité enregistrée dans les 48 dernières heures.";
  const errors = list.filter((e) => e.l === "error").length;
  const warns = list.filter((e) => e.l === "warn").length;
  return [
    `${list.length} lignes depuis le ${stamp(list[0].t)} · ${errors} erreur(s) · ${warns} avertissement(s)`,
    "",
    ...list.map((e) => `[${stamp(e.t)}] ${LEVEL[e.l]} ${e.c.padEnd(8)} ${e.m}`),
  ].join("\n");
}

// ------------------------------------------------------------------ capture automatique

/** Nom lisible d'un élément touché : libellé, infobulle ou texte du bouton (jamais une saisie). */
function describe(el: Element): string {
  const h = el as HTMLElement;
  const label =
    h.getAttribute("aria-label") ||
    h.dataset.view ||
    h.dataset.goto ||
    h.textContent?.replace(/\s+/g, " ").trim() ||
    h.getAttribute("title") ||
    "";
  const id = h.id ? `#${h.id}` : "";
  return `${label.slice(0, 60)}${id ? ` (${id})` : ""}`.trim() || h.tagName.toLowerCase();
}

const fmtArg = (a: unknown): string => {
  if (a instanceof Error) return `${a.name}: ${a.message}`;
  if (typeof a === "string") return a;
  try {
    return JSON.stringify(a);
  } catch {
    return String(a);
  }
};

export function initActivityLog() {
  load();
  flush(); // purge immédiate des lignes de plus de 48 h
  window.setInterval(flush, 3_600_000); // l'app reste ouverte des jours
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flush();
  });

  logActivity("info", "app", `Démarrage · ${navigator.userAgent}`);

  // Boutons, onglets, liens touchés
  document.addEventListener(
    "click",
    (e) => {
      const target = (e.target as Element | null)?.closest?.("button, a, [role='button'], [data-view], [data-goto]");
      // Touches du clavier et DTMF : pas une ligne par chiffre (le numéro appelé figure dans « appel »)
      if (target && !target.closest("#keypad, #dtmf-pad, .dtmf")) logActivity("action", "ui", `Clic : ${describe(target)}`);
    },
    true,
  );

  // Réglages changés : cases, listes, curseurs (jamais la valeur d'un champ texte ou mot de passe)
  document.addEventListener(
    "change",
    (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement | null;
      if (!t) return;
      const name = t.id || t.getAttribute("name") || t.closest("label")?.textContent?.trim().slice(0, 40) || t.tagName;
      if (t instanceof HTMLInputElement && (t.type === "checkbox" || t.type === "radio"))
        logActivity("action", "réglage", `${name} : ${t.checked ? "activé" : "désactivé"}`);
      else if (t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && t.type === "range"))
        logActivity("action", "réglage", `${name} : ${t.value}`);
      else logActivity("action", "réglage", `${name} modifié`);
    },
    true,
  );

  // Erreurs JavaScript
  window.addEventListener("error", (e) => logActivity("error", "erreur", e.message || String(e.error)));
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as Error | string | undefined;
    logActivity("error", "erreur", `Promesse rejetée : ${typeof r === "string" ? r : (r?.message ?? "inconnue")}`);
  });

  // console.error / console.warn (SIP.js, WebRTC, notre code) : copiés dans le journal
  for (const level of ["error", "warn"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      logActivity(level, "console", args.map(fmtArg).join(" "));
      orig(...args);
    };
  }
}
