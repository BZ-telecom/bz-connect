// Enregistrement des appels, sur l'appareil (aucune configuration du PBX nécessaire).
// Les deux voix (micro + correspondant) sont mélangées avec Web Audio puis enregistrées par
// MediaRecorder. Les fichiers sont gardés dans IndexedDB et listés dans l'historique.

export interface Recording {
  id: string;
  at: number;
  number: string;
  name?: string;
  duration: number; // secondes
  mime: string;
  blob: Blob;
}

const DB = "pbxphone-recordings";
const STORE = "recordings";

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = run(d.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export const getRecording = (id: string) => tx<Recording | undefined>("readonly", (s) => s.get(id));
export const deleteRecording = (id: string) => tx("readwrite", (s) => s.delete(id));
export const listRecordings = () => tx<Recording[]>("readonly", (s) => s.getAll());

export const recordingSupported = () => typeof MediaRecorder !== "undefined" && typeof indexedDB !== "undefined";

function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return "";
}

interface Active {
  id: string;
  rec: MediaRecorder;
  ctx: AudioContext;
  chunks: Blob[];
  started: number;
  number: string;
  name?: string;
  done: Promise<void>;
}

const active = new Map<string, Active>(); // par identifiant d'appel

export const isRecording = (callId: string) => active.has(callId);
export const recordingStartedAt = (callId: string) => active.get(callId)?.started;

/** Démarre l'enregistrement d'un appel établi. */
export function startRecording(
  callId: string,
  media: { remote?: MediaStream; local?: MediaStreamTrack },
  who: { number: string; name?: string },
) {
  if (active.has(callId)) return;
  if (!recordingSupported()) throw new Error("Enregistrement non pris en charge sur cet appareil");
  if (!media.remote && !media.local) throw new Error("Aucun son à enregistrer pour l'instant");
  const ctx = new AudioContext();
  const out = ctx.createMediaStreamDestination();
  if (media.remote?.getAudioTracks().length) ctx.createMediaStreamSource(media.remote).connect(out);
  if (media.local) ctx.createMediaStreamSource(new MediaStream([media.local])).connect(out);
  const mime = pickMime();
  const rec = new MediaRecorder(out.stream, mime ? { mimeType: mime } : undefined);
  const a: Active = {
    id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    rec,
    ctx,
    chunks: [],
    started: Date.now(),
    number: who.number,
    name: who.name,
    done: Promise.resolve(),
  };
  rec.ondataavailable = (e) => e.data.size && a.chunks.push(e.data);
  a.done = new Promise((resolve) => {
    rec.onstop = async () => {
      void ctx.close().catch(() => {});
      const blob = new Blob(a.chunks, { type: rec.mimeType || mime || "audio/webm" });
      const r: Recording = {
        id: a.id,
        at: a.started,
        number: a.number,
        name: a.name,
        duration: Math.round((Date.now() - a.started) / 1000),
        mime: blob.type,
        blob,
      };
      try {
        await tx("readwrite", (s) => s.put(r));
      } catch {
        /* stockage plein */
      }
      resolve();
    };
  });
  rec.start(1000);
  active.set(callId, a);
}

/** Arrête l'enregistrement ; renvoie l'identifiant du fichier (enregistré peu après). */
export function stopRecording(callId: string): string | undefined {
  const a = active.get(callId);
  if (!a) return undefined;
  active.delete(callId);
  if (a.rec.state !== "inactive") a.rec.stop();
  return a.id;
}

/** Nom de fichier lisible : appel-5145551234-2026-11-21-1430.webm */
export function recordingFileName(r: Recording) {
  const d = new Date(r.at);
  const p = (n: number) => String(n).padStart(2, "0");
  const ext = r.mime.includes("mp4") ? "m4a" : r.mime.includes("ogg") ? "ogg" : "webm";
  const num = r.number.replace(/[^\w+]/g, "");
  return `appel-${num}-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`;
}
