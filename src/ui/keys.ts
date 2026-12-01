// Touches programmables, à droite du clavier (module « blf »).
//
// - Ordinateur : bouton Masquer ; masquées, une bande étroite garde les voyants visibles.
// - Touches compactes, 48 au maximum (BRAND.maxKeys) ; places de parking juste au-dessus.
// - Mobile : sélecteur « Clavier | Touches » en haut de l'écran Téléphone.
// - Toucher une touche : appeler (intercepter si le poste sonne : BZ Queue seulement) ; en appel, transférer.
// - Programmer : crayon puis une touche, touche vide, clic droit ou appui long.

import { phone, settings } from "../app/state";
import { BRAND } from "../config/brand";
import { loadPrefs, savePrefs } from "../data/prefs";
import {
  keysActive,
  loadKeys,
  looksInternal,
  maxKeys,
  setKey,
  slotCount,
  usedKeys,
  type KeyType,
  type ProgKey,
} from "../data/keys";
import { onFeaturesChange } from "../modules/features";
import type { BlfState } from "../sip/phone";
import { startCall } from "./dialer";
import { $, choose, el, sheet, toast } from "./dom";
import { fillTile, initialOf } from "./blf-tile";
import { allBlfTargets, renderKeysParking } from "./parking";

const STATE_LABEL: Record<BlfState, string> = {
  idle: "Disponible",
  ringing: "Sonne",
  busy: "En appel",
  away: "Absent",
  dnd: "Ne pas déranger",
  offline: "Déconnecté",
  unknown: "État inconnu",
};

const ICON_EDIT = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';

let editing = false;

const blfOf = (n: string): BlfState => phone.blf.get(n.trim()) ?? "unknown";
const inCall = () => phone.call?.state === "active";
const pickupNumber = (k: ProgKey) => `${settings.pickupPrefix || "**"}${k.number}`;

/** État affiché d'une touche : couleur (data-state) et texte */
function keyState(k: ProgKey): { state: string; text: string; ext: string } {
  if (k.type === "park") {
    const st = blfOf(k.number);
    const waiting = st === "busy" || st === "ringing";
    return {
      state: waiting ? "park" : st === "unknown" ? "unknown" : "idle",
      text: waiting ? "Appel en attente" : st === "unknown" ? `Place ${k.number}` : "Libre",
      ext: k.number,
    };
  }
  if (k.type === "func") return { state: "func", text: `Code ${k.number}`, ext: "" };
  if (!k.internal) return { state: "external", text: k.number, ext: "" };
  const st = blfOf(k.number);
  return { state: st, text: STATE_LABEL[st], ext: k.number };
}

function keyButton(k: ProgKey | null, i: number): HTMLButtonElement {
  const b = el("button", k ? "pkey" : "pkey empty");
  b.type = "button";
  b.dataset.index = String(i);
  if (!k) {
    b.innerHTML = ICON_PLUS;
    b.append(el("span", undefined, "Ajouter"));
    b.setAttribute("aria-label", `Programmer la touche ${i + 1}`);
    return b;
  }
  // Tuile : initiale + pastille d'état, nom et poste, état en mots (et durée) en dessous
  const s = keyState(k);
  fillTile(b, {
    target: k.type === "func" || (k.type === "contact" && !k.internal) ? undefined : k.number,
    state: s.state,
    badge: k.type === "park" ? k.number : k.type === "func" ? "✱" : initialOf(k.label), // place : son numéro
    name: k.label,
    ext: s.ext,
    label: s.text,
    rawLabel: s.state === "external" || s.state === "func",
  });
  return b;
}

export function renderKeys() {
  const on = keysActive();
  $<HTMLInputElement>("#pref-keys").checked = loadPrefs().keysEnabled === true;
  document.body.classList.toggle("keys-on", on);
  document.body.classList.toggle("keys-hidden", !!loadPrefs().keysHidden);
  document.body.classList.toggle("keys-editing", editing);
  if (!on) return;
  renderKeysParking();
  const slots = loadKeys();
  const n = slotCount(slots, editing);
  const max = maxKeys();
  $("#keys-count").textContent = Number.isFinite(max) ? `${usedKeys(slots)} / ${max}` : String(usedKeys(slots));
  $("#keys-grid").replaceChildren(...Array.from({ length: n }, (_, i) => keyButton(slots[i] ?? null, i)));
  $("#keys-hint").hidden = !editing;
  // Bande « touches masquées » : un voyant par touche programmée
  $("#keys-dots").replaceChildren(
    ...slots
      .map((k, i) => ({ k, i }))
      .filter((x): x is { k: ProgKey; i: number } => !!x.k)
      .map(({ k }) => {
        const d = el("span", "kdot");
        const s = keyState(k);
        d.dataset.state = s.state;
        d.title = `${k.label} · ${s.text}`;
        return d;
      }),
  );
}

/** À appeler quand les touches ou le compte changent : voyants à suivre + affichage */
export function refreshKeys() {
  phone.setBlfTargets(allBlfTargets());
  renderKeys();
}

async function onKey(i: number) {
  const k = loadKeys()[i] ?? null;
  if (!k || editing) return programKey(i);

  if (inCall()) {
    const c = phone.call!;
    if (k.type === "park") {
      const st = blfOf(k.number);
      if (st === "busy" || st === "ringing") return startCall(k.number); // reprendre l'appel parqué
      try {
        await phone.blindTransfer(settings.parkNumber || "70", c.id);
        toast("Appel parqué");
      } catch (e) {
        toast((e as Error).message);
      }
      return;
    }
    if (k.type === "contact") {
      const pick = await choose(`${k.label} · ${keyState(k).text}`, [
        { value: "blind", label: "Transférer maintenant", hint: "L'appel part directement vers ce numéro" },
        { value: "consult", label: "Parler d'abord", hint: "Annoncer l'appel, puis transférer" },
        { value: "call", label: "Appeler", hint: "L'appel en cours est mis en attente" },
      ]);
      try {
        if (pick === "blind") {
          await phone.blindTransfer(k.number, c.id);
          toast(`Transfert vers ${k.label}…`);
        } else if (pick === "consult") await phone.startConsultTransfer(k.number);
        else if (pick === "call") await startCall(k.number);
      } catch (e) {
        toast((e as Error).message);
      }
      return;
    }
  }

  if (BRAND.callPickup && k.type === "contact" && k.internal && k.pickup && blfOf(k.number) === "ringing" && k.number !== settings.username)
    return startCall(pickupNumber(k));
  if (k.type === "park" && !["busy", "ringing"].includes(blfOf(k.number))) return toast(`Place ${k.number} libre`);
  return startCall(k.number);
}

/** Fenêtre « Programmer la touche » */
async function programKey(i: number) {
  const cur = loadKeys()[i] ?? null;
  let type: KeyType = cur?.type ?? "contact";
  let cleared = false;

  const form = el("div", "contact-form key-form");
  const seg = el("div", "keys-type");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", "Type de touche");
  const types: [KeyType, string][] = [
    ["contact", "Contact"],
    ["park", "Place de parking"],
    ["func", "Fonction (code *)"],
  ];
  const label = el("input");
  label.placeholder = "Libellé";
  label.value = cur?.label ?? "";
  const number = el("input");
  number.inputMode = "tel";
  number.value = cur?.number ?? "";

  const intLab = el("label", "check key-internal");
  const internal = el("input");
  internal.type = "checkbox";
  internal.checked = cur ? cur.internal : true;
  const intText = el("span");
  intText.append(
    el("strong", undefined, "Poste interne (extension du PBX)"),
    el("small", undefined, "Affiche le voyant en direct : disponible, sonne, en appel."),
  );
  intLab.append(internal, intText);

  const pickLab = el("label", "check");
  const pickup = el("input");
  pickup.type = "checkbox";
  pickup.checked = cur ? cur.pickup : true;
  pickLab.append(pickup, document.createTextNode(" Intercepter quand ça sonne"));

  const help = el("p", "field-help");
  // La case se coche toute seule tant qu'on ne l'a pas touchée : numéro court = poste
  let internalTouched = !!cur;
  internal.addEventListener("change", () => ((internalTouched = true), sync()));
  number.addEventListener("input", () => {
    if (!internalTouched && type === "contact") internal.checked = looksInternal(number.value);
    sync();
  });

  function sync() {
    seg.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.classList.toggle("active", b.dataset.type === type));
    const contact = type === "contact";
    intLab.hidden = !contact;
    pickLab.hidden = !BRAND.callPickup || !contact || !internal.checked;
    number.placeholder = type === "park" ? "Place (ex. 71)" : type === "func" ? "Code (ex. *72)" : "Numéro ou poste";
    help.textContent =
      type === "park"
        ? "Voyant rouge quand un appel attend sur cette place ; toucher la touche le reprend."
        : type === "func"
          ? "Toucher la touche compose ce code du PBX (renvoi de nuit, ne pas déranger…)."
          : internal.checked
            ? "En appel, toucher la touche propose de transférer l'appel à ce poste."
            : "Numéro externe : pas de voyant. Toucher la touche appelle ce numéro ; en appel, elle propose le transfert.";
  }

  for (const [t, txt] of types) {
    const b = el("button", undefined, txt);
    b.type = "button";
    b.dataset.type = t;
    b.addEventListener("click", () => {
      type = t;
      sync();
    });
    seg.append(b);
  }

  form.append(seg, label, number, intLab, pickLab, help);
  if (cur) {
    const del = el("button", "link danger", "Vider la touche");
    del.type = "button";
    del.addEventListener("click", () => {
      cleared = true;
      $<HTMLButtonElement>("#sheet-ok").click();
    });
    form.append(del);
  }
  sync();
  window.setTimeout(() => (cur ? number : label).focus(), 50);

  const ok = await sheet({ title: `Programmer la touche ${i + 1}`, body: form, ok: "Enregistrer" });
  if (!ok) return;
  if (cleared) {
    setKey(i, null);
    toast("Touche vidée");
  } else {
    const n = number.value.trim();
    if (!n) return toast("Le numéro est obligatoire");
    setKey(i, {
      type,
      label: label.value.trim() || n,
      number: n,
      internal: type === "contact" && internal.checked,
      pickup: BRAND.callPickup && pickup.checked,
    });
  }
  refreshKeys();
}

function setHidden(hidden: boolean) {
  const p = loadPrefs();
  p.keysHidden = hidden;
  savePrefs(p);
  renderKeys();
}

export function initKeys() {
  const grid = $("#keys-grid");
  let longTimer: number | undefined;
  let longFired = false;
  grid.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".pkey");
    if (b && !longFired) void onKey(Number(b.dataset.index));
    longFired = false;
  });
  grid.addEventListener("contextmenu", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".pkey");
    if (!b) return;
    e.preventDefault();
    void programKey(Number(b.dataset.index));
  });
  // Appui long (écran tactile) : programmer
  grid.addEventListener("pointerdown", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".pkey");
    if (!b || e.pointerType === "mouse") return;
    longTimer = window.setTimeout(() => {
      longFired = true;
      void programKey(Number(b.dataset.index));
    }, 600);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) grid.addEventListener(ev, () => window.clearTimeout(longTimer));

  $("#keys-edit").innerHTML = ICON_EDIT;
  $("#keys-edit").addEventListener("click", () => {
    editing = !editing;
    $("#keys-edit").classList.toggle("on", editing);
    renderKeys();
  });
  $("#keys-hide").addEventListener("click", () => setHidden(true));
  $("#keys-show").addEventListener("click", () => setHidden(false));

  // Mobile : Clavier | Touches
  document.body.dataset.keysPane = "dialer";
  document.querySelectorAll<HTMLButtonElement>("#keys-seg button").forEach((b) =>
    b.addEventListener("click", () => {
      document.body.dataset.keysPane = b.dataset.pane;
      document.querySelectorAll("#keys-seg button").forEach((x) => x.classList.toggle("active", x === b));
    }),
  );

  // Réglages → Mon poste : activer / désactiver les touches sur cet appareil
  $<HTMLInputElement>("#pref-keys").addEventListener("change", (e) => {
    const p = loadPrefs();
    p.keysEnabled = (e.target as HTMLInputElement).checked;
    savePrefs(p);
    refreshKeys();
  });

  // Droit « blf » coupé ou rétabli : voyants et affichage suivent
  onFeaturesChange(refreshKeys);
  renderKeys();
}
