import { desktop } from "../platform/runtime";
import { contactName, findContact } from "../data/contacts";
import { loadPrefs } from "../data/prefs";
import { clearHistory, loadHistory, pruneHistory, type HistoryEntry } from "../data/settings";
import { deleteRecording } from "../services/recorder";
import { locale } from "../i18n/index";
import { recordingSheet } from "./call/recording";
import { editContact } from "./contacts";
import { numberInput, startCall } from "./dialer";
import { $, el } from "./dom";
import { fmtDuration, fmtWhen } from "./format";
import { showView } from "./navigation";

let missed = 0;

export function addMissedCall() {
  missed++;
  renderBadge();
}

export function clearMissedCalls() {
  missed = 0;
  renderBadge();
}

function renderBadge() {
  desktop?.setBadge(missed);
  const b = $("#missed-badge");
  b.hidden = missed === 0;
  b.textContent = String(missed);
}

type HistoryFilter = "all" | "missed" | "in" | "out";

let historyFilter: HistoryFilter = "all";

function historyItem(h: HistoryEntry): HTMLLIElement {
  const li = document.createElement("li");
  li.className = `item ${h.status}`;
  const icon = h.direction === "in" ? "↙" : "↗";
  const label =
    h.status === "missed"
      ? "Manqué"
      : h.status === "rejected"
        ? "Refusé"
        : h.status === "failed"
          ? "Sans réponse"
          : fmtDuration(h.duration);
  li.innerHTML = `
    <span class="dir">${icon}</span>
    <div class="who"><strong></strong><small></small></div>
    <span class="when">${fmtWhen(h.at)}</span>
    <button class="round green small" type="button" aria-label="Rappeler">
      <svg viewBox="0 0 24 24"><path class="fill" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>
    </button>`;
  // textContent pour éviter toute injection via le nom de l'appelant
  li.querySelector("strong")!.textContent = contactName(h.number) || h.name || h.number;
  li.querySelector("strong")!.setAttribute("data-no-i18n", "");
  if (h.recordingId) {
    const rec = el("button", "rec-btn");
    rec.type = "button";
    rec.title = "Écouter l'enregistrement";
    rec.innerHTML = `<svg viewBox="0 0 24 24"><path class="fill" d="M8 5v14l11-7z"/></svg>`;
    const id = h.recordingId;
    rec.addEventListener("click", (e) => {
      e.stopPropagation();
      void recordingSheet(id);
    });
    li.querySelector(".when")!.before(rec);
  }
  if (!findContact(h.number)) {
    const add = el("button", "add-contact", "+");
    add.type = "button";
    add.title = "Ajouter aux contacts";
    add.addEventListener("click", (e) => {
      e.stopPropagation();
      void editContact({ name: h.name ?? "", number: h.number });
    });
    li.querySelector(".when")!.before(add);
  }
  li.querySelector("small")!.textContent = `${h.name ? h.number + " · " : ""}${label}`;
  li.title = `${h.name ? h.name + " · " : ""}${h.number} — ${new Date(h.at).toLocaleString(locale())}`;
  li.querySelector<HTMLButtonElement>("button.round")!.addEventListener("click", (e) => {
    e.stopPropagation();
    void startCall(h.number);
  });
  // Clic sur la ligne : le numéro passe dans le clavier (pour le modifier avant d'appeler)
  li.addEventListener("click", () => {
    numberInput.value = h.number;
    if (!document.body.classList.contains("is-wide")) showView("keypad");
    numberInput.focus();
  });
  return li;
}

export function renderHistory() {
  const all = loadHistory();
  const q = $<HTMLInputElement>("#history-search").value.trim().toLowerCase();
  const list = all.filter((h) => {
    if (historyFilter === "missed" && h.status !== "missed") return false;
    if (historyFilter === "in" && h.direction !== "in") return false;
    if (historyFilter === "out" && h.direction !== "out") return false;
    return !q || h.number.toLowerCase().includes(q) || (h.name ?? "").toLowerCase().includes(q);
  });
  const ul = $("#history");
  ul.replaceChildren(...list.map(historyItem));
  $("#history-empty").hidden = list.length > 0;
  $("#history-empty").textContent = all.length ? "Aucun appel ne correspond." : "Aucun appel pour l'instant.";

  // Panneau à côté du clavier (grands écrans)
  const side = $("#history-side");
  side.replaceChildren(...all.slice(0, 50).map(historyItem));
  $("#history-side-empty").hidden = all.length > 0;
}

/** Efface les appels plus vieux que le délai choisi dans Réglages (7, 14 ou 30 jours). */
export function applyHistoryRetention() {
  const removed = pruneHistory(loadPrefs().historyDays);
  for (const h of removed) if (h.recordingId) void deleteRecording(h.recordingId).catch(() => {});
  if (removed.length) renderHistory();
}

export function initHistory() {
  applyHistoryRetention();
  window.setInterval(applyHistoryRetention, 3_600_000); // l'app reste ouverte des jours

  $("#history-search").addEventListener("input", renderHistory);

  document.querySelectorAll<HTMLButtonElement>(".history-filters .chip").forEach((chip) =>
    chip.addEventListener("click", () => {
      historyFilter = chip.dataset.filter as HistoryFilter;
      document.querySelectorAll(".history-filters .chip").forEach((c) => c.classList.toggle("active", c === chip));
      renderHistory();
    }),
  );

  $("#clear-history").addEventListener("click", () => {
    clearHistory();
    renderHistory();
  });
}
