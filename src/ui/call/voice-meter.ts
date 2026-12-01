// Égaliseur de voix de l'écran d'appel : 5 barres blanches dans le rond de l'appel, qui bougent
// avec la voix de la personne au bout du fil.
//
// On écoute le son reçu (le flux branché sur #remote-audio, en WebRTC comme en SIP classique)
// avec un analyseur Web Audio. L'analyseur n'est pas relié aux haut-parleurs : il mesure seulement,
// le son n'est donc pas joué deux fois.
// Sans flux audio lisible (ex. audio natif Android), le rond garde ses initiales ou son « # ».

import { desktop } from "../../platform/runtime";
import { $ } from "../dom";

const BARS = 5;
// Bandes de fréquences de la voix (Hz) ; la bande la plus grave (la plus forte) va au milieu
const BANDS: [number, number][] = [
  [90, 300],
  [300, 700],
  [700, 1300],
  [1300, 2300],
  [2300, 3800],
];
const ORDER = [3, 1, 0, 2, 4]; // barre affichée → bande : forme symétrique, haute au centre
const MIN = 0.18; // hauteur d'une barre au repos

// ── Réglages de sensibilité ────────────────────────────────────────────────
const SENSIBILITE = 0.9;
const MIN_DB = -80;
const MAX_DB = -15;

let wanted = false;
let loop = 0;
let sentLevels = false;
const FRAME_MS = 33; // ~30 images/s ; un minuteur (et non requestAnimationFrame) continue
// quand la fenêtre de bureau est réduite, pour animer la mini-fenêtre d'appel
let ctx: AudioContext | undefined;
let analyser: AnalyserNode | undefined;
let source: MediaStreamAudioSourceNode | undefined;
let stream: MediaStream | null = null;
let data: Uint8Array<ArrayBuffer> | undefined;
const levels = new Array<number>(BARS).fill(0);

const avatar = () => $("#call-avatar");
const bars = () => Array.from(avatar().querySelectorAll<HTMLElement>(".voice-eq i"));

/** Branche l'analyseur sur le flux reçu (il change quand on passe d'un appel à l'autre). */
function follow(next: MediaStream | null) {
  if (next === stream) return;
  source?.disconnect();
  source = undefined;
  stream = next;
  if (!next || !next.getAudioTracks().length) return;
  try {
    ctx ??= new AudioContext();
    if (!analyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.minDecibels = MIN_DB;
      analyser.maxDecibels = MAX_DB;
      analyser.smoothingTimeConstant = 0.6;
      data = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    }
    source = ctx.createMediaStreamSource(next);
    source.connect(analyser);
  } catch {
    source = undefined; // flux illisible : on garde les initiales
  }
}

function tick() {
  const audio = $<HTMLAudioElement>("#remote-audio");
  follow(audio?.srcObject instanceof MediaStream ? audio.srcObject : null);
  const live = !!source && !!analyser && !!ctx && !!data;
  avatar().classList.toggle("eq-on", live);
  if (!live) {
    if (sentLevels) desktop?.miniLevels?.(null);
    sentLevels = false;
    return;
  }
  if (ctx!.state === "suspended") void ctx!.resume();

  analyser!.getByteFrequencyData(data!);
  const hz = ctx!.sampleRate / analyser!.fftSize; // largeur d'une case de fréquence
  const els = bars();
  for (let b = 0; b < BARS; b++) {
    const [lo, hi] = BANDS[ORDER[b]];
    const from = Math.max(1, Math.floor(lo / hz));
    const to = Math.max(from + 1, Math.ceil(hi / hz));
    let sum = 0;
    for (let i = from; i < to; i++) sum += data![i];
    // Gain plus fort pour les aigus, naturellement plus faibles que les graves
    const gain = SENSIBILITE * (1 + ORDER[b] * 0.25);
    const target = Math.min(1, ((sum / (to - from)) / 255) * gain);
    // Monte vite, redescend en douceur
    levels[b] += (target - levels[b]) * (target > levels[b] ? 0.55 : 0.18);
    els[b]?.style.setProperty("transform", `scaleY(${(MIN + (1 - MIN) * levels[b]).toFixed(3)})`);
  }
  // App de bureau : les mêmes barres dans la mini-fenêtre d'appel. Envoyées à chaque image :
  // Electron (backgroundThrottling désactivé) laisse document.hidden à faux même fenêtre réduite,
  // c'est donc electron/main.cjs qui ne les transmet que si la mini-fenêtre est affichée.
  desktop?.miniLevels?.(levels.map((v) => +(MIN + (1 - MIN) * v).toFixed(3)));
  sentLevels = true;
}

/** Active l'égaliseur pendant un appel en cours ; le coupe sinon (libère l'analyseur). */
export function setVoiceMeter(on: boolean) {
  if (on === wanted) return;
  wanted = on;
  if (on) {
    loop = window.setInterval(tick, FRAME_MS);
    return;
  }
  window.clearInterval(loop);
  loop = 0;
  sentLevels = false;
  desktop?.miniLevels?.(null);
  source?.disconnect();
  source = undefined;
  stream = null;
  levels.fill(0);
  avatar().classList.remove("eq-on");
  for (const el of bars()) el.style.removeProperty("transform");
  void ctx?.suspend().catch(() => {});
}
