// Traduction de l'interface (français → anglais).
//
// Le français reste la langue source dans le code et le HTML. En anglais, un observateur
// traduit à la volée tout texte affiché (contenu, placeholder, aria-label, title, alt) :
// - textes fixes : dictionnaire EN (« Réglages » → « Settings ») ;
// - textes avec une partie variable : motifs (« Extension 7001 » → « Extension 7001 »,
//   « Nouvelle tentative dans 12 s… » → « Retrying in 12 s… »).
// Le texte français d'origine est mémorisé pour pouvoir revenir au français à chaud.

import { EN, EN_PATTERNS } from "./en";

export type UiLang = "fr" | "en";

let lang: UiLang = "fr";
const ATTRS = ["placeholder", "aria-label", "title", "alt"] as const;

/** Texte d'origine (français) de chaque nœud / attribut traduit, et dernière valeur écrite. */
const origText = new WeakMap<Node, string>();
const written = new WeakMap<Node, string>();
const origAttr = new WeakMap<Element, Map<string, string>>();
const writtenAttr = new WeakMap<Element, Map<string, string>>();

export const currentLang = () => lang;

/** Traduit une chaîne (utilisable directement dans le code). */
export function t(fr: string): string {
  if (lang === "fr" || !fr) return fr;
  const lead = fr.match(/^\s*/)![0];
  const trail = fr.match(/\s*$/)![0];
  const core = fr.trim();
  if (!core) return fr;
  const direct = EN[core];
  if (direct !== undefined) return lead + direct + trail;
  for (const [re, rep] of EN_PATTERNS) {
    const m = core.match(re);
    if (m) {
      const out =
        typeof rep === "function" ? rep(...m.slice(1)) : rep.replace(/\$(\d)/g, (_, i) => tSub(m[Number(i)] ?? ""));
      return lead + out + trail;
    }
  }
  // Texte composé (« 7001 · Disponible », « Erreur — Connexion perdue ») : partie par partie
  for (const sep of [" · ", " — ", " : "]) {
    if (core.includes(sep)) {
      const parts = core.split(sep);
      const tr = parts.map((x) => t(x));
      if (tr.some((x, i) => x !== parts[i])) return lead + tr.join(sep) + trail;
    }
  }
  return fr;
}

/** Les morceaux variables d'un motif peuvent eux-mêmes être traduisibles (« Absent », « Occupé »…) */
const tSub = (s: string) => EN[s.trim()] ?? s;

function translateTextNode(n: Text) {
  const cur = n.data;
  if (written.get(n) === cur) return; // c'est nous qui l'avons écrit
  // Nouveau texte (écrit par l'app) : c'est la nouvelle source française
  origText.set(n, cur);
  const out = t(cur);
  if (out !== cur) {
    written.set(n, out);
    n.data = out;
  } else written.delete(n);
}

function translateAttrs(e: Element) {
  for (const a of ATTRS) {
    const cur = e.getAttribute(a);
    if (cur === null) continue;
    const w = writtenAttr.get(e);
    if (w?.get(a) === cur) continue;
    let o = origAttr.get(e);
    if (!o) origAttr.set(e, (o = new Map()));
    o.set(a, cur);
    const out = t(cur);
    if (out !== cur) {
      let wm = w;
      if (!wm) writtenAttr.set(e, (wm = new Map()));
      wm.set(a, out);
      e.setAttribute(a, out);
    }
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return translateTextNode(root as Text);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (el.closest("[data-no-i18n], script, style, textarea")) return;
  translateAttrs(el);
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null = tw.nextNode();
  while (n) {
    if (n.nodeType === Node.ELEMENT_NODE) {
      const e = n as Element;
      if (e.matches("[data-no-i18n], script, style, textarea")) {
        n = nextSkippingChildren(tw);
        continue;
      }
      translateAttrs(e);
    } else translateTextNode(n as Text);
    n = tw.nextNode();
  }
}

function nextSkippingChildren(tw: TreeWalker): Node | null {
  let n: Node | null = tw.currentNode;
  while (n) {
    const s = tw.nextSibling();
    if (s) return s;
    n = tw.parentNode();
  }
  return null;
}

/** Remet tous les textes traduits en français. */
function restoreFrench(root: Node) {
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n: Node | null = tw.currentNode;
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      const o = origText.get(n);
      if (o !== undefined && written.get(n) === (n as Text).data) (n as Text).data = o;
      written.delete(n);
    } else {
      const e = n as Element;
      const o = origAttr.get(e);
      const w = writtenAttr.get(e);
      o?.forEach((v, a) => {
        if (w?.get(a) === e.getAttribute(a)) e.setAttribute(a, v);
      });
      writtenAttr.delete(e);
    }
    n = tw.nextNode();
  }
}

let observer: MutationObserver | undefined;

export function setLang(next: UiLang) {
  if (next === lang && observer) return;
  const prev = lang;
  lang = next;
  document.documentElement.lang = next === "en" ? "en-CA" : "fr-CA";
  if (prev === "en" && next === "fr") restoreFrench(document.body);
  if (next === "en") {
    walk(document.body);
    if (!observer) {
      observer = new MutationObserver((muts) => {
        if (lang !== "en") return;
        for (const m of muts) {
          if (m.type === "characterData") translateTextNode(m.target as Text);
          else if (m.type === "attributes") translateAttrs(m.target as Element);
          else m.addedNodes.forEach((x) => walk(x));
        }
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...ATTRS],
      });
    }
  }
  document.title = next === "en" ? "BZ Connect" : "BZ Connect";
}

/** Locale pour les dates et l'ordre alphabétique. */
export const locale = () => (lang === "en" ? "en-CA" : "fr-CA");
