// Sonneries, tonalité de retour d'appel et bips DTMF générés avec Web Audio (aucun fichier audio).
// Les sonneries sont synthétisées : légères, libres de droits, identiques sur tous les appareils.

let ctx: AudioContext | undefined;
let master: GainNode | undefined;

/** À appeler lors d'un geste utilisateur : les navigateurs bloquent l'audio sinon. */
export function unlockAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
}

type Wave = OscillatorType;

/**
 * Joue une note.
 * - flat : volume constant (tonalités téléphoniques)
 * - pluck : attaque rapide puis décroissance (marimba, carillon)
 */
function note(
  freqs: number[],
  start: number,
  dur: number,
  {
    gain = 0.12,
    wave = "sine" as Wave,
    shape = "flat" as "flat" | "pluck",
    out = master as AudioNode | undefined,
  } = {},
) {
  if (!ctx || !out) return;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, start);
  g.gain.linearRampToValueAtTime(gain, start + 0.008);
  if (shape === "pluck") {
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  } else {
    g.gain.setValueAtTime(gain, start + Math.max(0.01, dur - 0.02));
    g.gain.linearRampToValueAtTime(0.0001, start + dur);
  }
  g.connect(out);
  for (const f of freqs) {
    const o = ctx.createOscillator();
    o.type = wave;
    o.frequency.value = f;
    o.connect(g);
    o.start(start);
    o.stop(start + dur + 0.02);
  }
}

// ------------------------------------------------------------------ sonneries

interface Ringtone {
  id: string;
  label: string;
  description: string;
  periodMs: number;
  /** Joue un cycle à partir de l'instant t (secondes AudioContext). */
  play(t: number): void;
  /** Motif de vibration pour un cycle (ms) */
  vibrate: number[];
}

const C5 = 523.25,
  E5 = 659.25,
  G5 = 783.99,
  A5 = 880,
  C6 = 1046.5,
  D6 = 1174.66,
  E6 = 1318.5;

export const RINGTONES: Ringtone[] = [
  {
    id: "classique",
    label: "Classique",
    description: "Trille électronique de poste de bureau",
    periodMs: 3000,
    play: (t) => {
      for (let i = 0; i < 10; i++) note([1300, 1650], t + i * 0.1, 0.05, { gain: 0.14 });
    },
    vibrate: [1000, 2000],
  },
  {
    id: "bureau",
    label: "Bureau",
    description: "Double sonnerie traditionnelle",
    periodMs: 3000,
    play: (t) => {
      note([440, 480], t, 0.4, { gain: 0.12 });
      note([440, 480], t + 0.6, 0.4, { gain: 0.12 });
    },
    vibrate: [400, 200, 400, 2000],
  },
  {
    id: "moderne",
    label: "Moderne",
    description: "Arpège montant, clair et discret",
    periodMs: 2400,
    play: (t) => {
      [C5, E5, G5, C6, G5, C6].forEach((f, i) => note([f], t + i * 0.13, 0.45, { gain: 0.16, shape: "pluck" }));
    },
    vibrate: [250, 100, 250, 1800],
  },
  {
    id: "marimba",
    label: "Marimba",
    description: "Petite mélodie boisée",
    periodMs: 2600,
    play: (t) => {
      [E6, D6, A5, G5, A5, D6, E6].forEach((f, i) =>
        note([f, f * 2], t + i * 0.17, 0.35, { gain: 0.12, wave: "triangle", shape: "pluck" }),
      );
    },
    vibrate: [150, 100, 150, 100, 150, 2000],
  },
  {
    id: "doux",
    label: "Doux",
    description: "Carillon calme, pour les bureaux silencieux",
    periodMs: 3200,
    play: (t) => {
      note([A5], t, 1.6, { gain: 0.14, shape: "pluck" });
      note([E6], t + 0.35, 1.6, { gain: 0.11, shape: "pluck" });
      note([C6], t + 0.7, 1.8, { gain: 0.09, shape: "pluck" });
    },
    vibrate: [600, 2600],
  },
  {
    id: "retro",
    label: "Rétro",
    description: "Cloche de téléphone à cadran",
    periodMs: 3200,
    play: (t) => {
      // Le marteau frappe deux timbres environ 25 fois par seconde
      for (let i = 0; i < 26; i++)
        note([i % 2 ? 1180 : 980, i % 2 ? 2360 : 1960], t + i * 0.04, 0.035, { gain: 0.1, wave: "square" });
      for (let i = 0; i < 26; i++)
        note([i % 2 ? 1180 : 980, i % 2 ? 2360 : 1960], t + 1.3 + i * 0.04, 0.035, { gain: 0.1, wave: "square" });
    },
    vibrate: [1000, 300, 1000, 900],
  },
  {
    id: "vibreur",
    label: "Vibreur seulement",
    description: "Aucun son (vibration sur les téléphones compatibles)",
    periodMs: 2000,
    play: () => {},
    vibrate: [800, 1200],
  },
];

export const DEFAULT_RINGTONE = "classique";

const findRingtone = (id: string) => RINGTONES.find((r) => r.id === id) ?? RINGTONES[0];

// Préférences appliquées par le profil
let ringtoneId = DEFAULT_RINGTONE;
let ringVolume = 0.8; // 0 … 1
let ringVibrate = true;

export function setRingtonePrefs(p: { ringtone?: string; volume?: number; vibrate?: boolean }) {
  if (p.ringtone) ringtoneId = findRingtone(p.ringtone).id;
  if (p.volume !== undefined) ringVolume = Math.min(1, Math.max(0, p.volume));
  if (p.vibrate !== undefined) ringVibrate = p.vibrate;
}

// ------------------------------------------------------------------ sortie audio
// Ordinateur : la sonnerie peut sortir sur un autre périphérique que l'appel (ex. haut-parleurs
// du PC pendant qu'on porte un casque). AudioContext.setSinkId : Chrome / Edge / Electron.

let ringerSink = "";
let speakerSink = "";
let currentSink: string | undefined;

export function setToneDevices(d: { ringer?: string; speaker?: string; ringAlso?: string }) {
  if (d.ringer !== undefined) ringerSink = d.ringer;
  if (d.speaker !== undefined) speakerSink = d.speaker;
  if (d.ringAlso !== undefined) ringAlso = d.ringAlso;
}

// « Sonner aussi sur » : la sonnerie joue en même temps sur une 2e sortie (ex. haut-parleurs du PC
// pendant qu'on porte un casque), avec un 2e AudioContext. Chrome / Edge / Electron.
let ringAlso = ""; // identifiant du périphérique ; vide = non
let ctx2: AudioContext | undefined;
let master2: GainNode | undefined;
let sink2: string | undefined;

function secondOutput(): boolean {
  if (!ringAlso || (ringAlso === "default" ? "" : ringAlso) === ringerSink) return false;
  const C = window.AudioContext as (typeof AudioContext & { prototype: { setSinkId?: unknown } }) | undefined;
  if (!C || !("setSinkId" in C.prototype)) return false;
  if (!ctx2) {
    ctx2 = new C();
    master2 = ctx2.createGain();
    master2.connect(ctx2.destination);
  }
  const c2 = ctx2 as AudioContext & { setSinkId?: (id: string) => Promise<void> };
  if (sink2 !== ringAlso) {
    sink2 = ringAlso;
    // "default" : sortie par défaut du système
    void c2.setSinkId?.(ringAlso === "default" ? "" : ringAlso).catch(() => (sink2 = undefined));
  }
  if (ctx2.state === "suspended") void ctx2.resume();
  return true;
}

/** Joue un motif sur la 2e sortie : note() utilise ctx / master au moment de l'appel. */
function playOnSecond(play: (t: number) => void, volume: number) {
  if (!ctx2 || !master2) return;
  const [c, m] = [ctx, master];
  ctx = ctx2;
  master = master2;
  try {
    master2.gain.cancelScheduledValues(ctx2.currentTime);
    master2.gain.setValueAtTime(volume, ctx2.currentTime);
    play(ctx2.currentTime + 0.02);
  } finally {
    ctx = c;
    master = m;
  }
}

function useSink(id: string) {
  const c = ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | undefined;
  if (!c?.setSinkId || currentSink === id) return;
  currentSink = id;
  void c.setSinkId(id).catch(() => {
    currentSink = undefined;
  });
}

// ------------------------------------------------------------------ lecture

let loop: number | undefined;
let previewTimer: number | undefined;

function startLoop(pattern: () => void, periodMs: number, volume = 1) {
  stopTones();
  unlockAudio();
  master!.gain.setValueAtTime(volume, ctx!.currentTime);
  pattern();
  loop = window.setInterval(pattern, periodMs);
}

function vibrate(pattern: number[] | 0) {
  try {
    if (ringVibrate || pattern === 0) navigator.vibrate?.(pattern);
  } catch {
    /* non disponible */
  }
}

/** Sonnerie d'appel entrant (celle choisie dans le profil). */
export function startRingtone() {
  const r = findRingtone(ringtoneId);
  unlockAudio();
  useSink(ringerSink);
  const also = secondOutput();
  startLoop(
    () => {
      r.play(ctx!.currentTime + 0.02);
      if (also) playOnSecond((t) => r.play(t), ringVolume);
      vibrate(r.vibrate);
    },
    r.periodMs,
    ringVolume,
  );
}

/** Écoute d'une sonnerie dans les réglages (deux cycles maximum). */
export function previewRingtone(id: string, volume = ringVolume) {
  const r = findRingtone(id);
  unlockAudio();
  useSink(ringerSink);
  startLoop(
    () => {
      r.play(ctx!.currentTime + 0.02);
      vibrate(r.vibrate);
    },
    r.periodMs,
    volume,
  );
  previewTimer = window.setTimeout(stopTones, r.periodMs * 2 - 200);
}

/** Bip de double appel : un 2e appel arrive pendant la communication. */
export function startWaitingTone() {
  unlockAudio();
  useSink(speakerSink);
  startLoop(() => {
    const t = ctx!.currentTime;
    note([440], t, 0.18, { gain: 0.07 });
    note([440], t + 0.3, 0.18, { gain: 0.07 });
  }, 4000);
}

/** Tonalité de retour d'appel (Amérique du Nord : 440+480 Hz, 2 s / 4 s). */
export function startRingback() {
  unlockAudio();
  useSink(speakerSink);
  startLoop(() => note([440, 480], ctx!.currentTime, 2, { gain: 0.08 }), 6000);
}

export function stopTones() {
  window.clearInterval(loop);
  window.clearTimeout(previewTimer);
  loop = undefined;
  for (const [c, m] of [
    [ctx, master],
    [ctx2, master2],
  ] as const)
    if (c && m) {
      // Coupe net les notes déjà programmées
      m.gain.cancelScheduledValues(c.currentTime);
      m.gain.setValueAtTime(0, c.currentTime);
    }
  vibrate(0);
}

const DTMF: Record<string, [number, number]> = {
  "1": [697, 1209],
  "2": [697, 1336],
  "3": [697, 1477],
  "4": [770, 1209],
  "5": [770, 1336],
  "6": [770, 1477],
  "7": [852, 1209],
  "8": [852, 1336],
  "9": [852, 1477],
  "*": [941, 1209],
  "0": [941, 1336],
  "#": [941, 1477],
};

/** Bip local quand on appuie sur une touche (indépendant du volume de sonnerie). */
export function dtmfFeedback(key: string) {
  const f = DTMF[key];
  if (!f) return;
  unlockAudio();
  if (loop === undefined) {
    useSink(speakerSink);
    master!.gain.setValueAtTime(1, ctx!.currentTime);
  }
  note(f, ctx!.currentTime, 0.12, { gain: 0.06 });
}
