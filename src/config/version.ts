// Version de l'app : lue dans package.json au moment du build (vite.config.ts),
// pour que l'écran Réglages affiche toujours la version réellement installée.
declare const __APP_VERSION__: string;
export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";
