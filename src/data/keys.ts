// Touches programmables (comme les touches BLF / DSS d'un téléphone de bureau).
//
// Chaque compte a ses propres touches (les postes d'un PBX n'ont pas de sens sur un autre).
// Le nombre de touches est limité par la marque : 48 pour BZ Connect, illimité pour BZ Queue
// (BRAND.maxKeys dans src/config/brand.ts).

import { BRAND } from "../config/brand";
import { isEnabled } from "../modules/features";
import { loadPrefs } from "./prefs";
import { activeAccountId } from "./settings";

/**
 * - contact : un poste interne (voyant BLF, interception) ou un numéro externe (numéro abrégé)
 * - park    : une place de parcage (voyant rouge quand un appel attend)
 * - func    : un code * du PBX (renvoi de nuit, ne pas déranger…)
 */
export type KeyType = "contact" | "park" | "func";

export interface ProgKey {
  type: KeyType;
  label: string;
  number: string;
  /** Contact : poste du PBX, avec voyant BLF. Faux : numéro externe, sans voyant. */
  internal: boolean;
  /** Poste interne qui sonne : toucher la touche intercepte l'appel (préfixe ** + poste) */
  pickup: boolean;
}

/** Une case par touche ; null = touche vide */
export type KeySlots = (ProgKey | null)[];

const keyFor = () => `pbxphone.keys.${activeAccountId() ?? "default"}`;

export const maxKeys = (): number => BRAND.maxKeys;

/** Touches affichées : permises par le provisioning (droit « blf ») et activées dans Réglages */
export const keysActive = () => isEnabled("blf") && loadPrefs().keysEnabled === true;

/** Un numéro court (2 à 6 chiffres) ressemble à un poste du PBX */
export const looksInternal = (n: string) => /^\d{2,6}$/.test(n.trim());

/**
 * Nombre de cases affichées : jusqu'à la dernière touche programmée, plus une case vide pour en
 * ajouter une (sans dépasser le maximum). En mode modification (all), toutes les cases permises.
 */
export function slotCount(slots: KeySlots, all = false): number {
  const max = maxKeys();
  if (all && Number.isFinite(max)) return max;
  let last = slots.length;
  while (last > 0 && !slots[last - 1]) last--;
  return Math.min(last + 1, max);
}

function clean(k: unknown): ProgKey | null {
  if (!k || typeof k !== "object") return null;
  const o = k as Partial<ProgKey>;
  const number = String(o.number ?? "").trim();
  if (!number) return null;
  const type: KeyType = o.type === "park" || o.type === "func" ? o.type : "contact";
  return {
    type,
    label: String(o.label ?? "").trim() || number,
    number,
    internal: type === "contact" ? !!o.internal : false,
    pickup: type === "contact" && !!o.internal && o.pickup !== false,
  };
}

export function loadKeys(): KeySlots {
  let raw: unknown[] = [];
  try {
    raw = JSON.parse(localStorage.getItem(keyFor()) ?? "[]") as unknown[];
  } catch {
    /* illisible : aucune touche */
  }
  const slots = (Array.isArray(raw) ? raw : []).map(clean);
  const max = maxKeys();
  return Number.isFinite(max) ? slots.slice(0, max) : slots;
}

function saveKeys(slots: KeySlots) {
  let end = slots.length;
  while (end > 0 && !slots[end - 1]) end--;
  try {
    localStorage.setItem(keyFor(), JSON.stringify(slots.slice(0, end)));
  } catch {
    /* stockage indisponible */
  }
}

export function setKey(index: number, key: ProgKey | null) {
  const max = maxKeys();
  if (index < 0 || (Number.isFinite(max) && index >= max)) return;
  const slots = loadKeys();
  while (slots.length <= index) slots.push(null);
  slots[index] = key ? clean(key) : null;
  saveKeys(slots);
}

/** Déplace une touche (glisser-déposer) : échange avec la case d'arrivée, vide ou non */
export function moveKey(from: number, to: number) {
  const max = maxKeys();
  if (from === to || from < 0 || to < 0 || (Number.isFinite(max) && (from >= max || to >= max))) return;
  const slots = loadKeys();
  while (slots.length <= Math.max(from, to)) slots.push(null);
  [slots[from], slots[to]] = [slots[to], slots[from]];
  saveKeys(slots);
}

/** Remplace toutes les touches (configuration reçue du Compte géré) */
export function replaceKeys(slots: KeySlots) {
  saveKeys(slots.slice(0, Number.isFinite(maxKeys()) ? maxKeys() : slots.length).map((k) => (k ? clean(k) : null)));
}

export const usedKeys = (slots: KeySlots) => slots.filter(Boolean).length;

/** Numéros dont il faut suivre le voyant : postes internes et places de parcage */
export function keyBlfTargets(): string[] {
  return loadKeys()
    .filter((k): k is ProgKey => !!k && ((k.type === "contact" && k.internal) || (k.type === "park" && isEnabled("parking"))))
    .map((k) => k.number);
}
