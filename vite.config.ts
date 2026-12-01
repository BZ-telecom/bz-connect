import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

// Certificat auto-signé de développement (dossier certs/).
// Sur les autres appareils du réseau, les navigateurs n'autorisent le micro (getUserMedia)
// et la caméra (scan des codes QR) qu'en HTTPS : sans lui, l'app s'ouvre mais ne peut pas appeler.
const certDir = new URL("./certs/", import.meta.url);
const keyFile = new URL("dev-key.pem", certDir);
const certFile = new URL("dev-cert.pem", certDir);
const https = fs.existsSync(keyFile) && fs.existsSync(certFile)
  ? { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }
  : undefined;

const pkg = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

// index.html est découpé par écran dans src/views/ (clavier, contacts, réglages, appel…).
// Chaque ligne « <!-- @include views/xxx.html --> » est remplacée par le fichier, au build comme
// en développement : la page finale est identique à l'ancien index.html d'un seul bloc.
const SRC = fileURLToPath(new URL("./src/", import.meta.url));
const VIEWS = path.join(SRC, "views");
const INCLUDE = /^[ \t]*<!-- @include ([\w./-]+\.html) -->\r?$/gm;

function htmlIncludes(): Plugin {
  const expand = (html: string, depth = 0): string => {
    if (depth > 5) throw new Error("@include : imbrication trop profonde");
    return html.replace(INCLUDE, (_line, file: string) => {
      const full = path.resolve(SRC, file);
      if (!full.startsWith(VIEWS)) throw new Error(`@include hors de src/views : ${file}`);
      return expand(fs.readFileSync(full, "utf8").replace(/\r?\n$/, ""), depth + 1);
    });
  };
  return {
    name: "bz-html-includes",
    transformIndexHtml: { order: "pre", handler: (html) => expand(html) },
    // Un fichier de src/views modifié en développement : recharger la page
    handleHotUpdate({ file, server }) {
      if (path.resolve(file).startsWith(VIEWS) && file.endsWith(".html")) {
        server.ws.send({ type: "full-reload" });
        return [];
      }
    },
  };
}

export default defineConfig({
  plugins: [htmlIncludes()],
  // Version unique : celle de package.json (src/config/version.ts)
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // Chemins relatifs : nécessaire pour que le build fonctionne dans la WebView Capacitor
  base: "./",
  build: { outDir: "dist", target: "es2020" },
  // 0.0.0.0 : accessible depuis tous les appareils du réseau (téléphones, tablettes, autres PC)
  server: { host: "0.0.0.0", port: 5173, strictPort: true, https },
  preview: { host: "0.0.0.0", port: 4173, strictPort: true, https },
});
