// Flux SSE du compte géré : découpage, indices de révision, refus et 429.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new globalThis.URL('../src/services/managed-events.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exports = {};
vm.runInNewContext(compiled, { exports, AbortController, TextDecoder, setTimeout, clearTimeout, Math, Date, JSON, Number, Error });
const { createSseParser, startManagedEvents } = exports;

test('parseur SSE : paquets coupés n\'importe où, CRLF, commentaires', () => {
  const events = [];
  const feed = createSseParser((e, d) => events.push([e, d]));
  const raw = ': keepalive\r\n\r\nevent: revision\r\ndata: {"revision":7}\r\n\r\nevent: revoked\ndata: {}\n\n';
  for (const ch of raw) feed(ch);
  assert.deepEqual(events, [['revision', '{"revision":7}'], ['revoked', '{}']]);
});

test('parseur SSE : tampon borné', () => {
  const feed = createSseParser(() => {});
  assert.throws(() => feed('data: ' + 'x'.repeat(70000)), /volumineux/);
});

function stream(chunks) {
  const enc = new TextEncoder();
  return new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(enc.encode(x)); c.close(); } });
}
const timers = () => { const list = []; return { list, setTimer: (fn, ms) => { list.push(ms); return list.length; }, clearTimer() {} }; };

test('indice de révision, jeton en en-tête, puis « revoked » arrête le flux', async () => {
  const seen = { rev: [], refused: [], connected: 0, auth: '' };
  const t = timers();
  await new Promise((done) => {
    startManagedEvents({
      api: 'https://api.test/api/v1', deviceId: 'd', token: async () => 'tok', ...t,
      fetchImpl: async (url, init) => { seen.auth = init.headers.Authorization; seen.url = url;
        return new Response(stream(['event: revision\ndata: {"revision":', '5}\n\n', 'event: revision\ndata: oops\n\n', 'event: revoked\ndata: {}\n\n']), { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }); },
      onConnected: () => seen.connected++,
      onRevision: (n) => seen.rev.push(n),
      onRefused: (why) => { seen.refused.push(why); done(); },
    });
  });
  assert.equal(seen.url, 'https://api.test/api/v1/devices/d/events');
  assert.equal(seen.auth, 'Bearer tok');
  assert.equal(seen.connected, 1);
  assert.deepEqual(seen.rev, [5]);
  assert.deepEqual(seen.refused, ['revoked']);
});

test('401 : refus signalé, aucune reconnexion en boucle', async () => {
  const t = timers();
  const refused = await new Promise((done) => startManagedEvents({
    api: 'a', deviceId: 'd', token: async () => 'x', ...t,
    fetchImpl: async () => new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } }),
    onRevision() {}, onRefused: done,
  }));
  assert.equal(refused, 'unauthorized');
  assert.equal(t.list.length, 0);
});

test('429 : Retry-After respecté', async () => {
  const t = timers();
  await new Promise((done) => {
    startManagedEvents({ api: 'a', deviceId: 'd', token: async () => 'x', setTimer: (fn, ms) => { t.list.push(ms); done(); }, clearTimer() {},
      fetchImpl: async () => new Response('{}', { status: 429, headers: { 'Retry-After': '42' } }), onRevision() {}, onRefused() {} });
  });
  assert.deepEqual(t.list, [42000]);
});
