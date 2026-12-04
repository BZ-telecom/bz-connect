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
  moveKey,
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
import { allBlfTargets, parkSlotAllowed, renderKeysParking } from "./parking";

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
// Glisser-déposer en mode Éditer : touche tirée ; la grille n'est pas redessinée pendant le geste
let drag: { from: number; ghost: HTMLElement; over?: HTMLElement; allowRender?: boolean } | null = null;
let dropDone = false; // évite le clic qui suit un dépôt
let page = 0; // page affichée des touches (ordinateur)
let tileH = 0; // hauteur mesurée d'une tuile (px)

/** Ordinateur : le panneau a sa hauteur (à côté du clavier) ; ailleurs, la grille va jusqu'en bas de l'écran */
const isDesktop = () => window.matchMedia("(min-width: 1024px)").matches;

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
    if (settings.managedApi) {
      b.hidden = true;
      b.disabled = true;
      return b;
    }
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
  // Pendant un glisser-déposer, les voyants qui changent ne redessinent pas la grille
  if (drag && !drag.allowRender) return;
  const on = keysActive();
  if (settings.managedApi) editing = false;
  $("#keys-edit").hidden = !!settings.managedApi;
  $("#keys-edit").classList.toggle("on", editing);
  $<HTMLInputElement>("#pref-keys").checked = loadPrefs().keysEnabled === true;
  document.body.classList.toggle("keys-on", on);
  document.body.classList.toggle("keys-hidden", !!loadPrefs().keysHidden);
  document.body.classList.toggle("keys-editing", editing);
  renderKeysParking(); // aussi le bouton Parking du clavier, même touches coupées
  if (!on) return;
  const slots = loadKeys();
  const n = settings.managedApi ? slots.reduce((last, k, i) => (k ? i + 1 : last), 0) : slotCount(slots, editing);
  const max = maxKeys();
  $("#keys-count").textContent = Number.isFinite(max) ? `${usedKeys(slots)} / ${max}` : String(usedKeys(slots));
  $("#keys-hint").hidden = !editing; // avant la mise en page : il change la hauteur disponible
  renderPage(slots, n);
  placeCallCard();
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

/** Nombre de touches qui tiennent dans la hauteur disponible (2 colonnes) */
function perPage(grid: HTMLElement): number {
  const css = getComputedStyle(grid);
  const gap = parseFloat(css.rowGap) || 6;
  const cols = Math.max(1, css.gridTemplateColumns.split(" ").filter(Boolean).length);
  const h = grid.clientHeight;
  if (!h || !tileH) return 6 * cols;
  return Math.max(cols, Math.floor((h + gap) / (tileH + gap)) * cols);
}

/** Téléphone et tablette : la grille prend la hauteur qui reste jusqu'au bas de l'écran (onglets exclus) */
function sizeGrid(grid: HTMLElement) {
  if (isDesktop()) {
    grid.style.height = "";
    return;
  }
  const r = grid.getBoundingClientRect();
  if (!r.width) return; // touches masquées (onglet Clavier)
  const bottom = document.querySelector("main")?.getBoundingClientRect().bottom ?? window.innerHeight;
  const pager = 48; // barre ‹ • • › et marge
  grid.style.height = `${Math.max(tileH * 2 + 6, Math.floor(bottom - r.top - pager - 12))}px`;
}

/** Affiche la page courante des touches et la barre de pages (ou tout, sur téléphone et tablette) */
function renderPage(slots: (ProgKey | null)[], n: number) {
  const grid = $("#keys-grid");
  const pager = $("#keys-pager");
  // Mesure d'une tuile une fois (elle dépend de la taille de l'écran)
  if (!tileH && n) {
    grid.replaceChildren(keyButton(slots[0] ?? null, 0));
    tileH = (grid.firstElementChild as HTMLElement).offsetHeight;
  }
  sizeGrid(grid);
  const per = perPage(grid);
  const pages = Math.max(1, Math.ceil(n / per));
  page = Math.min(Math.max(page, 0), pages - 1);
  const from = page * per;
  const to = Math.min(n, from + per);
  grid.replaceChildren(...Array.from({ length: to - from }, (_, j) => keyButton(slots[from + j] ?? null, from + j)));

  pager.hidden = pages < 2;
  if (pages < 2) return;
  $<HTMLButtonElement>("#keys-prev").disabled = page === 0;
  $<HTMLButtonElement>("#keys-next").disabled = page === pages - 1;
  $("#keys-pages").replaceChildren(
    ...Array.from({ length: pages }, (_, p) => {
      const d = el("button", "keys-page-dot");
      d.type = "button";
      d.classList.toggle("active", p === page);
      // Activité sur une autre page : le point le signale (sonnerie, appel en cours ou en garde)
      const states = slots.slice(p * per, Math.min(n, (p + 1) * per)).map((k) => (k ? keyState(k).state : ""));
      if (p !== page) {
        if (states.includes("ringing")) d.dataset.alert = "ringing";
        else if (states.includes("busy") || states.includes("park")) d.dataset.alert = "busy";
      }
      d.title = `Page ${p + 1} / ${pages}`;
      d.setAttribute("aria-label", d.title);
      d.addEventListener("click", () => goPage(p));
      return d;
    }),
  );
}

function goPage(p: number) {
  page = p;
  renderKeys();
}

/**
 * Mode Éditer : glisser une touche sur une autre case pour les échanger (ou la déplacer sur une case vide).
 * Souris et doigt. Pour changer de page en glissant, garder la touche sur ‹ ou › un instant. Échap annule.
 */
function initDragDrop(grid: HTMLElement) {
  let start: { x: number; y: number; from: number; tile: HTMLElement; id: number } | null = null;
  let pageTimer: number | undefined;

  const clearOver = () => {
    drag?.over?.classList.remove("drop-target");
    if (drag) drag.over = undefined;
  };
  const finish = () => {
    window.clearTimeout(pageTimer);
    pageTimer = undefined;
    clearOver();
    drag?.ghost.remove();
    document.body.classList.remove("keys-dragging");
    drag = null;
    start = null;
  };

  grid.addEventListener("pointerdown", (e) => {
    if (!editing || e.button !== 0) return;
    const tile = (e.target as HTMLElement).closest<HTMLElement>(".pkey");
    if (!tile || tile.classList.contains("empty")) return;
    start = { x: e.clientX, y: e.clientY, from: Number(tile.dataset.index), tile, id: e.pointerId };
  });

  window.addEventListener("pointermove", (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (!drag) {
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6) return;
      // Début du glissé : une copie de la tuile suit le pointeur
      const r = start.tile.getBoundingClientRect();
      const ghost = start.tile.cloneNode(true) as HTMLElement;
      ghost.classList.add("pkey-ghost");
      ghost.style.width = `${r.width}px`;
      ghost.style.height = `${r.height}px`;
      document.body.append(ghost);
      drag = { from: start.from, ghost };
      document.body.classList.add("keys-dragging");
      start.tile.classList.add("drag-src");
    }
    e.preventDefault();
    drag.ghost.style.transform = `translate(${e.clientX - drag.ghost.offsetWidth / 2}px, ${e.clientY - drag.ghost.offsetHeight / 2}px)`;
    const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const target = under?.closest<HTMLElement>("#keys-grid .pkey") ?? null;
    if (target !== (drag.over ?? null)) {
      clearOver();
      if (target && Number(target.dataset.index) !== drag.from) {
        target.classList.add("drop-target");
        drag.over = target;
      }
    }
    // Sur ‹ ou › : page précédente / suivante après un court instant
    const arrow = under?.closest<HTMLButtonElement>("#keys-prev, #keys-next") ?? null;
    if (!arrow || arrow.disabled) {
      window.clearTimeout(pageTimer);
      pageTimer = undefined;
    } else if (pageTimer === undefined) {
      pageTimer = window.setTimeout(() => {
        pageTimer = undefined;
        if (!drag) return;
        clearOver();
        drag.allowRender = true;
        goPage(page + (arrow.id === "keys-next" ? 1 : -1));
        drag.allowRender = false;
        // La touche tirée peut se trouver sur la nouvelle page
        grid.querySelector(`.pkey[data-index="${drag.from}"]`)?.classList.add("drag-src");
      }, 500);
    }
  });

  window.addEventListener("pointerup", (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (!drag) {
      start = null; // simple clic : programmation de la touche (gestionnaire de clic)
      return;
    }
    const to = drag.over ? Number(drag.over.dataset.index) : -1;
    const from = drag.from;
    finish();
    dropDone = true;
    window.setTimeout(() => (dropDone = false), 0);
    if (to >= 0 && to !== from) {
      moveKey(from, to);
      refreshKeys();
    } else renderKeys();
  });
  window.addEventListener("pointercancel", (e) => {
    if (!start || e.pointerId !== start.id) return;
    finish();
    renderKeys();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !drag) return;
    finish();
    renderKeys();
  });
}

/** La carte d'appel se pose sur le clavier : sa position suit le clavier centré */
function placeCallCard() {
  const d = document.querySelector<HTMLElement>("#view-keypad .dialer");
  const r = d?.getBoundingClientRect();
  if (r && r.width) document.documentElement.style.setProperty("--dialer-left", `${Math.round(r.left)}px`);
}

/** À appeler quand les touches ou le compte changent : voyants à suivre + affichage */
export function refreshKeys() {
  phone.setBlfTargets(allBlfTargets());
  renderKeys();
}

async function onKey(i: number) {
  const k = loadKeys()[i] ?? null;
  const currentParkKey = () => {
    const live = loadKeys()[i];
    return !!k && k.type === "park" && live?.type === "park" && live.number === k.number && parkSlotAllowed(k.number);
  };
  if (k?.type === "park" && !currentParkKey()) return;
  if (!k || editing) return programKey(i);

  if (inCall()) {
    const c = phone.call!;
    if (k.type === "park") {
      const st = blfOf(k.number);
      if (st === "busy" || st === "ringing") {
        if (!currentParkKey()) return;
        return startCall(k.number); // reprendre l'appel parqué
      }
      try {
        if (!currentParkKey()) return;
        await phone.blindTransfer(settings.parkNumber || "70", c.id);
        toast("Appel mis en garde");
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
  if (k.type === "park") {
    if (!currentParkKey()) return;
    if (!["busy", "ringing"].includes(blfOf(k.number))) return toast(`Place ${k.number} libre`);
    if (!currentParkKey()) return;
  }
  return startCall(k.number);
}

/** Fenêtre « Programmer la touche » */
async function programKey(i: number) {
  if (settings.managedApi) return;
  const cur = loadKeys()[i] ?? null;
  let type: KeyType = cur?.type ?? "contact";
  let cleared = false;

  const form = el("div", "contact-form key-form");
  const seg = el("div", "keys-type");
  seg.setAttribute("role", "radiogroup");
  seg.setAttribute("aria-label", "Type de touche");
  const types: [KeyType, string][] = [
    ["contact", "Contact"],
    ["park", "Place de garde"],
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
    if (b && !longFired && !dropDone) void onKey(Number(b.dataset.index));
    longFired = false;
    dropDone = false;
  });
  initDragDrop(grid);
  grid.addEventListener("contextmenu", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".pkey");
    if (!b) return;
    e.preventDefault();
    void programKey(Number(b.dataset.index));
  });
  // Appui long (écran tactile) : programmer
  grid.addEventListener("pointerdown", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".pkey");
    if (!b || e.pointerType === "mouse" || editing) return; // en mode Éditer, appuyer-glisser déplace la touche
    longTimer = window.setTimeout(() => {
      longFired = true;
      void programKey(Number(b.dataset.index));
    }, 600);
  });
  for (const ev of ["pointerup", "pointerleave", "pointercancel"]) grid.addEventListener(ev, () => window.clearTimeout(longTimer));

  $("#keys-edit").innerHTML = ICON_EDIT;
  $("#keys-edit").addEventListener("click", () => {
    if (settings.managedApi) return;
    editing = !editing;
    $("#keys-edit").classList.toggle("on", editing);
    renderKeys();
  });
  // Pages des touches : flèches, molette, glissé du doigt
  $("#keys-prev").addEventListener("click", () => goPage(page - 1));
  $("#keys-next").addEventListener("click", () => goPage(page + 1));
  let wheelAt = 0;
  grid.addEventListener(
    "wheel",
    (e) => {
      if ($("#keys-pager").hidden) return;
      e.preventDefault();
      const now = Date.now();
      if (now - wheelAt < 350 || Math.abs(e.deltaY) < 4) return;
      wheelAt = now;
      const next = page + (e.deltaY > 0 ? 1 : -1);
      if (next >= 0 && !$<HTMLButtonElement>(e.deltaY > 0 ? "#keys-next" : "#keys-prev").disabled) goPage(next);
    },
    { passive: false },
  );
  let swipeX: number | undefined;
  grid.addEventListener("pointerdown", (e) => (swipeX = e.pointerType === "mouse" ? undefined : e.clientX));
  grid.addEventListener("pointerup", (e) => {
    if (swipeX === undefined || $("#keys-pager").hidden || editing) return;
    const dx = e.clientX - swipeX;
    swipeX = undefined;
    if (Math.abs(dx) < 50) return;
    const btn = $<HTMLButtonElement>(dx < 0 ? "#keys-next" : "#keys-prev");
    if (!btn.disabled) goPage(page + (dx < 0 ? 1 : -1));
  });
  // Taille de la fenêtre : nombre de touches par page et position de la carte d'appel
  let resizeFrame = 0;
  const onResize = () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      tileH = 0;
      renderKeys();
      placeCallCard();
    });
  };
  window.addEventListener("resize", onResize);
  // Hauteur des touches qui change (onglet affiché, indice d'édition, fenêtre) : repaginer
  let lastH = -1;
  new ResizeObserver(() => {
    const h = grid.clientHeight;
    if (h === lastH) return;
    lastH = h;
    onResize();
  }).observe(grid);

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
