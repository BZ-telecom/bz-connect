import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, test } from "node:test";
import { createApp, pushToken } from "../src/app.js";
import { createFcm } from "../src/fcm.js";
import { signJwt } from "../src/jwt.js";
import { createStore } from "../src/store.js";

const config = {
  publicUrl: "https://pbx.test/bzpush",
  domain: "pbx.test",
  wakeKey: "cle-interne",
  pushSecret: "secret-push",
  allowRemoteWake: false,
};
const sent = [];
let failNext = null;
const fakeSender = (platform) => ({
  async send(token, payload) {
    sent.push({ platform, token, payload });
    if (failNext) {
      const r = failNext;
      failNext = null;
      return r;
    }
    return { ok: true, status: 200, body: "" };
  },
});

let server, base, app;
before(async () => {
  app = createApp({
    config,
    store: createStore(null),
    senders: { apns: fakeSender("ios"), fcm: fakeSender("android") },
    log: { info() {}, warn() {}, error() {} },
  });
  server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  app.stop();
  server.close();
});

const json = (path, body, method = "POST") =>
  fetch(base + path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const form = (path, body, headers = {}) =>
  fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(body),
  });

const IOS_TOKEN = "a".repeat(64);
const AND_TOKEN = "fcm_" + "b".repeat(140);

test("JWT ES256 vérifiable avec la clé publique (format APNs)", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwt = signJwt({ alg: "ES256", kid: "ABC123" }, { iss: "TEAM", iat: 1 }, privateKey.export({ type: "pkcs8", format: "pem" }));
  const [h, p, s] = jwt.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "ABC123" });
  const ok = crypto.verify("sha256", Buffer.from(`${h}.${p}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"));
  assert.equal(ok, true);
  assert.equal(Buffer.from(s, "base64url").length, 64); // r||s brut, exigé par Apple
});

test("FCM : jeton OAuth puis message data haute priorité", async () => {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("oauth2")) return new Response(JSON.stringify({ access_token: "ya29.x", expires_in: 3600 }), { status: 200 });
    return new Response(JSON.stringify({ name: "projects/p/messages/1" }), { status: 200 });
  };
  const fcm = createFcm({
    serviceAccount: { project_id: "bz-phone", client_email: "svc@bz.iam", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) },
    fetchImpl: fakeFetch,
  });
  const r = await fcm.send("tok", { type: "incoming_call", n: 1 });
  assert.equal(r.ok, true);
  assert.match(String(calls[0].init.body), /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer/);
  assert.equal(calls[1].url, "https://fcm.googleapis.com/v1/projects/bz-phone/messages:send");
  assert.equal(calls[1].init.headers.authorization, "Bearer ya29.x");
  const msg = JSON.parse(calls[1].init.body).message;
  assert.deepEqual(msg.data, { type: "incoming_call", n: "1" }); // valeurs converties en chaînes
  assert.equal(msg.android.priority, "HIGH");
  await fcm.send("tok2", {});
  assert.equal(calls.length, 3, "le jeton OAuth est réutilisé");
});

test("enregistrement d'appareil : jeton HMAC obligatoire", async () => {
  const bad = await json("/v1/devices", { ext: "1001", domain: "pbx.test", auth: "faux", platform: "ios", token: IOS_TOKEN });
  assert.equal(bad.status, 403);
  const auth = pushToken(config.pushSecret, "1001", "pbx.test");
  for (const [platform, token] of [["ios", IOS_TOKEN], ["android", AND_TOKEN]]) {
    const r = await json("/v1/devices", { ext: "1001", domain: "pbx.test", auth, platform, token });
    assert.equal(r.status, 200);
  }
});

test("réveil sans appareil → none ; clé et origine vérifiées", async () => {
  assert.equal(await (await form("/v1/wake", { key: "cle-interne", ext: "2002" })).text(), "none");
  assert.equal((await form("/v1/wake", { key: "mauvaise", ext: "1001" })).status, 403);
  // Requête relayée par le reverse proxy (donc venant d'Internet) : refusée même avec la clé
  assert.equal((await form("/v1/wake", { key: "cle-interne", ext: "1001" }, { "x-forwarded-for": "203.0.113.9" })).status, 403);
});

test("parcours complet : réveil → push → prêt → FreePBX fait sonner", async () => {
  sent.length = 0;
  const id = await (await form("/v1/wake", { key: "cle-interne", ext: "1001", from: "4185551234", name: "Jean Gagnon" })).text();
  assert.match(id, /^[a-f0-9]{32}$/);
  assert.equal(sent.length, 2);
  const p = sent[0].payload;
  assert.equal(p.type, "incoming_call");
  assert.equal(p.id, id);
  assert.equal(p.name, "Jean Gagnon");
  assert.equal(p.gw, "https://pbx.test/bzpush");

  const st = () => fetch(`${base}/v1/calls/${id}?key=cle-interne`).then((r) => r.text());
  assert.equal(await st(), "waiting");
  assert.equal((await fetch(`${base}/v1/calls/${id}?key=x`)).status, 403);
  const ready = await (await fetch(`${base}/v1/calls/${id}/ready`, { method: "POST" })).json();
  assert.equal(ready.state, "ready");
  assert.equal(await st(), "ready");
});

test("refus depuis l'écran natif et annulation par l'appelant", async () => {
  const id1 = await (await form("/v1/wake", { key: "cle-interne", ext: "1001" })).text();
  await fetch(`${base}/v1/calls/${id1}/decline`, { method: "POST" });
  assert.equal(await (await fetch(`${base}/v1/calls/${id1}?key=cle-interne`)).text(), "declined");

  sent.length = 0;
  const id2 = await (await form("/v1/wake", { key: "cle-interne", ext: "1001" })).text();
  sent.length = 0;
  await form(`/v1/calls/${id2}/cancel`, { key: "cle-interne" });
  assert.equal((await (await fetch(`${base}/v1/calls/${id2}/status`)).json()).state, "cancelled");
  assert.ok(sent.every((s) => s.payload.type === "cancel" && s.payload.id === id2));
  assert.equal(sent.length, 2);
  assert.equal((await fetch(`${base}/v1/calls/${"0".repeat(32)}/status`)).status, 404);
});

test("jeton refusé par Apple (410) → appareil retiré", async () => {
  failNext = { ok: false, status: 410, body: '{"reason":"Unregistered"}', unregistered: true };
  sent.length = 0;
  await form("/v1/wake", { key: "cle-interne", ext: "1001" });
  sent.length = 0;
  await form("/v1/wake", { key: "cle-interne", ext: "1001" });
  assert.equal(sent.length, 1, "il ne reste qu'un appareil");
});
