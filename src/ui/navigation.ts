import { settings } from "../app/state";
import { isComplete } from "../data/settings";
import { isViewEnabled } from "../modules/registry";
import { renderContacts } from "./contacts";
import { $, toast } from "./dom";
import { clearMissedCalls, renderHistory } from "./history";
import { showPanel } from "./settings/panels";

const PAGE_TITLES: Record<string, string> = {
  keypad: "Téléphone",
  contacts: "Contacts",
  history: "Historique",
  settings: "Réglages",
};

export function showView(name: string) {
  // Sans compte, seul l'écran de connexion existe
  if (!isComplete(settings)) name = "settings";
  // Vue d'un module coupé (lien direct, ancien onglet mémorisé) : retour au clavier
  else if (!isViewEnabled(name)) name = "keypad";
  // Vue qui n'existe plus (ex. ancien onglet Parking mémorisé) : retour au clavier
  if (!document.getElementById(`view-${name}`)) name = "keypad";
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  document
    .querySelectorAll<HTMLButtonElement>(".tabs button")
    .forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $("#side-settings").classList.toggle("active", name === "settings");
  $("#page-title").textContent = PAGE_TITLES[name] ?? "";
  document.body.dataset.view = name;
  if (name === "settings") showPanel("choices");
  if (name === "contacts") renderContacts();
  if (name === "history") {
    clearMissedCalls();
    renderHistory();
  }
}

// « is-wide » : écran large (ordinateur), utilisé par la mise en page
const wideQuery = window.matchMedia("(min-width: 1024px)");

const applyWide = () => document.body.classList.toggle("is-wide", wideQuery.matches);

export function initNavigation() {
  document.querySelectorAll<HTMLButtonElement>(".tabs button[data-view]").forEach((b) =>
    b.addEventListener("click", () => {
      // Onglet pas encore disponible (SMS)
      if (b.dataset.soon !== undefined) {
        b.blur();
        return toast("À venir");
      }
      showView(b.dataset.view!);
    }),
  );

  document
    .querySelectorAll<HTMLButtonElement>("[data-goto]")
    .forEach((b) => b.addEventListener("click", () => showView(b.dataset.goto!)));

  wideQuery.addEventListener("change", applyWide);

  applyWide();
}
