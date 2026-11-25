import { addingAccount, setAddingAccount, settings } from "../../app/state";
import { emptySettings, isComplete } from "../../data/settings";
import { stopTones } from "../../services/tones";
import { $ } from "../dom";
import { TEST_SERVER, fillFormFor } from "./manual";
import { fillProfileForm } from "./profile";

type Panel = "choices" | "login" | "qr" | "manual" | "profile";

export function showPanel(p: Panel) {
  document
    .querySelectorAll<HTMLElement>("#view-settings .panel")
    .forEach((el) => el.classList.toggle("active", el.id === (p === "choices" ? "setup-choices" : `panel-${p}`)));
  // La carte du compte reste visible sur l'écran des choix, pas dans les formulaires
  $("#account-card").hidden = !isComplete(settings) || p !== "choices";
  $("#test-env").hidden = !TEST_SERVER || p !== "choices";
  $("#main-scroll").scrollTop = 0;
  if (p === "profile") fillProfileForm();
  else stopTones(); // coupe une écoute de sonnerie en cours
}

/**
 * Écran de connexion (aucun compte) : le formulaire « nom d'utilisateur / mot de passe » est
 * affiché directement, au-dessus des boutons Scanner un code QR et Configuration manuelle.
 * Avec un compte, il retourne dans son panneau (« Ajouter un autre compte » → méthode 1).
 */
export function placeLoginForm(onHome: boolean) {
  const form = document.getElementById("login-form");
  if (!form) return;
  if (onHome) document.getElementById("login-home")?.prepend(form);
  else document.querySelector("#panel-login h2")?.after(form);
}

export function initSettingsPanels() {
  document.querySelectorAll<HTMLButtonElement>(".choice").forEach((b) =>
    b.addEventListener("click", () => {
      // Avec un compte déjà configuré, les 3 méthodes ajoutent un AUTRE compte
      setAddingAccount(isComplete(settings));
      if (addingAccount) fillFormFor({ ...emptySettings(), debug: settings.debug });
      showPanel(b.dataset.panel as Panel);
    }),
  );

  document
    .querySelectorAll<HTMLButtonElement>("[data-back]")
    .forEach((b) => b.addEventListener("click", () => showPanel("choices")));

  document.getElementById("home-qr")?.addEventListener("click", () => showPanel("qr"));

  document.getElementById("home-manual")?.addEventListener("click", () => showPanel("manual"));
}
