// Web Push (RFC 8030 / 8291 / 8292) sans dépendance : notifications d'appel vers les navigateurs
// et les PWA (Chrome, Edge, Firefox, Safari / iPhone en PWA).
// - VAPID : identification du serveur par un jeton ES256
// - aes128gcm : chiffrement du contenu pour l'abonnement (clés p256dh + auth du navigateur)
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { b64url, signJwt } from "./jwt.js";

/** Clés VAPID : générées au premier démarrage puis conservées (sinon les abonnements cassent). */
export function loadVapidKeys(file) {
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const keys = { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(ecdh.getPrivateKey()) };
  if (file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  }
  return keys;
}

/** Clé privée VAPID (format brut) → PEM utilisable par crypto.sign */
function vapidPem({ publicKey, privateKey }) {
  const pub = Buffer.from(publicKey, "base64url");
  const jwk = {
    kty: "EC",
    crv: "P-256",
    d: privateKey,
    x: b64url(pub.subarray(1, 33)),
    y: b64url(pub.subarray(33, 65)),
  };
  return crypto.createPrivateKey({ key: jwk, format: "jwk" }).export({ type: "pkcs8", format: "pem" });
}

/** Chiffre `payload` pour un abonnement (RFC 8291, aes128gcm, un seul enregistrement). */
export function encryptPayload(payload, { p256dh, auth }, { salt = crypto.randomBytes(16), serverEcdh } = {}) {
  const uaPublic = Buffer.from(p256dh, "base64url");
  const authSecret = Buffer.from(auth, "base64url");
  const ecdh = serverEcdh ?? crypto.createECDH("prime256v1");
  if (!serverEcdh) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const plain = Buffer.concat([Buffer.from(payload), Buffer.from([2])]); // 0x02 : dernier enregistrement
  const body = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

export function createWebPush({ keys, subject = "mailto:support@bztelecom.ca", fetchImpl = fetch }) {
  const pem = vapidPem(keys);
  const jwtCache = new Map(); // origine du service push → { jwt, exp }

  function vapidHeader(endpoint) {
    const aud = new URL(endpoint).origin;
    const now = Math.floor(Date.now() / 1000);
    let c = jwtCache.get(aud);
    if (!c || c.exp - now < 600) {
      const exp = now + 12 * 3600;
      c = { jwt: signJwt({ typ: "JWT", alg: "ES256" }, { aud, exp, sub: subject }, pem), exp };
      jwtCache.set(aud, c);
    }
    return `vapid t=${c.jwt}, k=${keys.publicKey}`;
  }

  /** @param sub abonnement du navigateur { endpoint, keys: { p256dh, auth } } */
  async function send(sub, payload, { ttl = 30, urgency = "high", topic } = {}) {
    try {
      const body = encryptPayload(JSON.stringify(payload), sub.keys);
      const headers = {
        authorization: vapidHeader(sub.endpoint),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(ttl),
        urgency,
      };
      if (topic) headers.topic = topic; // remplace une notification encore en attente
      const res = await fetchImpl(sub.endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(5000) });
      return { ok: res.status >= 200 && res.status < 300, status: res.status, body: await res.text(), unregistered: res.status === 404 || res.status === 410 };
    } catch (e) {
      return { ok: false, status: 0, body: e.message };
    }
  }

  return { send, publicKey: keys.publicKey };
}
