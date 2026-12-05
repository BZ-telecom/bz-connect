// Contrat du 5 décembre 2026 : publication à 7 XML (empreintes, ETag), identités du secret SIP,
// accusé /applied et sérialisation du rafraîchissement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';
import { DOMParser, Element } from '@xmldom/xmldom';

if (!('children' in Element.prototype)) Object.defineProperty(Element.prototype, 'children', {
  get() { return Array.from(this.childNodes).filter(n => n.nodeType === 1); },
});
const source = readFileSync(new globalThis.URL('../src/services/managed.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const NAMES = ['config', 'permissions', 'contacts', 'blf', 'branding', 'codecs', 'features'];
const root = n => n === 'config' ? 'provisioning' : n;
const xml = (name, body = '') => `<${root(name)} xmlns="urn:bztelecom:provisioning:1" schemaVersion="1.0" tenantId="t" userId="u" deviceId="d" revision="2">${body}</${root(name)}>`;
const sha = s => createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

function load({ docs = {}, descriptors, cred, desktopEtag = true, extra = {} } = {}) {
  const bodies = Object.fromEntries(NAMES.map(n => [n, docs[n] ?? xml(n, n === 'config'
    ? '<sip><transport>WSS</transport><domain>sip.example.test</domain><websocket>wss://sip.example.test/ws</websocket></sip><account><extension>300</extension></account>'
    : '')]));
  // Format du serveur en production (OpenAPI) : objet indexé par nom, path sans ?revision
  const desc = descriptors ?? Object.fromEntries(NAMES.map(n => [n, { path: `/provisioning/${n}.xml`, revision: 2, sha256: sha(bodies[n]), etag: `"${sha(bodies[n])}"` }]));
  const requests = [];
  const desktop = { managedFetch: async (url, init) => {
    requests.push({ url, init });
    if (extra[url.split('/api/v1')[1]]) return extra[url.split('/api/v1')[1]](url, init);
    const name = NAMES.find(n => url.includes(`/provisioning/${n}.xml`));
    if (name) return { status: 200, url, body: bodies[name], contentType: 'application/xml; charset=utf-8', etag: desktopEtag ? `"${sha(bodies[name])}"` : '' };
    if (url.includes('sip-credentials')) return { status: 200, url, contentType: 'application/json', body: JSON.stringify(cred ?? { tenantId: 't', userId: 'u', deviceId: 'd', revision: 2, username: '300', password: 'secret', domain: 'sip.example.test' }) };
    if (url.endsWith('/force-sync')) return { status: 200, url, contentType: 'application/json', body: JSON.stringify({ tenantId: 't', userId: 'u', deviceId: 'd', revision: 2, documents: desc }) };
    if (url.endsWith('/applied')) return { status: 204, url, contentType: '', body: '' };
    if (url.endsWith('/auth/refresh')) return { status: 200, url, contentType: 'application/json', body: JSON.stringify({ status: 'authenticated', tokenType: 'Bearer', accessToken: 'new', expiresIn: 300, refreshToken: 'r2', tenantId: 't', userId: 'u', deviceId: 'd' }) };
    throw Error('route ' + url);
  } };
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === '../config/brand') return { BRAND: {} };
    if (id === '../platform/runtime') return { desktop };
    if (id === '../platform/sip-bridge') return { sipBridge: undefined };
    if (id === '../modules/features') return { FEATURES: [] };
    throw Error(id);
  }, window: { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }, DOMParser, Response: globalThis.Response,
  AbortController: globalThis.AbortController, URL: globalThis.URL, Date, crypto: webcrypto, __APP_VERSION__: '1.4.7' });
  return { m: exports, requests };
}
const session = (extra = {}) => ({ api: 'https://example.test/api/v1', deviceId: 'd', tenantId: 't', userId: 'u', accessToken: 'token', accessExpiresAt: Date.now() + 60000, refreshToken: 'refresh', ...extra });

test('7 XML vérifiés (empreinte + ETag) : publication accusable, aucun mélange', async () => {
  const { m, requests } = load();
  const cfg = await m.managedPull(session(), 1);
  assert.equal(cfg.acknowledgeable, true);
  assert.equal(cfg.revision, 2);
  for (const n of NAMES) assert.ok(requests.some(r => r.url.endsWith(`/provisioning/${n}.xml?revision=2`)), n);
});

test('format tableau des descripteurs : aussi accepté', async () => {
  const body = n => xml(n, n === 'config' ? '<sip><transport>WSS</transport><domain>sip.example.test</domain><websocket>wss://sip.example.test/ws</websocket></sip><account><extension>300</extension></account>' : '');
  const list = NAMES.map(n => ({ path: `/provisioning/${n}.xml`, revision: 2, sha256: sha(body(n)), etag: `"${sha(body(n))}"` }));
  const cfg = await load({ descriptors: list }).m.managedPull(session(), 1);
  assert.equal(cfg.acknowledgeable, true);
});

test('objet : clé et chemin doivent nommer le même document', async () => {
  const swapped = Object.fromEntries(NAMES.map(n => [n, { path: `/provisioning/${n === 'blf' ? 'contacts' : n}.xml`, revision: 2, sha256: 'a'.repeat(64), etag: '' }]));
  await assert.rejects(load({ descriptors: swapped }).m.managedPull(session(), 1), /descripteur/);
});

test('un XML dont l\'empreinte ne correspond pas fait refuser toute la révision', async () => {
  const bad = NAMES.map(n => ({ path: `provisioning/${n}.xml`, revision: 2, sha256: 'a'.repeat(64), etag: '"x"' }));
  const { m } = load({ descriptors: bad });
  await assert.rejects(m.managedPull(session(), 1), /altéré|autre publication/);
});

test('descripteurs incomplets, doublés ou d\'une autre révision : refusés', async () => {
  const good = load().m; void good;
  const six = NAMES.slice(0, 6).map(n => ({ path: `provisioning/${n}.xml`, revision: 2, sha256: 'a'.repeat(64), etag: '' }));
  await assert.rejects(load({ descriptors: six }).m.managedPull(session(), 1), /incompl/);
  const dup = [...six, { path: 'provisioning/config.xml', revision: 2, sha256: 'a'.repeat(64), etag: '' }];
  await assert.rejects(load({ descriptors: dup }).m.managedPull(session(), 1), /descripteur/);
  const other = NAMES.map(n => ({ path: `provisioning/${n}.xml`, revision: 3, sha256: 'a'.repeat(64), etag: '' }));
  await assert.rejects(load({ descriptors: other }).m.managedPull(session(), 1), /descripteur/);
});

test('app de bureau : ETag exigé et comparé au descripteur', async () => {
  await assert.rejects(load({ desktopEtag: false }).m.managedPull(session(), 1), /ETag/);
});

test('XML d\'un autre compte dans un document secondaire : refusé', async () => {
  const foreign = xml('branding').replace('userId="u"', 'userId="autre"');
  await assert.rejects(load({ docs: { branding: foreign } }).m.managedPull(session(), 1), /autre compte/);
});

test('secret SIP : entreprise et utilisateur doivent être ceux de la session', async () => {
  const cred = { tenantId: 't', userId: 'autre', deviceId: 'd', revision: 2, username: '300', password: 'secret', domain: 'sip.example.test' };
  await assert.rejects(load({ cred }).m.managedPull(session(), 1), /autre compte/);
  const missing = { deviceId: 'd', revision: 2, username: '300', password: 'secret', domain: 'sip.example.test' };
  await assert.rejects(load({ cred: missing }).m.managedPull(session(), 1), /autre compte/);
});

test('accusé /applied : corps exact, 204 = ok, 409 = conflit', async () => {
  const { m, requests } = load();
  assert.equal(await m.managedApplied(session(), 2), 'ok');
  const body = JSON.parse(requests.at(-1).init.body);
  assert.deepEqual(Object.keys(body).sort(), ['appVersion', 'appliedAt', 'revision']);
  assert.equal(body.revision, 2);
  assert.equal(body.appVersion, '1.4.7');
  assert.match(body.appliedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  const conflict = load({ extra: { '/devices/d/applied': (url) => ({ status: 409, url, contentType: 'application/json', body: '{"code":"REVISION_CONFLICT"}' }) } });
  assert.equal(await conflict.m.managedApplied(session(), 2), 'conflict');
  assert.equal(await m.managedApplied(session(), 0), 'skipped');
});

test('rafraîchissements simultanés : une seule rotation du jeton à usage unique', async () => {
  const { m, requests } = load();
  const s = session({ accessToken: undefined, accessExpiresAt: 0 });
  const [a, b] = await Promise.all([m.managedAccessToken(s), m.managedAccessToken(s)]);
  assert.equal(a, 'new');
  assert.equal(b, 'new');
  assert.equal(requests.filter(r => r.url.endsWith('/auth/refresh')).length, 1);
  assert.equal(s.refreshToken, 'r2');
});
