import { logActivity } from "../services/activity";
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;

let toastTimer: number | undefined;

export function toast(msg: string, ms = 3500) {
  logActivity("info", "message", msg); // tout message montré à l'utilisateur va dans le journal du support
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), ms);
}

interface SheetOptions {
  title: string;
  body: HTMLElement | string;
  ok?: string; // libellé du bouton principal
  cancel?: string | false; // false = pas de bouton Annuler
  danger?: boolean; // bouton principal en contour rouge (automatique pour « Fermer »)
}

/** Affiche une fenêtre modale ; résout true si l'utilisateur valide. */
export function sheet(opts: SheetOptions): Promise<boolean> {
  const root = $("#sheet");
  $("#toast").hidden = true; // ne pas laisser un message par-dessus la fenêtre
  $("#sheet-title").textContent = opts.title;
  const body = $("#sheet-body");
  body.innerHTML = "";
  if (typeof opts.body === "string") body.textContent = opts.body;
  else body.appendChild(opts.body);
  const ok = $<HTMLButtonElement>("#sheet-ok");
  const cancel = $<HTMLButtonElement>("#sheet-cancel");
  ok.textContent = opts.ok ?? "OK";
  ok.hidden = false; // une fenêtre précédente (activation en cours) a pu le masquer
  // Tout bouton « Fermer » : contour rouge (pas plein)
  ok.classList.toggle("btn-close", !!opts.danger || ok.textContent === "Fermer");
  cancel.hidden = opts.cancel === false;
  cancel.textContent = typeof opts.cancel === "string" ? opts.cancel : "Annuler";
  cancel.classList.toggle("btn-close", cancel.textContent === "Fermer");
  root.hidden = false;
  return new Promise((resolve) => {
    const done = (v: boolean) => {
      root.hidden = true;
      ok.onclick = cancel.onclick = null;
      resolve(v);
    };
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
  });
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Liste de choix dans une fenêtre : un clic choisit et ferme. */
export async function choose<T extends string>(
  title: string,
  items: { value: T; label: string; hint?: string; cls?: string; dot?: string; active?: boolean }[],
): Promise<T | undefined> {
  let picked: T | undefined;
  const list = el("div", "status-list");
  for (const it of items) {
    const b = el("button", `status-opt ${it.cls ?? ""} ${it.active ? "active" : ""}`);
    b.type = "button";
    if (it.dot) {
      const d = el("span", "status-dot");
      d.dataset.presence = it.dot;
      b.append(d);
    }
    const txt = el("span");
    txt.append(el("strong", undefined, it.label));
    if (it.hint) txt.append(el("small", undefined, it.hint));
    b.append(txt);
    b.addEventListener("click", () => {
      picked = it.value;
      $<HTMLButtonElement>("#sheet-ok").click();
    });
    list.append(b);
  }
  const ok = await sheet({ title, body: list, ok: "Fermer", cancel: false });
  return ok ? picked : undefined;
}
