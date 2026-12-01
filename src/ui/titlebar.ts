import { desktop } from "../platform/runtime";
import { allContacts } from "../data/contacts";
import { renderContacts } from "./contacts";
import { startCall } from "./dialer";
import { $, toast } from "./dom";
import { showView } from "./navigation";

export function initTitlebar() {
  // App de bureau : barre de titre intégrée (logo + nom, zone pour déplacer la fenêtre)
  if (desktop) {
    document.documentElement.classList.add("is-desktop", `desktop-${desktop.platform}`);
    const bar = document.createElement("div");
    bar.id = "titlebar";
    bar.innerHTML =
      `<div class="tb-brand"><img src="./icons/icon-192.png" alt="" /><span>BZ <b>Connect</b></span></div>` +
      `<label class="tb-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>` +
      `<input id="tb-search" type="search" autocomplete="off" spellcheck="false" aria-label="Rechercher un contact ou composer un numéro" placeholder="Rechercher un contact ou composer un numéro" /></label>` +
      `<div class="tb-right"></div>`;
    document.body.prepend(bar);
    const onFocus = () => document.documentElement.classList.toggle("win-blur", !document.hasFocus());
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onFocus);
  }

  if (desktop) {
    const pill = $("#reg-pill");
    const ext = document.createElement("span");
    ext.id = "tb-ext";
    pill.insertBefore(ext, $("#reg-text"));
    $("#titlebar .tb-right").append(pill); // même bouton (mêmes actions), déplacé dans la barre
    const search = $<HTMLInputElement>("#tb-search");
    const isNumber = (v: string) => /^[\d*#+][\d*#+ ()-]*$/.test(v.trim());
    const matches = (q: string) =>
      allContacts().filter((c) => c.name.toLowerCase().includes(q.toLowerCase()) || c.number.includes(q));
    search.addEventListener("input", () => {
      const v = search.value.trim();
      if (!v || isNumber(v)) return;
      $<HTMLInputElement>("#contact-search").value = v;
      showView("contacts");
    });
    search.addEventListener("keydown", (e) => {
      const v = search.value.trim();
      if (e.key === "Escape") {
        search.value = "";
        $<HTMLInputElement>("#contact-search").value = "";
        if (document.body.dataset.view === "contacts") renderContacts();
        search.blur();
      } else if (e.key === "Enter" && v) {
        const found = isNumber(v) ? [] : matches(v);
        const number = isNumber(v) ? v.replace(/[ ()-]/g, "") : found.length === 1 ? found[0].number : "";
        if (number) {
          search.value = "";
          void startCall(number);
        } else if (found.length > 1) toast("Plusieurs contacts correspondent : choisis dans la liste");
        else toast("Aucun contact trouvé");
      }
    });
    // Ctrl+K (ou Ctrl+F) : aller à la recherche
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "f")) {
        e.preventDefault();
        search.focus();
        search.select();
      }
    });
  }
}
