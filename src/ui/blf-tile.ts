// Tuile des touches BLF et des places de parking (même style) :
//   [initiale + pastille d'état]  Nom  poste
//                                 État en mots · durée
// La durée (en appel, sonne, appel parqué) est comptée depuis le changement de voyant,
// et mise à jour chaque seconde sans reconstruire les tuiles (pas de clignotement au survol).

import { t } from "../i18n";
import { el } from "./dom";

/** États dont on affiche la durée */
const TIMED = new Set(["busy", "ringing", "park"]);

// Depuis quand chaque cible (poste, place) est dans son état actuel
const since = new Map<string, { state: string; at: number }>();

function sinceOf(target: string, state: string): number {
  const cur = since.get(target);
  if (cur?.state === state) return cur.at;
  const at = Date.now();
  since.set(target, { state, at });
  return at;
}

const pad = (n: number) => String(n).padStart(2, "0");
function elapsed(at: number): string {
  const s = Math.max(0, Math.floor((Date.now() - at) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export interface TileInfo {
  /** Cible suivie (poste ou place), pour la durée ; vide = pas de durée */
  target?: string;
  /** Couleur et durée : idle, busy, ringing, dnd, away, offline, unknown, park, func, external */
  state: string;
  /** Contenu du rond : initiale, numéro de place… */
  badge: string;
  name: string;
  ext?: string;
  /** État en mots (traduit ici) */
  label: string;
  /** Le libellé est déjà final (numéro, code) : ne pas traduire */
  rawLabel?: boolean;
}

/** Remplit un bouton avec la tuile (classe « pkey ») */
export function fillTile(b: HTMLButtonElement, info: TileInfo) {
  b.dataset.state = info.state;
  const av = el("span", "pkey-av", info.badge);
  av.dataset.noI18n = "";
  const name = el("span", "pkey-name", info.name);
  name.dataset.noI18n = "";
  if (info.ext) {
    const ext = el("span", "pkey-ext", ` ${info.ext}`);
    name.append(ext);
  }
  const base = info.rawLabel || !info.label ? info.label : t(info.label);
  const st = el("span", "pkey-state", base);
  st.dataset.noI18n = "";
  if (info.target && TIMED.has(info.state)) {
    st.dataset.base = base;
    st.dataset.since = String(sinceOf(info.target, info.state));
    st.textContent = base ? `${base} · ${elapsed(Number(st.dataset.since))}` : elapsed(Number(st.dataset.since));
  } else if (info.target) sinceOf(info.target, info.state);
  const text = el("span", "pkey-text");
  text.append(name, st);
  b.replaceChildren(av, text);
  b.title = `${info.name}${info.ext ? ` (${info.ext})` : ""}${base ? ` · ${base}` : ""}`;
  b.setAttribute("aria-label", b.title);
}

/** Première lettre d'un nom (ou « # » pour un numéro) */
export const initialOf = (name: string) => {
  const c = name.trim().charAt(0);
  return /\p{L}/u.test(c) ? c.toUpperCase() : "#";
};

// Durées : mises à jour chaque seconde dans les tuiles affichées
window.setInterval(() => {
  for (const st of document.querySelectorAll<HTMLElement>(".pkey-state[data-since]"))
    st.textContent = st.dataset.base
      ? `${st.dataset.base} · ${elapsed(Number(st.dataset.since))}`
      : elapsed(Number(st.dataset.since));
}, 1000);
