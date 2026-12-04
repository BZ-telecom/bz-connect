// Touches programmables (comme les touches BLF / DSS d'un téléphone de bureau).
//
// Chaque compte a ses propres touches (les postes d'un PBX n'ont pas de sens sur un autre).
// Le nombre de touches est limité par la marque : 48 pour BZ Connect, illimité pour BZ Queue
// (BRAND.maxKeys dans src/config/brand.ts).

import { BRAND } from "../config/brand";
import { isEnabled } from "../modules/features";
import { loadPrefs } from "./prefs";
import { accountKey, activeAccountId, listAccounts, loadSettings, type Settings } from "./settings";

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

// Rangées sous extension@domaine : elles restent sur l'appareil après « Déconnexion » et
// reviennent quand on se reconnecte au même poste (l'identifiant interne du compte, lui, change).
const PREFIX = "pbxphone.keys.";
function keyFor(): string {
  let s: ReturnType<typeof loadSettings>;
  try {
    s = loadSettings();
  } catch {
    /* réglages illisibles : on retombe sur l'identifiant du compte */
  }
  return PREFIX + (s?.username ? accountKey(s) : (activeAccountId() ?? "default"));
}

function readSlots(storageKey: string): unknown[] | undefined {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw === null) return undefined;
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return undefined;
  }
}

/**
 * Anciennes versions : touches rangées sous l'identifiant interne du compte (« a… »), perdues à
 * chaque déconnexion. On les reprend une fois : celles du compte actif, sinon, s'il n'y a qu'un
 * seul compte sur l'appareil, le plus grand jeu de touches orphelin.
 */
function migrateKeys(target: string): unknown[] | undefined {
  try {
    const accounts = listAccounts();
    const id = activeAccountId();
    let found = id ? readSlots(PREFIX + id) : undefined;
    if (!found?.length && accounts.length <= 1) {
      const known = new Set(accounts.map((a) => PREFIX + a.id));
      let best: unknown[] | undefined;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) ?? "";
        if (!/^pbxphone\.keys\.a[0-9a-z]+$/.test(k) || known.has(k)) continue;
        const slots = readSlots(k) ?? [];
        if (slots.filter(Boolean).length > (best?.filter(Boolean).length ?? 0)) best = slots;
      }
      found = best;
    }
    if (found?.length) localStorage.setItem(target, JSON.stringify(found));
    return found;
  } catch {
    return undefined;
  }
}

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

function managedParkSlotAssigned(number: string): boolean {
  try {
    const s = loadSettings();
    if (!s?.managedApi) return true;
    return (s.parkSlots ?? "").split(/[,\s]+/).some((part) => {
      if (part === number) return true;
      const range = /^(\d+)-(\d+)$/.exec(part);
      return !!range && Number(number) >= Number(range[1]) && Number(number) <= Number(range[2]);
    });
  } catch {
    return false; // ne pas afficher une touche de garde sans droits vérifiables
  }
}

export function loadKeys(): KeySlots {
  const key = keyFor();
  const raw = readSlots(key) ?? (key.includes("@") ? migrateKeys(key) : undefined) ?? [];
  // Keep the server's layout intact in storage; denied parking keys are inert and invisible.
  const slots = raw.map((entry) => {
    const k = clean(entry);
    return k?.type === "park" && (!isEnabled("parking") || !managedParkSlotAssigned(k.number)) ? null : k;
  });
  const max = maxKeys();
  return Number.isFinite(max) ? slots.slice(0, max) : slots;
}

function managedKeys(): boolean {
  try {
    return !!loadSettings()?.managedApi;
  } catch {
    return false;
  }
}

function saveKeys(slots: KeySlots, target?: Settings) {
  let end = slots.length;
  while (end > 0 && !slots[end - 1]) end--;
  try {
    localStorage.setItem(target ? PREFIX + accountKey(target) : keyFor(), JSON.stringify(slots.slice(0, end)));
  } catch {
    /* stockage indisponible */
  }
}

export function setKey(index: number, key: ProgKey | null) {
  if (managedKeys()) return;
  const max = maxKeys();
  if (index < 0 || (Number.isFinite(max) && index >= max)) return;
  const slots = loadKeys();
  while (slots.length <= index) slots.push(null);
  slots[index] = key ? clean(key) : null;
  saveKeys(slots);
}

/** Déplace une touche (glisser-déposer) : échange avec la case d'arrivée, vide ou non */
export function moveKey(from: number, to: number) {
  if (managedKeys()) return;
  const max = maxKeys();
  if (from === to || from < 0 || to < 0 || (Number.isFinite(max) && (from >= max || to >= max))) return;
  const slots = loadKeys();
  while (slots.length <= Math.max(from, to)) slots.push(null);
  [slots[from], slots[to]] = [slots[to], slots[from]];
  saveKeys(slots);
}

/** Remplace toutes les touches (configuration reçue du Compte géré) */
export function replaceKeys(slots: KeySlots, target?: Settings) {
  saveKeys(slots.slice(0, Number.isFinite(maxKeys()) ? maxKeys() : slots.length).map((k) => (k ? clean(k) : null)), target);
}

export const usedKeys = (slots: KeySlots) => slots.filter(Boolean).length;

/** Numéros dont il faut suivre le voyant : postes internes et places de parcage */
export function keyBlfTargets(): string[] {
  return loadKeys()
    .filter((k): k is ProgKey => !!k && ((k.type === "contact" && k.internal) || (k.type === "park" && isEnabled("parking"))))
    .map((k) => k.number);
}
