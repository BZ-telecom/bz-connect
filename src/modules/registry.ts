// Registre des modules de l'app.
//
// Chaque module déclare ce qui lui appartient (onglet, vue, boutons). Un module de base
// n'a pas de droit associé et reste toujours affiché. Un module activable est lié à un droit
// (voir features.ts) : quand ce droit est coupé, tout ce qu'il possède disparaît
// (attribut data-module-off, masqué par le CSS), pas seulement grisé.
//
// Tous les modules sont démarrés, même coupés : le code est inclus dans l'app (pas de code
// téléchargé, règle Apple) et un droit peut revenir sans redémarrer.
//
// Masquer n'est pas interdire : un code * tapé au clavier passe toujours. Le blocage réel
// d'une fonction se fait aussi côté FreePBX.

import { phone } from "../app/state";
import { isEnabled, onFeaturesChange, type Feature } from "./features";

export interface AppModule {
  /** Nom court, pour le diagnostic */
  id: string;
  /** Droit qui active le module ; absent = module de base, toujours actif */
  feature?: Feature;
  /** Branche les écouteurs du module (appelé une seule fois, au lancement) */
  init?: () => void;
  /** Vues possédées : onglet [data-view=…] et section #view-… */
  views?: string[];
  /** Autres éléments possédés (sélecteurs CSS) */
  ui?: string[];
  /**
   * Éléments de l'écran d'appel. Si le droit est coupé pendant un appel, ils restent
   * jusqu'à la fin des appels : on n'interrompt pas un transfert ou une conférence en cours.
   */
  callUi?: string[];
}

const OFF = "data-module-off";

let modules: readonly AppModule[] = [];
let onViewDisabled: (view: string) => void = () => {};

export const moduleEnabled = (m: AppModule) => !m.feature || isEnabled(m.feature);

/** Faux si la vue appartient à un module coupé (protège aussi les liens directs). */
export function isViewEnabled(view: string): boolean {
  return !modules.some((m) => m.views?.includes(view) && !moduleEnabled(m));
}

function mark(selector: string, off: boolean) {
  document.querySelectorAll(selector).forEach((e) => e.toggleAttribute(OFF, off));
}

/** Applique les droits en vigueur à l'interface. */
export function applyModuleVisibility() {
  const inCall = phone.allCalls.length > 0;
  for (const m of modules) {
    if (!m.feature) continue;
    const off = !isEnabled(m.feature);
    for (const v of m.views ?? []) {
      mark(`.tabs [data-view="${v}"]`, off);
      mark(`#view-${v}`, off);
    }
    for (const s of m.ui ?? []) mark(s, off);
    // Pendant un appel, on peut rendre un bouton mais pas en retirer un
    for (const s of m.callUi ?? []) if (!off || !inCall) mark(s, off);
  }
  const view = document.body.dataset.view;
  if (view && !isViewEnabled(view)) onViewDisabled(view);
}

/**
 * Démarre les modules dans l'ordre donné, puis applique les droits.
 * `opts.onViewDisabled` : appelé quand la vue affichée appartient à un module qui vient d'être coupé.
 */
export function startModules(list: readonly AppModule[], opts: { onViewDisabled?: (view: string) => void } = {}) {
  modules = list;
  if (opts.onViewDisabled) onViewDisabled = opts.onViewDisabled;
  for (const m of list) m.init?.();
  applyModuleVisibility();
  onFeaturesChange(applyModuleVisibility);
}

/** État des modules, pour le rapport au support */
export const moduleStates = () =>
  modules.map((m) => ({ id: m.id, feature: m.feature ?? null, enabled: moduleEnabled(m) }));
