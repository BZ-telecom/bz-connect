import { addingAccount, setAddingAccount, settings } from "../../app/state";
import { emptySettings, isComplete } from "../../data/settings";
import { stopTones } from "../../services/tones";
import { $, el, sheet } from "../dom";
import { TEST_SERVER, fillForm, fillFormFor } from "./manual";
import { fillProfileForm } from "./profile";
import { renderCallPreferences } from "./call-preferences";

type Panel = "choices" | "login" | "qr" | "manual" | "profile";

export function showPanel(p: Panel) {
  closeAddAccount(); // un changement d'écran ferme la fenêtre « Ajouter un compte »
  if (p === "manual" && !addingAccount) fillForm(settings);
  renderCallPreferences(p);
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
  if (onHome) (document.getElementById("login-home-form") ?? document.getElementById("login-home"))?.append(form);
  else document.querySelector("#panel-login h2")?.after(form);
}

/** Ouvre une méthode d'ajout de compte. Avec un compte déjà configuré, elle ajoute un AUTRE compte. */
export function startAddAccount(panel: "login" | "qr" | "manual") {
  setAddingAccount(isComplete(settings));
  if (addingAccount) fillFormFor({ ...emptySettings(), debug: settings.debug });
  showPanel(panel);
}

// ---------------------------------------------------------------------------
// « Ajouter un autre compte » : tout le processus se fait dans une fenêtre.
// Le panneau choisi (Compte géré, QR, manuel) est déplacé dans la fenêtre le temps de l'ajout,
// puis remis à sa place dans Réglages à la fermeture.

type AddMethod = "login" | "qr" | "manual";
let moved: { panel: HTMLElement; parent: Node; next: Node | null } | undefined;

function restorePanel() {
  if (!moved) return;
  moved.panel.classList.remove("active");
  moved.parent.insertBefore(moved.panel, moved.next);
  moved = undefined;
}

function showAddChoices() {
  restorePanel();
  $("#add-account-choices").hidden = false;
  $("#add-account-title").hidden = false;
}

function showAddMethod(m: AddMethod) {
  restorePanel();
  const panel = $(`#panel-${m}`);
  if (m === "login") placeLoginForm(false); // le formulaire peut être sur l'écran d'accueil
  moved = { panel, parent: panel.parentNode!, next: panel.nextSibling };
  $("#add-account-slot").append(panel);
  panel.classList.add("active");
  $("#add-account-choices").hidden = true;
  $("#add-account-title").hidden = true;
  $(".add-account-sheet").scrollTop = 0;
  panel.querySelector<HTMLInputElement>("input:not([type=hidden]):not([hidden])")?.focus();
}

export const addAccountOpen = () => !$("#add-account").hidden;

/** Ouvre la fenêtre « Ajouter un autre compte » (choix de la méthode). */
export function openAddAccount() {
  setAddingAccount(isComplete(settings));
  if (addingAccount) fillFormFor({ ...emptySettings(), debug: settings.debug });
  $("#toast").hidden = true;
  showAddChoices();
  $("#add-account").hidden = false;
}

/** Ferme la fenêtre. Sans compte ajouté, le formulaire manuel revient au compte actuel. */
export function closeAddAccount() {
  if (!addAccountOpen()) return;
  restorePanel();
  $("#add-account").hidden = true;
  stopTones();
  if (addingAccount) {
    setAddingAccount(false);
    fillForm(settings);
  }
}

export function initSettingsPanels() {
  document
    .querySelectorAll<HTMLButtonElement>(".choice")
    .forEach((b) => b.addEventListener("click", () => startAddAccount(b.dataset.panel as "login" | "qr" | "manual")));

  // Dans la fenêtre, « Retour » revient au choix de la méthode ; dans Réglages, à l'écran principal
  document
    .querySelectorAll<HTMLButtonElement>("[data-back]")
    .forEach((b) =>
      b.addEventListener("click", () => (b.closest("#add-account") ? showAddChoices() : showPanel("choices"))),
    );

  document
    .querySelectorAll<HTMLButtonElement>("#add-account-choices [data-add]")
    .forEach((b) => b.addEventListener("click", () => showAddMethod(b.dataset.add as AddMethod)));
  $("#add-account-close").addEventListener("click", closeAddAccount);
  // Clic sur le fond assombri ou touche Échap : fermer
  $("#add-account").addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeAddAccount();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && addAccountOpen() && $("#sheet").hidden && $("#qr-scanner").hidden) closeAddAccount();
  });

  document.getElementById("home-qr")?.addEventListener("click", () => showPanel("qr"));

  document.getElementById("home-manual")?.addEventListener("click", () => showPanel("manual"));

  document.getElementById("home-noqr")?.addEventListener("click", () => {
    const body = el("div", "noqr-info"); // deux paragraphes l'un sous l'autre
    body.append(
      el("p", undefined, "Demande à ton administrateur de t'envoyer l'invitation BZ Connect par courriel, ou scanne le QR affiché dans son portail."),
      el("p", "muted", "Le QR ne contient aucun mot de passe : chaque nouvel appareil est confirmé par courriel."),
    );
    void sheet({ title: "Je n'ai pas reçu de QR", body, ok: "Compris", cancel: false });
  });
}
