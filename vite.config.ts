import fs from "node:fs";
import { defineConfig } from "vite";

const certDir = new URL("./certs/", import.meta.url);
const keyFile = new URL("dev-key.pem", certDir);
const certFile = new URL("dev-cert.pem", certDir);
const https = fs.existsSync(keyFile) && fs.existsSync(certFile)
  ? { key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }
  : undefined;

export default defineConfig({
  base: "./",
  build: { outDir: "dist", target: "es2020" },
  server: { host: "0.0.0.0", port: 5173, strictPort: true, https },
  preview: { host: "0.0.0.0", port: 4173, strictPort: true, https },
});
