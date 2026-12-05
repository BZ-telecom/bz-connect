// Plugin natif « BzCall » (native/ios, native/android), enregistré une seule fois pour toute l'app :
// Capacitor refuse (avec un avertissement) un second registerPlugin du même nom.
// Utilisé par platform/wake.ts (appels, push) et platform/secret-vault.ts (coffre des secrets).

import { registerPlugin } from "@capacitor/core";

export const BzCallNative = registerPlugin<Record<string, unknown>>("BzCall");
