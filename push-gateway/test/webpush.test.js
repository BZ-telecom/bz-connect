import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { createApp, pushToken } from "../src/app.js";
import { createStore } from "../src/store.js";
import { createWebPush, encryptPayload, loadVapidKeys } from "../src/webpush.js";

/** Côté navigateur : déchiffrement RFC 8291 (pour vérifier notre chiffrement) */
function decrypt(body, uaEcdh, authSecret) {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const shared = uaEcdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaEcdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([d.update(ciphertext.subarray(0, ciphertext.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, "délimiteur de dernier enregistrement");
  return plain.subarray(0, plain.length - 1).toString();
}

function browserSubscription() {
  const ua = crypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    ua,
    auth,
    sub: { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: ua.getPublicKey("base64url"), auth: auth.toString("base64url") } },
  };
}

test("chiffrement aes128gcm déchiffrable par le navigateur", () => {
  const { ua, auth, sub } = browserSubscription();
  const msg = JSON.stringify({ type: "incoming_call", id: "x", name: "Jean Gagnon" });
  const body = encryptPayload(msg, sub.keys);
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(decrypt(body, ua, auth), msg);
});

test("envoi : en-têtes VAPID valides et contenu chiffré", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vapid-"));
  const keys = loadVapidKeys(path.join(dir, "vapid.json"));
  assert.deepEqual(loadVapidKeys(path.join(dir, "vapid.json")), keys, "clés conservées");
  const { ua, auth, sub } = browserSubscription();
  let seen;
  const wp = createWebPush({
    keys,
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return new Response("", { status: 201 });
    },
  });
  const r = await wp.send(sub, { type: "incoming_call", id: "abc" }, { topic: "abc" });
  assert.equal(r.ok, true);
  assert.equal(seen.init.headers["content-encoding"], "aes128gcm");
  assert.equal(seen.init.headers.urgency, "high");
  const [, jwt, k] = seen.init.headers.authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, p, sgn] = jwt.split(".");
  const claims = JSON.parse(Buffer.from(p, "base64url"));
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  // Signature vérifiable avec la clé publique VAPID
  const pub = Buffer.from(keys.publicKey, "base64url");
  const pubKey = crypto.createPublicKey({
    key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") },
    format: "jwk",
  });
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key: pubKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sgn, "base64url")));
  assert.equal(JSON.parse(decrypt(Buffer.from(seen.init.body), ua, auth)).id, "abc");
});

// ---- Passerelle : abonnement web, réveil, rapports
const config = { publicUrl: "https://gw.test", domain: "pbx.test", wakeKey: "k", pushSecret: "s", reportsFile: path.join(os.tmpdir(), `reports-${process.pid}.log`) };
const webSent = [];
let server, base, app;
before(async () => {
  app = createApp({
    config,
    store: createStore(null),
    senders: { web: { publicKey: "PUBKEY", send: async (sub, payload) => (webSent.push({ sub, payload }), { ok: true, status: 201 }) } },
    log: { info() {}, warn() {}, error() {} },
  });
  server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  app.stop();
  server.close();
  fs.rmSync(config.reportsFile, { force: true });
});
const post = (p, body, type = "json") =>
  fetch(base + p, {
    method: "POST",
    headers: { "content-type": type === "json" ? "application/json" : "application/x-www-form-urlencoded" },
    body: type === "json" ? JSON.stringify(body) : new URLSearchParams(body),
  });

test("navigateur : clé VAPID, abonnement, réveil par push web", async () => {
  assert.equal(await (await fetch(`${base}/v1/webpush/key`)).text(), "PUBKEY");
  const { sub } = browserSubscription();
  const auth = pushToken("s", "7001", "pbx.test");
  assert.equal((await post("/v1/devices", { ext: "7001", domain: "pbx.test", auth, platform: "web", token: sub.endpoint, sub: { endpoint: "http://x", keys: sub.keys } })).status, 400);
  assert.equal((await post("/v1/devices", { ext: "7001", domain: "pbx.test", auth, platform: "web", token: sub.endpoint, sub })).status, 200);
  const id = await (await post("/v1/wake", { key: "k", ext: "7001", from: "1005", name: "Sophie" }, "form")).text();
  assert.match(id, /^[a-f0-9]{32}$/);
  assert.equal(webSent[0].sub.endpoint, sub.endpoint);
  assert.equal(webSent[0].payload.name, "Sophie");
});

test("rapports de plantage : authentifiés, enregistrés, limités", async () => {
  const auth = pushToken("s", "7001", "pbx.test");
  assert.equal((await post("/v1/report", { ext: "7001", domain: "pbx.test", auth: "faux", report: { message: "x" } })).status, 403);
  assert.equal((await post("/v1/report", { ext: "7001", domain: "pbx.test", auth, report: { message: "TypeError: boum", kind: "js" } })).status, 200);
  const line = JSON.parse(fs.readFileSync(config.reportsFile, "utf8").trim().split("\n")[0]);
  assert.equal(line.account, "7001@pbx.test");
  assert.equal(line.message, "TypeError: boum");
  let last;
  for (let i = 0; i < 31; i++) last = await post("/v1/report", { ext: "7001", domain: "pbx.test", auth, report: { message: `e${i}` } });
  assert.equal(last.status, 429);
});
