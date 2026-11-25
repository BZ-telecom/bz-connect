import { phone, settings } from "../app/state";
import { blfTargets } from "../data/contacts";
import { isComplete } from "../data/settings";
import { startCall } from "./dialer";
import { $, el, toast } from "./dom";

/** Places de parcage surveillées : « 71-78 » ou « 71,72,75 » */
function parkSlots(): string[] {
  const out: string[] = [];
  for (const part of (settings.parkSlots || "").split(/[,\s]+/)) {
    const m = part.match(/^(\d+)-(\d+)$/);
    if (m) for (let n = Number(m[1]); n <= Number(m[2]) && out.length < 30; n++) out.push(String(n));
    else if (/^\d+$/.test(part)) out.push(part);
  }
  return out;
}

export function allBlfTargets(): string[] {
  return [...new Set([...blfTargets(), ...(isComplete(settings) ? parkSlots() : [])])];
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
