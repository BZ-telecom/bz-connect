import fs from "node:fs";
import { defineConfig } from "vite";

// Certificat auto-signé de développement (dossier certs/).
// Sur les autres appareils du réseau, les navigateurs n'autorisent le micro (getUserMedia)
// et la caméra (scan des codes QR) qu'en HTTPS : sans lui, l'app s'ouvre mais ne peut pas appeler.
const certDir = new URL("./certs/", import.meta.url);
const keyFile = new URL("dev-key.pem", certDir);
const certFile = new URL("dev-cert.pem", certDir);
const https = fs.existsSync(keyFile) && fs.existsSync(certFile)
  ? { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }
  : undefined;

export default defineConfig({
  // Chemins relatifs : nécessaire pour que le build fonctionne dans la WebView Capacitor
  base: "./",
  build: { outDir: "dist", target: "es2020" },
  // 0.0.0.0 : accessible depuis tous les appareils du réseau (téléphones, tablettes, autres PC)
  server: { host: "0.0.0.0", port: 5173, strictPort: true, https },
  preview: { host: "0.0.0.0", port: 4173, strictPort: true, https },
});
