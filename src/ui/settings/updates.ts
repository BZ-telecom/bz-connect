import { phone } from "../../app/state";
import { APP_VERSION } from "../../config/version";
import { isNative, platform } from "../../platform/runtime";
import { t } from "../../i18n/index";
import { checkForUpdate, installUpdate } from "../../services/updates";
import { $, sheet, toast } from "../dom";

export function initUpdates() {
  $("#pref-version").textContent = `Version ${APP_VERSION}`;

  $("#check-update").addEventListener("click", async () => {
    const btn = $<HTMLButtonElement>("#check-update");
    btn.disabled = true;
    btn.textContent = t("Recherche…");
    try {
      const r = await checkForUpdate(APP_VERSION, isNative);
      if (r.status === "latest") toast(`BZ Connect est à jour (version ${r.current})`);
      else if (r.status === "dev")
        toast("Version de développement : les mises à jour s'appliquent à l'app installée", 5000);
      else if (r.status === "unavailable")
        toast("Module de mise à jour absent : lance « npm install » puis reconstruis l'app", 6000);
      else if (r.status === "error") toast(`Impossible de vérifier les mises à jour : ${r.error ?? ""}`, 6000);
      else if (r.status === "store")
        toast(
          platform === "ios"
            ? "Les mises à jour arrivent par l'App Store"
            : "Les mises à jour arrivent par Google Play",
          5000,
        );
      else {
        const ok = await sheet({
          title: "Mise à jour disponible",
          body: r.latest
            ? `Version ${r.latest} (installée : ${r.current}). L'app redémarrera après l'installation.`
            : "Une nouvelle version de l'app est disponible. L'app va se recharger.",
          ok: "Installer",
        });
        if (ok) {
          if (phone.allCalls.length) return toast("Termine l'appel en cours d'abord");
          toast("Téléchargement de la mise à jour…", 60_000);
          await installUpdate((p) => toast(`Téléchargement de la mise à jour… ${p} %`, 60_000));
        }
      }
    } catch (e) {
      toast(`Impossible d'installer la mise à jour : ${(e as Error).message}`, 6000);
    } finally {
      btn.disabled = false;
      btn.textContent = t("Rechercher");
    }
  });
}
