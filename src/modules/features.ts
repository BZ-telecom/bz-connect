// Droits par fonction (« features »).
//
// La liste reprend exactement celle du serveur de provisioning BZ Connect
// (prov_bzconnect, packages/shared : FEATURES) pour que features.xml / permissions.xml
// puissent être appliqués tels quels plus tard.
//
// Les appels restent gouvernés par le PBX : les droits de provisioning géré
// ne désactivent pas les fonctions d'appel locales. Les autres droits restent appliqués.

export const FEATURES = [
  "incomingCalls",
  "outgoingCalls",
  "sms",
  "mms",
  "parking",
  "transfer",
  "conference",
  "blf",
  "contacts",
  "cdr",
  "queueReports",
  "recording",
  "voicemail",
] as const;

export type Feature = (typeof FEATURES)[number];
export type FeatureFlags = Record<Feature, boolean>;

/** D'où viennent les droits en vigueur */
export type FeatureSource = "default" | "provisioning" | "test";

const ALL_ON = Object.fromEntries(FEATURES.map((f) => [f, true])) as FeatureFlags;

// Réglage de test, sans serveur : dans la console du navigateur,
//   localStorage.setItem("pbxphone.features", '{"parking":false,"sms":false}')
// puis recharger. localStorage.removeItem("pbxphone.features") pour revenir à tout activé.
const TEST_KEY = "pbxphone.features";

let current: FeatureFlags = { ...ALL_ON };
let source: FeatureSource = "default";
const listeners = new Set<() => void>();

const isFeature = (k: string): k is Feature => (FEATURES as readonly string[]).includes(k);

/** Ne garde que les droits connus avec une valeur booléenne (le reste est ignoré). */
function sanitize(input: unknown): Partial<FeatureFlags> {
  const out: Partial<FeatureFlags> = {};
  if (!input || typeof input !== "object") return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (isFeature(k) && typeof v === "boolean") out[k] = v;
  }
  return out;
}

function readTestOverride(): Partial<FeatureFlags> | undefined {
  try {
    const raw = localStorage.getItem(TEST_KEY);
    return raw ? sanitize(JSON.parse(raw)) : undefined;
  } catch {
    return undefined;
  }
}

const override = readTestOverride();
if (override) {
  current = { ...ALL_ON, ...override };
  source = "test";
}

export const isEnabled = (f: Feature) => current[f] !== false;

export const featureSource = () => source;

/** Copie des droits en vigueur (diagnostic, rapport au support) */
export const currentFeatures = (): FeatureFlags => ({ ...current });

/**
 * Remplace les droits en vigueur. Les droits absents de `flags` restent activés.
 * `null` revient à tout activé.
 */
export function setFeatures(flags: Partial<FeatureFlags> | null, from: FeatureSource = "provisioning") {
  const next = flags ? { ...ALL_ON, ...sanitize(flags) } : { ...ALL_ON };
  if (from === "provisioning") {
    next.incomingCalls = true;
    next.outgoingCalls = true;
  }
  const changed = FEATURES.some((f) => next[f] !== current[f]);
  current = next;
  source = flags ? from : "default";
  if (changed) listeners.forEach((cb) => cb());
}

export function onFeaturesChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
