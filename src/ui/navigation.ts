import { settings } from "../app/state";
import { isComplete } from "../data/settings";
import { renderContacts } from "./contacts";
import { $, toast } from "./dom";
import { clearMissedCalls, renderHistory } from "./history";
import { renderParking } from "./parking";
import { showPanel } from "./settings/panels";

const PAGE_TITLES: Record<string, string> = {
  keypad: "Téléphone",
  contacts: "Contacts",
  history: "Récents",
  parking: "Parking",
  settings: "Réglages",
};

export function showView(name: string) {
  // Sans compte, seul l'écran de connexion existe
  if (!isComplete(settings)) name = "settings";
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${name}`));
  document
    .querySelectorAll<HTMLButtonElement>(".tabs button")
    .forEach((b) => b.classList.toggle("active", b.dataset.view === name));
  $("#side-settings").classList.toggle("active", name === "settings");
  $("#page-title").textContent = PAGE_TITLES[name] ?? "";
  document.body.dataset.view = name;
  if (name === "settings") showPanel("choices");
  if (name === "contacts") renderContacts();
  if (name === "parking") renderParking();
  if (name === "history") {
    clearMissedCalls();
    renderHistory();
  }
}

// « is-wide » : le panneau Récents est affiché à côté du clavier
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
