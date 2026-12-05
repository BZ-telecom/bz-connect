// Compte géré : signal rapide du serveur de provisioning (GET /devices/{id}/events, flux SSE).
//
// Le flux n'est qu'un INDICE : « event: revision » dit qu'une nouvelle publication existe, il ne
// la transporte pas et ne prouve rien. À chaque indice (et à chaque reconnexion), l'app refait une
// synchronisation complète (force-sync + 7 XML vérifiés). Le sondage de 60 à 300 s reste actif.
//
// - fetch en streaming avec le jeton en en-tête (EventSource ne sait pas envoyer Authorization) ;
// - flux borné par le serveur (~240 s) : on se reconnecte, avec un délai croissant en cas d'erreur ;
// - 429 : on respecte Retry-After ; 401/403 : on arrête et on laisse la synchronisation trancher ;
// - app masquée : flux coupé (batterie), repris au retour avec une synchronisation complète.
// Pas d'import : la page fournit fetch, le jeton et les rappels (module testable seul).

export interface ManagedEventsOptions {
  /** …/api/v1, sans barre finale */
  api: string;
  deviceId: string;
  /** Jeton d'accès valide (rotation sérialisée côté managed.ts) */
  token: () => Promise<string>;
  /** Indice : une révision est publiée (à vérifier par une synchronisation complète) */
  onRevision: (revision: number) => void;
  /** Flux ouvert (ou rouvert) : refaire une lecture complète, des indices ont pu être manqués */
  onConnected?: () => void;
  /** Session refusée (401/403) ou « event: revoked » : la synchronisation décidera (sessionLost) */
  onRefused: (why: "revoked" | "unauthorized") => void;
  fetchImpl?: typeof fetch;
  /** Visibilité de la page (true = visible) ; absent = toujours visible */
  visible?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

const MAX_BUFFER = 64 * 1024;
const MAX_BACKOFF_MS = 120_000;

/** Lit un flux SSE découpé n'importe où (UTF-8 et lignes coupées entre deux paquets). */
export function createSseParser(onEvent: (event: string, data: string) => void) {
  let buffer = "";
  let event = "";
  let data: string[] = [];
  return (chunk: string) => {
    buffer += chunk;
    if (buffer.length > MAX_BUFFER) throw new Error("Flux d'événements trop volumineux");
    for (;;) {
      const m = /\r\n|\r|\n/.exec(buffer);
      // Un \r en fin de paquet peut être suivi d'un \n au paquet suivant : on attend
      if (!m || (m[0] === "\r" && m.index === buffer.length - 1)) break;
      const line = buffer.slice(0, m.index);
      buffer = buffer.slice(m.index + m[0].length);
      if (line === "") {
        if (data.length) onEvent(event || "message", data.join("\n"));
        event = "";
        data = [];
        continue;
      }
      if (line.startsWith(":")) continue; // commentaire (keepalive)
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") event = value;
      else if (field === "data") data.push(value);
      if (data.join("\n").length > MAX_BUFFER) throw new Error("Événement trop volumineux");
    }
  };
}

/** Ouvre le flux et le garde ouvert (stop, pause, resume). */
export function startManagedEvents(o: ManagedEventsOptions) {
  const doFetch = o.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const visible = o.visible ?? (() => true);
  let stopped = false;
  let ctrl: AbortController | undefined;
  let timer: unknown;
  let failures = 0;

  const schedule = (ms: number) => {
    if (stopped) return;
    clearTimer(timer);
    timer = setTimer(() => void connect(), ms);
  };
  const backoff = () => {
    failures++;
    const base = Math.min(MAX_BACKOFF_MS, 2000 * 2 ** Math.min(failures - 1, 6));
    schedule(base / 2 + Math.random() * (base / 2));
  };
  const stop = () => {
    stopped = true;
    clearTimer(timer);
    ctrl?.abort();
  };

  async function connect() {
    if (stopped) return;
    if (!visible()) return; // repris par resume() au retour de la page
    ctrl?.abort();
    const mine = (ctrl = new AbortController());
    let opened = 0;
    try {
      const token = await o.token();
      if (stopped || mine.signal.aborted) return;
      const res = await doFetch(`${o.api}/devices/${o.deviceId}/events`, {
        method: "GET",
        headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` },
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: mine.signal,
      });
      if (res.status === 401 || res.status === 403) {
        stop();
        o.onRefused("unauthorized");
        return;
      }
      if (res.status === 429) {
        const after = Number(res.headers.get("Retry-After"));
        failures++;
        schedule(Number.isFinite(after) && after > 0 ? Math.min(after, 3600) * 1000 : 60_000);
        return;
      }
      const type = (res.headers.get("Content-Type") ?? "").split(";", 1)[0].trim().toLowerCase();
      if (!res.ok || type !== "text/event-stream" || !res.body) return backoff();
      opened = Date.now();
      o.onConnected?.();
      const reader = res.body.getReader();
      mine.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), { once: true });
      const decoder = new TextDecoder();
      let revoked = false;
      const parse = createSseParser((event, data) => {
        if (event === "revoked") revoked = true;
        else if (event === "revision") {
          try {
            const n = (JSON.parse(data) as { revision?: unknown }).revision;
            if (typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 2147483647) o.onRevision(n);
          } catch {
            /* indice mal formé : ignoré (le sondage rattrape) */
          }
        }
      });
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parse(decoder.decode(value, { stream: true }));
        if (revoked) {
          stop();
          o.onRefused("revoked");
          return;
        }
      }
      if (mine.signal.aborted) return; // pause ou arrêt
      // Fin normale du flux (borné à ~240 s par le serveur) : on se reconnecte vite
      if (Date.now() - opened > 30_000) failures = 0;
      if (failures === 0) schedule(1000);
      else backoff();
    } catch {
      if (stopped || mine.signal.aborted) return;
      if (opened && Date.now() - opened > 30_000) failures = 0;
      backoff();
    }
  }

  void connect();
  return {
    stop,
    /** Page masquée : couper le flux sans l'arrêter définitivement */
    pause() {
      clearTimer(timer);
      ctrl?.abort();
    },
    /** Retour de la page au premier plan : rouvrir le flux (la page refait une synchro complète) */
    resume() {
      if (stopped) return;
      failures = 0;
      schedule(0);
    },
  };
}

export type ManagedEventsHandle = ReturnType<typeof startManagedEvents>;
