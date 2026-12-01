// Préférences propres à l'appareil (indépendantes du compte) : thème, langue, audio.

export type Theme = "dark" | "light" | "auto";
export type Lang = "auto" | "fr" | "en";

export interface AudioPrefs {
  micId: string; // "" = périphérique par défaut
  speakerId: string; // sortie de l'appel
  ringerId: string; // sortie de la sonnerie (ex. haut-parleurs du PC pendant qu'on porte un casque)
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
}

export type HistoryDays = 7 | 14 | 30;

export interface Prefs {
  theme: Theme;
  lang: Lang;
  audio: AudioPrefs;
  /** Indicatif ajouté devant les numéros à 7 chiffres (ex. « 418 ») ; vide = aucun */
  areaCode: string;
  /** Sonner aussi sur cette sortie (ex. haut-parleurs du PC, en plus du casque) ; vide = non */
  ringAlso: string;
  /** Historique des appels effacé automatiquement après ce nombre de jours */
  historyDays: HistoryDays;
  /** Ordinateur : section des touches programmables masquée */
  keysHidden: boolean;
  /** Touches programmables (BLF) activées par l'utilisateur (Réglages → Mon poste) */
  keysEnabled: boolean;
}

const KEY = "pbxphone.prefs";

export const defaultPrefs = (): Prefs => ({
  theme: "dark",
  lang: "auto",
  areaCode: "",
  ringAlso: "",
  historyDays: 30,
  keysHidden: false,
  keysEnabled: false, // désactivées par défaut : l'utilisateur les active dans Réglages → Mon poste
  audio: {
    micId: "",
    speakerId: "",
    ringerId: "",
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
});

export function loadPrefs(): Prefs {
  const d = defaultPrefs();
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>;
    return { ...d, ...p, audio: { ...d.audio, ...(p.audio ?? {}) } };
  } catch {
    return d;
  }
}

export function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* stockage indisponible */
  }
}

/** Contraintes du micro selon les réglages audio. */
export function micConstraints(a: AudioPrefs): MediaTrackConstraints {
  return {
    ...(a.micId ? { deviceId: { exact: a.micId } } : {}),
    echoCancellation: a.echoCancellation,
    noiseSuppression: a.noiseSuppression,
    autoGainControl: a.autoGainControl,
  };
}

/** Thème réellement appliqué (« auto » suit le système). */
export function effectiveTheme(t: Theme): "dark" | "light" {
  if (t !== "auto") return t;
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Langue réellement appliquée (« auto » suit le système). */
export function effectiveLang(l: Lang): "fr" | "en" {
  if (l !== "auto") return l;
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const x of langs) {
    const c = x.toLowerCase().slice(0, 2);
    if (c === "fr") return "fr";
    if (c === "en") return "en";
  }
  return "fr";
}

/** Numéro à 7 chiffres (« 666-6663 ») : on ajoute l'indicatif régional choisi (« 418 6666663 »). */
export function withAreaCode(number: string, areaCode: string): string {
  const digits = number.replace(/[\s().\-]/g, "");
  // +1 suivi d'un numéro nord-américain (appels reçus, liens tel:) : composer sans le +1
  if (/^\+1\d{10}$/.test(digits)) return digits.slice(2);
  return /^\d{3}$/.test(areaCode) && /^\d{7}$/.test(digits) ? areaCode + digits : number;
}
