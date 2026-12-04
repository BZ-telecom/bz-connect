import { REG_LABEL } from "../../app/connection";
import { phone, setSettings, settings } from "../../app/state";
import {
  accountLabel,
  isComplete,
  listAccounts,
  saveSettings,
  type Presence,
  type Settings,
} from "../../data/settings";
import type { RegState } from "../../sip/phone";
import { $, choose, el, sheet, toast } from "../dom";
import { renderIdentity } from "../identity";
import { showView } from "../navigation";

// L'état est gardé dans le compte (appareil) et envoyé au PBX par les codes étoile de FreePBX :
//   *78 / *79 ne pas déranger · *72 / *73 renvoi toujours · *90 / *91 si occupé · *52 / *53 si pas de réponse
//   *351 / *352 / *353 statut disponible / absent / ne pas déranger (voir freepbx/extensions_custom.conf)
// L'app refuse aussi elle-même les appels en « Ne pas déranger » (fonctionne même sans les codes).

// (fonction plutôt que constante : utilisable dès le démarrage, avant cette ligne)
function statusTable(): Record<Presence, { label: string; hint: string; code: string }> {
  return {
    available: { label: "Disponible", hint: "Tu reçois tes appels normalement", code: "*351" },
    away: { label: "Absent", hint: "Tes collègues voient que tu n'es pas à ton poste", code: "*352" },
    dnd: { label: "Ne pas déranger (DND)", hint: "Les appels vont directement à la messagerie vocale", code: "*353" },
  };
}

export function currentPresence(): Presence {
  return settings.dnd ? "dnd" : settings.presence === "dnd" ? "available" : settings.presence;
}

export function statusLabel(p: Presence) {
  return p === "dnd" ? "DND" : statusTable()[p].label;
}

export let pendingLineSync = false;

function saveLine(patch: Partial<Settings>) {
  setSettings({ ...settings, ...patch });
  saveSettings(settings);
  phone.dnd = settings.dnd;
  renderLine();
  renderIdentity();
}

/** Envoie des codes de service au PBX, l'un après l'autre. */
async function pbxCodes(codes: string[]) {
  if (!settings.pbxCodes || !codes.length) return;
  if (phone.regState !== "registered") {
    pendingLineSync = true;
    return;
  }
  for (const code of codes) {
    try {
      const ok = await phone.featureCode(code);
      if (!ok) toast(`Le PBX n'a pas confirmé le code ${code}`, 5000);
    } catch (e) {
      toast((e as Error).message);
    }
  }
}

/** Après une reconnexion : renvoie au PBX l'état choisi pendant qu'on était hors ligne. */
export function syncLineToPbx() {
  pendingLineSync = false;
  const f = settings.forward;
  void pbxCodes([
    settings.dnd ? "*78" : "*79",
    statusTable()[currentPresence()].code,
    f.alwaysOn && f.always ? `*72${f.always}` : "*73",
    f.busyOn && f.busy ? `*90${f.busy}` : "*91",
    f.noAnswerOn && f.noAnswer ? `*52${f.noAnswer}` : "*53",
  ]);
}

export async function setDnd(on: boolean) {
  if (on === settings.dnd) return;
  saveLine({ dnd: on });
  toast(on ? "DND activé : tes appels vont à la messagerie vocale" : "DND désactivé");
  await pbxCodes([on ? "*78" : "*79", statusTable()[currentPresence()].code]);
}

async function setPresence(p: Presence) {
  if (p === "dnd") return setDnd(true);
  const wasDnd = settings.dnd;
  saveLine({ presence: p, dnd: false });
  toast(`Statut : ${statusLabel(p)}`);
  await pbxCodes([...(wasDnd ? ["*79"] : []), statusTable()[p].code]);
}

function forwardSummary(): string {
  const f = settings.forward;
  const parts: string[] = [];
  if (f.alwaysOn && f.always) parts.push(`Toujours → ${f.always}`);
  if (f.busyOn && f.busy) parts.push(`Si occupé → ${f.busy}`);
  if (f.noAnswerOn && f.noAnswer) parts.push(`Si pas de réponse → ${f.noAnswer}`);
  return parts.join(" · ") || "Désactivé";
}

export function renderRegText() {
  const st = phone.regState as RegState;
  $("#reg-text").textContent = REG_LABEL[st];
  const pill = $("#reg-pill");
  pill.classList.toggle("dnd", settings.dnd);
  let tag = pill.querySelector<HTMLElement>(".dnd-tag");
  if (settings.dnd && !tag) {
    tag = el("span", "dnd-tag", "DND");
    pill.append(tag);
  } else if (!settings.dnd) tag?.remove();
  // Clavier teinté en rouge + bandeau tant que le DND est actif
  document.body.classList.toggle("dnd-on", settings.dnd);
  const banner = document.querySelector<HTMLButtonElement>("#dnd-banner");
  if (banner) banner.hidden = !settings.dnd;
}

export function renderLine() {
  const has = isComplete(settings);
  $("#line-prefs").hidden = !has;
  const p = currentPresence();
  $("#pref-status-val").textContent = statusLabel(p);
  $("#pref-status-dot").dataset.presence = p;
  $<HTMLInputElement>("#pref-dnd").checked = settings.dnd;
  $("#pref-forward-val").textContent = forwardSummary();
  const n = listAccounts().length;
  $("#pref-accounts-val").textContent =
    n > 1 ? `${n} comptes · actif : ${accountLabel(settings)}` : "Changer de compte, ajouter un compte";
  $<HTMLButtonElement>("#side-switch").hidden = !has;
  $<HTMLButtonElement>("#side-logout").hidden = !has;
  renderRegText();
}

export async function statusSheet() {
  if (!isComplete(settings)) return showView("settings");
  const cur = currentPresence();
  const p = await choose<Presence>(
    "Mon statut",
    (Object.keys(statusTable()) as Presence[]).map((k) => ({
      value: k,
      label: statusTable()[k].label,
      hint: statusTable()[k].hint,
      dot: k,
      active: k === cur,
    })),
  );
  if (p && p !== cur) await setPresence(p);
}

export async function forwardSheet() {
  if (!isComplete(settings)) return;
  const f = { ...settings.forward };
  const body = el("div");
  const rows: {
    key: "always" | "busy" | "noAnswer";
    label: string;
    hint: string;
    on: HTMLInputElement;
    num: HTMLInputElement;
  }[] = [];
  for (const [key, label, hint] of [
    ["always", "Toujours", "Tous les appels sont renvoyés"],
    ["busy", "Si occupé", "Quand tu es déjà en ligne"],
    ["noAnswer", "Si pas de réponse", "Après quelques sonneries"],
  ] as const) {
    const row = el("div", "fwd-row");
    const txt = el("div");
    txt.append(el("strong", undefined, label), el("small", undefined, hint));
    const on = el("input", "switch");
    on.type = "checkbox";
    on.checked = f[`${key}On`];
    on.setAttribute("aria-label", label);
    const num = el("input");
    num.type = "tel";
    num.inputMode = "tel";
    num.placeholder = "Numéro de renvoi (ex. 5145551234)";
    num.value = f[key];
    num.hidden = !on.checked;
    on.addEventListener("change", () => {
      num.hidden = !on.checked;
      if (on.checked) num.focus();
    });
    row.append(txt, on, num);
    body.append(row);
    rows.push({ key, label, hint, on, num });
  }
  body.append(
    el(
      "p",
      "sheet-note",
      settings.pbxCodes
        ? "Le renvoi est fait par le PBX : il fonctionne même quand l'app est fermée."
        : "Les codes du PBX sont désactivés pour ce compte : le renvoi n'est pas appliqué.",
    ),
  );
  if (!(await sheet({ title: "Renvoi d'appel", body, ok: "Enregistrer" }))) return;
  const codes: string[] = [];
  const offCode = { always: "*73", busy: "*91", noAnswer: "*53" };
  const onCode = { always: "*72", busy: "*90", noAnswer: "*52" };
  for (const r of rows) {
    const number = r.num.value.replace(/[^\d*#+]/g, "");
    const on = r.on.checked && !!number;
    if (r.on.checked && !number) toast(`${r.label} : numéro manquant, renvoi non activé`);
    const wasOn = settings.forward[`${r.key}On`];
    if (on && (!wasOn || number !== settings.forward[r.key])) codes.push(onCode[r.key] + number);
    if (!on && wasOn) codes.push(offCode[r.key]);
    f[r.key] = number;
    f[`${r.key}On`] = on;
  }
  saveLine({ forward: f });
  if (codes.length) toast(`Renvoi d'appel : ${forwardSummary()}`);
  await pbxCodes(codes);
}
