import { lastRegDetail } from "../app/connection";
import { phone, settings } from "../app/state";
import { APP_VERSION } from "../config/version";
import { featureSource } from "../modules/features";
import { moduleStates } from "../modules/registry";
import { desktop, isNative, platform } from "../platform/runtime";
import { clearCrashes, crashReportText, listCrashes } from "../services/crash";
import { $, el, sheet, toast } from "./dom";

const offModules = () =>
  moduleStates()
    .filter((m) => !m.enabled)
    .map((m) => m.id)
    .join(", ");

export function initDiagnostics() {
  $("#open-diag").addEventListener("click", async () => {
    const list = listCrashes();
    const body = el("div", "diag");
    body.append(
      el(
        "p",
        "muted small",
        `Version ${APP_VERSION} · ${desktop ? `bureau ${desktop.platform}` : isNative ? `app ${platform}` : "web / PWA"} · ` +
          `${phone.regState} · ${settings.username || "aucun compte"}`,
      ),
    );
    // Voyants : état de chaque abonnement (comme la page « BLF » d'un Yealink)
    const blfLines = [...phone.blfStatus].map(([k, v]) => `${k} : ${v}`);
    if (blfLines.length) {
      body.append(el("strong", undefined, "Voyants (BLF)"));
      const pre = el("pre", "diag-blf", blfLines.join("\n"));
      body.append(pre);
    }
    if (!list.length) body.append(el("p", undefined, "Aucune erreur enregistrée. 👍"));
    for (const r of list.slice(0, 10)) {
      const item = el("div", "diag-item");
      item.append(
        el("small", "muted", `${new Date(r.at).toLocaleString("fr-CA")} · ${r.kind}`),
        el("div", undefined, r.message),
      );
      body.append(item);
    }
    body.append(
      el(
        "p",
        "muted small",
        settings.pushUrl
          ? "Les erreurs sont aussi envoyées automatiquement au serveur de BZ Télécom."
          : "Les erreurs restent sur cet appareil (aucune passerelle configurée).",
      ),
    );
    const copy = await sheet({ title: "Diagnostic", body, ok: "Copier le rapport", cancel: "Fermer" });
    if (!copy) return;
    const text = crashReportText(
      `BZ Connect ${APP_VERSION} — ${navigator.userAgent}
Compte : ${settings.username}@${settings.domain} — état : ${phone.regState} ${lastRegDetail}
Voyants : ${[...phone.blfStatus].map(([k, v]) => `${k}=${v}`).join(" ; ") || "aucun"}
Modules coupés (droits ${featureSource()}) : ${offModules() || "aucun"}`,
    );
    try {
      await navigator.clipboard.writeText(text);
      toast("Rapport copié : colle-le dans un courriel au support");
    } catch {
      prompt("Rapport de diagnostic :", text);
    }
    if (
      list.length &&
      (await sheet({ title: "Effacer les erreurs ?", body: "Le rapport a été copié.", ok: "Effacer" }))
    )
      clearCrashes();
  });
}
