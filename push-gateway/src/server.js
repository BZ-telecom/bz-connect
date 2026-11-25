// Démarrage de la passerelle. Toute la configuration passe par des variables d'environnement
// (voir ../README.md et bz-push-gateway.env.example).
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import { createApns } from "./apns.js";
import { createApp } from "./app.js";
import { createFcm } from "./fcm.js";
import { createStore } from "./store.js";
import { createWebPush, loadVapidKeys } from "./webpush.js";
import { createVoicemail } from "./voicemail.js";
import path from "node:path";

const env = process.env;
const need = (k) => {
  if (!env[k]) {
    console.error(`Variable d'environnement manquante : ${k}`);
    process.exit(1);
  }
  return env[k];
};

const config = {
  port: Number(env.PORT || 8095),
  host: env.HOST || "127.0.0.1",
  publicUrl: need("PUBLIC_URL").replace(/\/$/, ""), // ex. https://pbx.bztelecom.ca/bzpush
  domain: env.SIP_DOMAIN || "", // domaine par défaut des extensions (ex. pbx.bztelecom.ca)
  wakeKey: need("WAKE_KEY"),
  pushSecret: need("PUSH_SECRET"),
  allowRemoteWake: env.ALLOW_REMOTE_WAKE === "1",
  corsOrigin: env.CORS_ORIGIN || "*",
};

const senders = {};
if (env.APNS_KEY_FILE) {
  senders.apns = createApns({
    keyPem: fs.readFileSync(env.APNS_KEY_FILE, "utf8"),
    keyId: need("APNS_KEY_ID"),
    teamId: need("APNS_TEAM_ID"),
    bundleId: need("APNS_BUNDLE_ID"),
    sandbox: env.APNS_SANDBOX === "1",
  });
} else console.warn("APNs non configuré : pas de réveil iOS");

if (env.FCM_SERVICE_ACCOUNT_FILE) {
  senders.fcm = createFcm({ serviceAccount: JSON.parse(fs.readFileSync(env.FCM_SERVICE_ACCOUNT_FILE, "utf8")) });
} else console.warn("FCM non configuré : pas de réveil Android");

const dataFile = env.DATA_FILE || "/var/lib/bz-push-gateway/devices.json";
const dataDir = path.dirname(dataFile);
config.reportsFile = path.join(dataDir, "reports.log");

// Web Push (PWA / navigateurs) : toujours actif, clés VAPID générées au premier démarrage
senders.web = createWebPush({
  keys: loadVapidKeys(path.join(dataDir, "vapid.json")),
  subject: env.VAPID_SUBJECT || "mailto:support@bztelecom.ca",
});

const store = createStore(dataFile);
// Messagerie vocale visuelle : boîtes d'Asterisk sur ce serveur (VOICEMAIL_DIR=off pour désactiver)
const voicemail =
  env.VOICEMAIL_DIR === "off"
    ? undefined
    : createVoicemail({
        spoolDir: env.VOICEMAIL_DIR || "/var/spool/asterisk/voicemail",
        defaultContext: env.VOICEMAIL_CONTEXT || "default",
      });

const app = createApp({ config, store, senders, voicemail });
const server = http.createServer(app.handler);
server.listen(config.port, config.host, () =>
  console.log(`bz-push-gateway à l'écoute sur http://${config.host}:${config.port} (public : ${config.publicUrl})`),
);

// Écoute HTTPS publique facultative (serveur sans Apache/Nginx, ex. Asterisk de test) :
// les téléphones joignent directement https://<serveur>:PUBLIC_TLS_PORT.
// Les routes internes (/v1/wake…) restent refusées pour ces connexions (adresse non locale).
let tlsServer;
if (env.PUBLIC_TLS_PORT && env.TLS_CERT_FILE && env.TLS_KEY_FILE) {
  tlsServer = https.createServer(
    { cert: fs.readFileSync(env.TLS_CERT_FILE), key: fs.readFileSync(env.TLS_KEY_FILE) },
    app.handler,
  );
  tlsServer.listen(Number(env.PUBLIC_TLS_PORT), env.PUBLIC_HOST || "0.0.0.0", () =>
    console.log(`HTTPS public sur le port ${env.PUBLIC_TLS_PORT}`),
  );
}

const stop = () => {
  store.flush();
  senders.apns?.close();
  tlsServer?.close();
  server.close(() => process.exit(0));
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
