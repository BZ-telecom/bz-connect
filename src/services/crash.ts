import { activityText } from "./activity";
import { redactSecrets } from "./redact";
// Rapports de plantage et d'erreurs.
// - Erreurs JavaScript (exceptions, promesses rejetées) capturées automatiquement
// - Plantages natifs Android (enregistrés au plantage, remontés au lancement suivant)
// Chaque rapport est gardé sur l'appareil (écran Diagnostic) et envoyé à la passerelle
// (route /v1/report) quand elle est configurée, pour que BZ Télécom en soit informé.

export interface CrashReport {
  at: number;
  kind: "js" | "promise" | "native";
  message: string;
  stack?: string;
}

export interface CrashContext {
  pushUrl: string;
  pushToken: string;
  ext: string;
  domain: string;
  version: string;
  platform: string;
}

const KEY = "pbxphone.crashes";
const MAX = 30;
let getCtx: () => CrashContext | undefined = () => undefined;
const recent = new Map<string, number>(); // anti-doublons

// Erreurs sans intérêt (navigateur, extensions, médias interrompus)
const IGNORED = [/ResizeObserver loop/i, /The play\(\) request was interrupted/i, /AbortError/i, /^Script error\.?$/i];

/** Erreurs des 48 dernières heures (les plus anciennes sont oubliées, comme le journal d'activité) */
export function listCrashes(): CrashReport[] {
  try {
    const limit = Date.now() - 48 * 3_600_000;
    return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as CrashReport[]).filter((r) => r.at >= limit);
  } catch {
    return [];
  }
}

export function clearCrashes() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function recordCrash(r: Omit<CrashReport, "at"> & { at?: number }) {
  const message = redactSecrets(r.message || "Erreur inconnue").slice(0, 500);
  if (IGNORED.some((re) => re.test(message))) return;
  const sig = `${r.kind}:${message}`;
  const now = Date.now();
  if (now - (recent.get(sig) ?? 0) < 60_000) return; // même erreur répétée : une fois par minute
  recent.set(sig, now);

  const report: CrashReport = { at: r.at ?? now, kind: r.kind, message, stack: r.stack ? redactSecrets(r.stack).slice(0, 4000) : undefined };
  const list = [report, ...listCrashes()].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
  void send(report);
}

async function send(report: CrashReport) {
  const c = getCtx();
  if (!c?.pushUrl || !c.pushToken) return;
  try {
    await fetch(`${c.pushUrl}/v1/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ext: c.ext,
        domain: c.domain,
        auth: c.pushToken,
        report: { ...report, version: c.version, platform: c.platform, userAgent: navigator.userAgent },
      }),
      keepalive: true,
    });
  } catch {
    /* hors ligne : le rapport reste visible dans Diagnostic */
  }
}

export function initCrashReporting(ctx: () => CrashContext | undefined) {
  getCtx = ctx;
  window.addEventListener("error", (e) => {
    recordCrash({ kind: "js", message: e.message || String(e.error), stack: (e.error as Error | undefined)?.stack });
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as Error | string | undefined;
    recordCrash({
      kind: "promise",
      message: typeof r === "string" ? r : (r?.message ?? "Promesse rejetée"),
      stack: typeof r === "string" ? undefined : r?.stack,
    });
  });
}

/** Texte à copier pour le support */
export function crashReportText(header: string) {
  const lines = listCrashes().map(
    (r) => `[${new Date(r.at).toLocaleString("fr-CA")}] (${r.kind}) ${r.message}${r.stack ? `\n${r.stack}` : ""}`,
  );
  return [
    header,
    "",
    "==== Erreurs détaillées (48 dernières heures) ====",
    lines.join("\n\n") || "Aucune erreur enregistrée.",
    "",
    "==== Journal d'activité (48 dernières heures) ====",
    activityText(),
  ].join("\n");
}
