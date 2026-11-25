import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { createApp, pushToken } from "../src/app.js";
import { createStore } from "../src/store.js";
import { createVoicemail } from "../src/voicemail.js";

const config = { publicUrl: "https://pbx.test/bzpush", domain: "pbx.test", wakeKey: "k", pushSecret: "secret-push" };
const spool = fs.mkdtempSync(path.join(os.tmpdir(), "vm-"));
const inbox = path.join(spool, "default", "7001", "INBOX");
fs.mkdirSync(inbox, { recursive: true });
fs.writeFileSync(path.join(inbox, "msg0000.txt"), '[message]\norigmailbox=7001\ncallerid="Jean Tremblay" <4185551234>\norigtime=1795400000\nduration=12\n');
fs.writeFileSync(path.join(inbox, "msg0000.wav"), Buffer.from("RIFF0000WAVEfake"));
fs.writeFileSync(path.join(inbox, "msg0001.txt"), "[message]\ncallerid=5145550000\norigtime=1795500000\nduration=4\n");
fs.writeFileSync(path.join(inbox, "msg0001.wav"), Buffer.from("RIFF1111WAVEfake"));
// Boîte d'un collègue : ne doit jamais être lisible avec le jeton de 7001
fs.mkdirSync(path.join(spool, "default", "7002", "INBOX"), { recursive: true });
fs.writeFileSync(path.join(spool, "default", "7002", "INBOX", "msg0000.txt"), "[message]\ncallerid=1\norigtime=1\nduration=1\n");

let server, base;
const auth = (ext = "7001") => ({ "x-bz-ext": ext, "x-bz-domain": "pbx.test", "x-bz-auth": pushToken(config.pushSecret, ext, "pbx.test") });
before(async () => {
  const app = createApp({ config, store: createStore(null), senders: {}, voicemail: createVoicemail({ spoolDir: spool }), log: { info() {}, warn() {}, error() {} } });
  server = http.createServer(app.handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test("liste : messages de SA boîte, du plus récent au plus ancien", async () => {
  const r = await fetch(`${base}/v1/voicemail`, { headers: auth() });
  assert.equal(r.status, 200);
  const { messages } = await r.json();
  assert.equal(messages.length, 2);
  assert.equal(messages[0].number, "5145550000");
  assert.equal(messages[1].name, "Jean Tremblay");
  assert.equal(messages[1].number, "4185551234");
  assert.equal(messages[1].duration, 12);
  assert.equal(messages[1].isNew, true);
});

test("jeton invalide ou boîte d'un autre poste : refusé", async () => {
  const bad = await fetch(`${base}/v1/voicemail`, { headers: { ...auth(), "x-bz-auth": "faux" } });
  assert.equal(bad.status, 403);
  // Jeton de 7001 présenté pour 7002 : refusé
  const other = await fetch(`${base}/v1/voicemail`, { headers: { ...auth("7001"), "x-bz-ext": "7002" } });
  assert.equal(other.status, 403);
  // Tentative de sortir du dossier
  const trav = await fetch(`${base}/v1/voicemail?context=..`, { headers: auth() });
  assert.equal(trav.status, 400);
});

test("son, écouté (INBOX → Old), supprimé", async () => {
  const a = await fetch(`${base}/v1/voicemail/INBOX/msg0000/audio`, { headers: auth() });
  assert.equal(a.status, 200);
  assert.equal(a.headers.get("content-type"), "audio/wav");
  assert.equal(Buffer.from(await a.arrayBuffer()).toString(), "RIFF0000WAVEfake");
  const read = await (await fetch(`${base}/v1/voicemail/INBOX/msg0000/read`, { method: "POST", headers: auth() })).json();
  assert.equal(read.id, "Old/msg0000");
  assert.ok(fs.existsSync(path.join(spool, "default", "7001", "Old", "msg0000.wav")));
  assert.ok(!fs.existsSync(path.join(inbox, "msg0000.txt")));
  const del = await fetch(`${base}/v1/voicemail/Old/msg0000`, { method: "DELETE", headers: auth() });
  assert.equal(del.status, 200);
  const { messages } = await (await fetch(`${base}/v1/voicemail`, { headers: auth() })).json();
  assert.deepEqual(messages.map((m) => m.id), ["INBOX/msg0001"]);
});
