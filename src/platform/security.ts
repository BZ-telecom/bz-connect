// Politique de sécurité du contenu (CSP) : même si une faille permettait un jour d'injecter du
// HTML dans la page, le navigateur refuserait d'exécuter un script venu d'ailleurs.
//
// Ajoutée par le code (et non en dur dans index.html) parce que l'app Android de Capacitor
// insère elle-même un petit script dans la page : une CSP stricte le bloquerait. Sur le web,
// la PWA et l'app de bureau, elle s'applique dès le chargement de l'app.
//
// Production web : ajouter aussi l'en-tête HTTP « Content-Security-Policy » sur le serveur
// (voir docs/SECURITE.md), qui protège même avant le chargement du JavaScript.

export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'", // attributs style="" générés par l'app
  "img-src 'self' data: blob:", // photos de profil, codes QR
  "media-src 'self' blob: mediastream:", // voix des appels, enregistrements
  "font-src 'self' data:",
  "connect-src 'self' https: wss:", // PBX (WSS), provisioning et passerelle push (HTTPS uniquement)
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

export function applyContentSecurityPolicy() {
  const cap = (window as { Capacitor?: { isNativePlatform?(): boolean; getPlatform?(): string } }).Capacitor;
  if (cap?.isNativePlatform?.() && cap.getPlatform?.() === "android") return;
  if (document.querySelector('meta[http-equiv="Content-Security-Policy"]')) return;
  const m = document.createElement("meta");
  m.httpEquiv = "Content-Security-Policy";
  m.content = CSP;
  document.head.prepend(m);
}
