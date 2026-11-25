// « Rechercher des mises à jour »
//  - app de bureau : electron-updater (télécharge l'installateur, puis redémarre l'app) ;
//  - web / PWA : compare le fichier de l'app publié sur le serveur avec celui chargé ;
//  - iPhone / Android : les mises à jour passent par l'App Store / Google Play.

export interface UpdateCheck {
  status: "available" | "latest" | "dev" | "unavailable" | "error" | "store";
  current: string;
  latest?: string;
  error?: string;
}

interface DesktopUpdater {
  checkUpdate?(): Promise<UpdateCheck>;
  installUpdate?(): Promise<boolean>;
  onUpdateProgress?(cb: (percent: number) => void): void;
}
const desktop = () => (window as { bzDesktop?: DesktopUpdater }).bzDesktop;

/** Fichier principal de l'app (« assets/index-AbC123.js ») dans une page */
const mainScript = (html: string) => html.match(/assets\/index-[\w-]+\.js/)?.[0];

export async function checkForUpdate(current: string, isNative: boolean): Promise<UpdateCheck> {
  const d = desktop();
  if (d?.checkUpdate) return d.checkUpdate();
  if (isNative) return { status: "store", current };
  const loaded = [...document.querySelectorAll<HTMLScriptElement>("script[src]")]
    .map((sc) => mainScript(sc.src))
    .find(Boolean);
  if (!loaded) return { status: "dev", current };
  try {
    const res = await fetch(`./index.html?v=${Date.now()}`, { cache: "no-store" });
    const published = mainScript(await res.text());
    if (!published) return { status: "error", current, error: "page de l'app illisible" };
    return { status: published !== loaded ? "available" : "latest", current };
  } catch (e) {
    return { status: "error", current, error: (e as Error).message };
  }
}

export async function installUpdate(onProgress: (percent: number) => void): Promise<void> {
  const d = desktop();
  if (d?.installUpdate) {
    d.onUpdateProgress?.(onProgress);
    await d.installUpdate(); // l'app redémarre d'elle-même
    return;
  }
  // Web / PWA : nouveau service worker puis rechargement (les fichiers sont pris sur le réseau)
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  await reg?.update().catch(() => {});
  location.reload();
}
