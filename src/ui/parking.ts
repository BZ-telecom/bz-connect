import { phone, settings } from "../app/state";
import { blfTargets } from "../data/contacts";
import { keyBlfTargets, keysActive } from "../data/keys";
import { emptySettings, isComplete } from "../data/settings";
import { isEnabled } from "../modules/features";
import { t } from "../i18n";
import { fillTile } from "./blf-tile";
import { startCall } from "./dialer";
import { $, el, sheet, toast } from "./dom";

/** Places de parcage surveillées : « 71-72 » ou « 71,72,75 » */
function parkSlots(): string[] {
  const out: string[] = [];
  // Places provisionnées (ou saisies) ; sinon les places par défaut 71-72
  for (const part of (settings.parkSlots ?? emptySettings().parkSlots).split(/[,\s]+/)) {
    const m = part.match(/^(\d+)-(\d+)$/);
    if (m) for (let n = Number(m[1]); n <= Number(m[2]) && out.length < 30; n++) out.push(String(n));
    else if (/^\d+$/.test(part)) out.push(part);
  }
  return out;
}

/**
 * Numéros dont on suit le voyant, par ordre de priorité : places de garde, touches
 * programmables, puis l'annuaire. Tout est suivi ; les abonnements partent par paquets dans
 * cet ordre (sip/phone.ts), donc ta configuration s'allume en premier.
 */
export function allBlfTargets(): string[] {
  return [
    ...new Set([
      ...(isComplete(settings) && isEnabled("parking") ? parkSlots() : []),
      // Touches programmables : seulement si elles sont permises et activées
      ...(keysActive() ? keyBlfTargets() : []),
      ...blfTargets(),
    ]),
  ];
}


export function parkSlotAllowed(n: string): boolean {
  return isComplete(settings) && isEnabled("parking") && parkSlots().includes(n);
}

/** Parking de l'écran Téléphone : le bouton P à côté du bouton d'appel et sa fenêtre */
export function renderKeysParking() {
  const slots = isComplete(settings) && isEnabled("parking") ? parkSlots() : [];
  renderParkButton(slots);
}

/**
 * Tuile d'une place, même style que les touches BLF : numéro de place dans le rond, état en mots,
 * et temps d'attente en dessous quand un appel est parqué. `after` : action après le clic.
 */
function parkTile(n: string, after?: () => void) {
  const st = phone.blf.get(n) ?? "unknown";
  const busy = st === "busy" || st === "ringing";
  const b = el("button", "pkey park-tile");
  b.type = "button";
  fillTile(b, {
    target: n,
    state: busy ? "park" : st === "unknown" ? "unknown" : "idle",
    badge: n,
    name: t(busy ? "Attente" : st === "unknown" ? "Inconnu" : "Libre"),
    label: "",
  });
  b.title = busy ? `Place ${n} : appel en attente — toucher pour le reprendre` : `Place ${n}`;
  b.setAttribute("aria-label", b.title);
  b.addEventListener("click", () => {
    void onParkChip(n, busy);
    after?.();
  });
  return b;
}

// ------------------------------------------------------------- bouton Parking du clavier

/** Bouton P à droite du bouton d'appel : pastille = appels en attente ; fenêtre à jour si ouverte */
function renderParkButton(slots: string[]) {
  const btn = $<HTMLButtonElement>("#park-btn");
  btn.hidden = !slots.length;
  if (!slots.length) return closeParkPop();
  const waiting = slots.filter((n) => ["busy", "ringing"].includes(phone.blf.get(n) ?? "")).length;
  const badge = $("#park-btn-badge");
  badge.hidden = !waiting;
  badge.textContent = waiting ? String(waiting) : "";
  btn.classList.toggle("has-waiting", waiting > 0);
  btn.title = waiting ? `Gardes : ${waiting} appel(s) en attente` : t("Gardes");
  if (!$("#park-pop").hidden) fillParkPop(slots, waiting);
}

function fillParkPop(slots: string[], waiting: number) {
  $("#park-pop-count").textContent = `${waiting} / ${slots.length}`;
  $("#park-pop-list").replaceChildren(...slots.map((n) => parkTile(n, closeParkPop)));
}

function openParkPop() {
  const slots = isComplete(settings) && isEnabled("parking") ? parkSlots() : [];
  if (!slots.length) return;
  const waiting = slots.filter((n) => ["busy", "ringing"].includes(phone.blf.get(n) ?? "")).length;
  fillParkPop(slots, waiting);
  $("#park-pop").hidden = false;
  $("#park-btn").setAttribute("aria-expanded", "true");
}

function closeParkPop() {
  const pop = document.getElementById("park-pop");
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  $("#park-btn").setAttribute("aria-expanded", "false");
}

async function onParkChip(n: string, busy: boolean) {
  if (!isEnabled("parking") || !parkSlots().includes(n)) return;
  if (busy) return startCall(n); // reprendre l'appel parqué
  // En appel : toucher une place libre y parque l'appel en cours
  if (phone.call?.state === "active") return parkOn(n);
  toast(`Place ${n} libre`);
}

/**
 * Parque l'appel en cours : sur une place précise (transfert vers le numéro de la place, ex. 72),
 * ou sur la première place libre (transfert vers le numéro de parcage, ex. 70).
 */
async function parkOn(slot?: string) {
  if (!isEnabled("parking") || !parkSlots().length || (slot && !parkSlots().includes(slot))) return;
  const c = phone.call;
  if (!c || c.state !== "active") return;
  const target = slot || settings.parkNumber || emptySettings().parkNumber;
  try {
    await phone.blindTransfer(target, c.id);
    toast(slot ? `Appel mis en garde sur la place ${slot}` : t("Appel mis en garde"), 5000);
  } catch (e) {
    toast((e as Error).message);
  }
}

/** Fenêtre « Garder l'appel » : choix de la place (les places occupées sont grisées). */
async function pickParkSlot(): Promise<string | null | undefined> {
  const slots = parkSlots();
  const body = el("div", "park-pick");
  body.append(el("p", "muted small", t("Choisis la place où mettre l'appel en attente.")));
  const grid = el("div", "keys-park-list");
  let choice: string | null | undefined; // place choisie ; null = automatique ; undefined = annulé
  const pick = (v: string | null) => {
    choice = v;
    $<HTMLButtonElement>("#sheet-ok").click();
  };
  for (const n of slots) {
    const st = phone.blf.get(n) ?? "unknown";
    const busy = st === "busy" || st === "ringing";
    const b = el("button", "pkey park-tile");
    b.type = "button";
    fillTile(b, {
      target: n,
      state: busy ? "park" : st === "unknown" ? "unknown" : "idle",
      badge: n,
      name: t(busy ? "Occupée" : st === "unknown" ? "Inconnu" : "Libre"),
      label: "",
    });
    b.disabled = busy;
    b.title = busy ? `Place ${n} : déjà occupée` : `Garder sur la place ${n}`;
    b.addEventListener("click", () => pick(n));
    grid.append(b);
  }
  body.append(grid);
  const auto = el("button", "secondary wide park-auto", t("Première place libre"));
  auto.type = "button";
  auto.addEventListener("click", () => pick(null));
  body.append(auto);
  const ok = await sheet({ title: t("Garder l'appel"), body, ok: "Annuler", cancel: false });
  return ok ? choice : undefined;
}

export function initParking() {
  // Bouton Parking du clavier : ouvre / ferme la fenêtre des places
  $("#park-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    if ($("#park-pop").hidden) openParkPop();
    else closeParkPop();
  });
  // Fermer : clic ailleurs, Échap, ou changement d'onglet
  document.addEventListener("click", (e) => {
    const pop = $("#park-pop");
    if (!pop.hidden && !pop.contains(e.target as Node)) closeParkPop();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeParkPop();
  });
  window.addEventListener("hashchange", closeParkPop);

  $("#btn-park").addEventListener("click", async () => {
    if (!isEnabled("parking") || !parkSlots().length) return;
    const c = phone.call;
    if (!c || c.state !== "active") return;
    const choice = await pickParkSlot();
    if (choice === undefined) return; // annulé
    // L'appel a pu se terminer pendant le choix
    if (phone.call?.id !== c.id || phone.call.state !== "active") return;
    await parkOn(choice ?? undefined);
  });
}
