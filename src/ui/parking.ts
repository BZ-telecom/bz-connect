import { phone, settings } from "../app/state";
import { blfTargets } from "../data/contacts";
import { keyBlfTargets, keysActive } from "../data/keys";
import { emptySettings, isComplete } from "../data/settings";
import { isEnabled } from "../modules/features";
import { t } from "../i18n";
import { fillTile } from "./blf-tile";
import { startCall } from "./dialer";
import { $, el, toast } from "./dom";

/** Places de parcage surveillées : « 71-78 » ou « 71,72,75 » */
function parkSlots(): string[] {
  const out: string[] = [];
  // Places provisionnées (ou saisies) ; sinon les places par défaut 71-78
  for (const part of (settings.parkSlots || emptySettings().parkSlots).split(/[,\s]+/)) {
    const m = part.match(/^(\d+)-(\d+)$/);
    if (m) for (let n = Number(m[1]); n <= Number(m[2]) && out.length < 30; n++) out.push(String(n));
    else if (/^\d+$/.test(part)) out.push(part);
  }
  return out;
}

export function allBlfTargets(): string[] {
  return [
    ...new Set([
      ...blfTargets(),
      ...(isComplete(settings) ? parkSlots() : []),
      // Touches programmables : seulement si elles sont permises et activées
      ...(keysActive() ? keyBlfTargets() : []),
    ]),
  ];
}

export function renderParking() {
  const box = $("#park-list");
  const slots = isComplete(settings) ? parkSlots() : [];
  box.hidden = !slots.length;
  $("#park-empty").hidden = slots.length > 0;
  // Pastille sur l'onglet : nombre d'appels qui attendent sur une place
  const waiting = slots.filter((n) => ["busy", "ringing"].includes(phone.blf.get(n) ?? "")).length;
  $("#park-badge").hidden = !waiting;
  $("#park-badge").textContent = waiting ? String(waiting) : "";
  box.replaceChildren(
    ...slots.map((n) => {
      const st = phone.blf.get(n) ?? "unknown";
      const busy = st === "busy" || st === "ringing";
      const b = el("button", "park-slot");
      b.type = "button";
      b.dataset.blf = st;
      b.append(
        el("strong", undefined, n),
        el("span", undefined, busy ? "Appel en attente" : st === "unknown" ? "—" : "Libre"),
      );
      b.title = busy ? `Reprendre l'appel parqué sur la place ${n}` : `Place ${n}`;
      b.addEventListener("click", () => {
        if (busy) void startCall(n);
        else toast(`Place ${n} libre`);
      });
      return b;
    }),
  );
}

/**
 * Places de parking juste au-dessus des touches BLF (écran Téléphone) : une pastille par place,
 * rouge quand un appel attend. Toucher : reprendre l'appel ; en appel, parquer l'appel en cours.
 */
export function renderKeysParking() {
  const box = $("#keys-park");
  const slots = isComplete(settings) && isEnabled("parking") ? parkSlots() : [];
  box.hidden = !slots.length;
  if (!slots.length) return;
  const waiting = slots.filter((n) => ["busy", "ringing"].includes(phone.blf.get(n) ?? "")).length;
  $("#keys-park-count").textContent = `${waiting} / ${slots.length}`;
  $("#keys-park-list").replaceChildren(
    ...slots.map((n) => {
      const st = phone.blf.get(n) ?? "unknown";
      const busy = st === "busy" || st === "ringing";
      // Même tuile que les touches BLF : numéro de place dans le rond, état en mots,
      // et temps d'attente en dessous quand un appel est parqué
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
      b.addEventListener("click", () => void onParkChip(n, busy));
      return b;
    }),
  );
}

async function onParkChip(n: string, busy: boolean) {
  if (busy) return startCall(n); // reprendre l'appel parqué
  const c = phone.call;
  if (c?.state === "active") {
    // En appel : parquer l'appel en cours (le PBX choisit la place libre)
    try {
      await phone.blindTransfer(settings.parkNumber || "70", c.id);
      toast("Appel parqué");
    } catch (e) {
      toast((e as Error).message);
    }
    return;
  }
  toast(`Place ${n} libre`);
}

export function initParking() {
  $("#btn-park").addEventListener("click", async () => {
    const c = phone.call;
    if (!c || c.state !== "active") return;
    const park = settings.parkNumber || "70";
    try {
      await phone.blindTransfer(park, c.id);
      toast(`Appel parqué — reprends-le dans l'onglet Parking (places ${settings.parkSlots || "71-78"})`, 6000);
    } catch (e) {
      toast((e as Error).message);
    }
  });
}
