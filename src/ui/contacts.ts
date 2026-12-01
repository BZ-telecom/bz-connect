import { phone, settings } from "../app/state";
import { BRAND } from "../config/brand";
import { allContacts, deleteContact, isExtension, saveContact, type Contact } from "../data/contacts";
import { paintAvatar } from "../data/profile";
import type { BlfState } from "../sip/phone";
import { numberInput, startCall } from "./dialer";
import { $, el, sheet, toast } from "./dom";
import { renderHistory } from "./history";
import { showView } from "./navigation";
import { keysActive, loadKeys, setKey, slotCount } from "../data/keys";
import { renderKeys } from "./keys";
import { allBlfTargets, renderParking } from "./parking";

const BLF_LABEL: Record<BlfState, string> = {
  idle: "Disponible",
  ringing: "Ça sonne",
  busy: "Occupé",
  away: "Absent",
  dnd: "DND",
  offline: "Déconnecté",
  unknown: "État inconnu",
};

export function renderContacts() {
  const q = $<HTMLInputElement>("#contact-search").value.trim().toLowerCase();
  const all = allContacts();
  const list = all.filter((c) => !q || c.name.toLowerCase().includes(q) || c.number.includes(q));
  $("#contacts").replaceChildren(...list.map(contactItem));
  $("#contacts-empty").hidden = list.length > 0;
  $("#contacts-empty").textContent = all.length
    ? "Aucun contact ne correspond."
    : "Aucun contact. Ajoute tes collègues pour voir s'ils sont en ligne (voyant vert / rouge).";
}

function contactItem(c: Contact): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "item contact";
  const st = c.blf ? (phone.blf.get(c.number.trim()) ?? "unknown") : undefined;
  const av = el("span", "avatar contact-avatar");
  paintAvatar(av, c.name, "");
  if (st) av.dataset.blf = st;
  const who = el("div", "who");
  const nm = el("strong", undefined, c.name);
  nm.dataset.noI18n = "";
  who.append(nm);
  const sub = el("small", undefined, c.number + (st ? ` · ${BLF_LABEL[st]}` : ""));
  if (c.source === "pbx") sub.append(" · ", el("span", "tag", "Annuaire"));
  who.append(sub);
  const call = el("button", "round green small");
  call.type = "button";
  call.setAttribute("aria-label", `Appeler ${c.name}`);
  call.innerHTML = `<svg viewBox="0 0 24 24"><path class="fill" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z"/></svg>`;
  // Le téléphone du collègue sonne : le bouton devient « Intercepter » (** + extension), BZ Queue seulement
  const pickup =
    BRAND.callPickup && st === "ringing" && isExtension(c.number) && c.number.trim() !== settings.username;
  if (pickup) {
    call.classList.remove("green");
    call.classList.add("pickup");
    call.setAttribute("aria-label", `Intercepter l'appel de ${c.name}`);
    call.title = "Intercepter l'appel";
  }
  call.addEventListener("click", (e) => {
    e.stopPropagation();
    void startCall(pickup ? `${settings.pickupPrefix || "**"}${c.number.trim()}` : c.number);
  });
  li.append(av, who, call);
  li.addEventListener("click", () => {
    if (c.source === "pbx") {
      numberInput.value = c.number;
      showView("keypad");
    } else void editContact(c);
  });
  return li;
}

/** Ajout / modification d'un contact */
export async function editContact(c: Partial<Contact>) {
  const form = el("div", "contact-form");
  const name = el("input");
  name.placeholder = "Nom";
  name.value = c.name ?? "";
  const number = el("input");
  number.placeholder = "Numéro ou poste";
  number.inputMode = "tel";
  number.value = c.number ?? "";
  const blfLab = el("label", "check");
  const blf = el("input");
  blf.type = "checkbox";
  blf.checked = c.blf ?? isExtension(c.number ?? "");
  blfLab.append(blf, document.createTextNode(" Voyant d'occupation (extension interne)"));
  form.append(name, number, blfLab);

  // « Ajouter aux touches BLF » : seulement quand les touches programmables sont activées.
  // Modification : la case est cochée si le contact a déjà une touche ; décocher retire la touche,
  // changer le nom ou le numéro met la touche à jour.
  let addKey: HTMLInputElement | undefined;
  const keyIndex = (n: string) => (n.trim() ? loadKeys().findIndex((k) => k?.type === "contact" && k.number === n.trim()) : -1);
  const ownKey = c.id ? keyIndex(c.number ?? "") : -1;
  if (keysActive()) {
    const keyLab = el("label", "check");
    addKey = el("input");
    addKey.type = "checkbox";
    addKey.checked = ownKey >= 0;
    const keyTxt = el("span", undefined, "Ajouter aux touches BLF");
    keyLab.append(addKey, document.createTextNode(" "), keyTxt);
    if (ownKey >= 0) keyTxt.textContent = `Dans les touches BLF (touche ${ownKey + 1})`;
    else {
      // Nouveau numéro déjà programmé sur une autre touche : rien à ajouter
      let wanted = false; // choix de l'utilisateur, retrouvé si le numéro change encore
      addKey.addEventListener("change", () => (wanted = addKey!.checked));
      const sync = () => {
        const i = keyIndex(number.value);
        addKey!.disabled = i >= 0;
        addKey!.checked = i >= 0 || wanted;
        keyTxt.textContent = i >= 0 ? "Déjà dans les touches BLF" : "Ajouter aux touches BLF";
      };
      number.addEventListener("input", sync);
      sync();
    }
    form.append(keyLab);
  }

  if (c.id) {
    const del = el("button", "link danger", "Supprimer ce contact");
    del.type = "button";
    del.addEventListener("click", () => {
      deleteContact(c.id!);
      $("#sheet-cancel").click();
      afterContactsChanged();
    });
    form.append(del);
  }
  window.setTimeout(() => (c.name ? number : name).focus(), 50);
  if (!(await sheet({ title: c.id ? "Modifier le contact" : "Nouveau contact", body: form, ok: "Enregistrer" })))
    return;
  if (!number.value.trim()) {
    toast("Le numéro est obligatoire");
    return;
  }
  saveContact({ id: c.id, name: name.value, number: number.value, blf: blf.checked });
  let msg = "Contact enregistré";
  if (addKey && !addKey.disabled) {
    const internal = blf.checked;
    const key = {
      type: "contact" as const,
      label: name.value.trim() || number.value.trim(),
      number: number.value.trim(),
      internal,
      pickup: BRAND.callPickup && internal,
    };
    if (ownKey >= 0) {
      // Contact qui avait déjà une touche : mise à jour ou retrait
      setKey(ownKey, addKey.checked ? key : null);
      if (!addKey.checked) msg = `Contact enregistré, touche ${ownKey + 1} libérée`;
    } else if (addKey.checked) {
      // Première touche libre ; le voyant suit la case « Voyant d'occupation »
      const slots = loadKeys();
      const free = Array.from({ length: slotCount(slots) }, (_, i) => i).find((i) => !slots[i]);
      if (free === undefined) msg = "Contact enregistré — toutes les touches BLF sont déjà utilisées";
      else {
        setKey(free, key);
        msg = `Contact enregistré et ajouté à la touche ${free + 1}`;
      }
    }
  }
  afterContactsChanged(); // met aussi à jour les voyants suivis (touches comprises)
  renderKeys();
  toast(msg);
}

export function afterContactsChanged() {
  phone.setBlfTargets(allBlfTargets());
  renderContacts();
  renderParking();
  renderHistory();
}

export function initContacts() {
  $("#add-contact").addEventListener("click", () => void editContact({}));

  $("#contact-search").addEventListener("input", renderContacts);

  phone.onBlf = () => {
    if ($("#view-contacts").classList.contains("active")) renderContacts();
    renderParking();
    renderKeys();
  };
}
