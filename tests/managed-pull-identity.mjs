import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { DOMParser, Element } from '@xmldom/xmldom';

if (!('children' in Element.prototype)) Object.defineProperty(Element.prototype, 'children', {
  get() { return Array.from(this.childNodes).filter(n => n.nodeType === 1); },
});
const source = readFileSync(new globalThis.URL('../src/services/managed.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const session = () => ({ api: 'https://example.test/api/v1', deviceId: 'd', tenantId: 't', userId: 'u', accessToken: 'token', accessExpiresAt: Date.now() + 60000, refreshToken: 'refresh' });
const xml = (root, body) => `<${root} xmlns="urn:bztelecom:provisioning:1" schemaVersion="1.0" tenantId="t" userId="u" deviceId="d" revision="1">${body}</${root}>`;
async function pull(extension, username, transport, parking = '', featureBody = '') {
  const requests = [];
  const config = xml('provisioning', `<sip><transport>${transport}</transport><domain>sip.example.test</domain><websocket>${transport === 'WSS' ? 'wss://sip.example.test/ws' : ''}</websocket></sip><account><extension>${extension}</extension></account>${parking}`);
  const replies = { 'config.xml': config, 'features.xml': xml('features', featureBody), 'blf.xml': xml('blf', ''), 'contacts.xml': xml('contacts', '') };
  const desktop = { managedFetch: async (url) => {
    requests.push(url);
    const name = Object.keys(replies).find(key => url.includes(`/provisioning/${key}`));
    const body = name ? replies[name] : url.includes('sip-credentials') ? JSON.stringify({ username, password: 'secret', domain: 'sip.example.test', revision: 1, deviceId: 'd' }) : JSON.stringify({ revision: 1, deviceId: 'd', tenantId: 't', userId: 'u' });
    return { status: 200, url, body, contentType: name ? 'application/xml' : 'application/json' };
  } };
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === '../config/brand') return { BRAND: {} };
    if (id === '../platform/runtime') return { desktop };
    if (id === '../platform/sip-bridge') return { sipBridge: { open() {} } };
    if (id === '../modules/features') return { FEATURES: [] };
    throw Error(id);
  }, window: { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }, DOMParser, Response: globalThis.Response, AbortController: globalThis.AbortController, URL: globalThis.URL, Date });
  try { return { result: await exports.managedPull(session(), 1), requests }; }
  catch (error) { return { error, requests }; }
}
test('managed XML explicit parking slots override defaults, absent slots use 71/72', async () => {
  const configured = await pull('300', 'digest-300', 'UDP', '<parking><number>70</number><slots>75,76</slots></parking>');
  assert.equal(configured.result?.parkSlots, '75,76');
  const absent = await pull('300', 'digest-300', 'UDP');
  assert.equal(absent.result?.parkSlots, '71-72');
});

test('managed XML rejects malformed parking slots instead of accepting partial input', async () => {
  const invalid = await pull('300', 'digest-300', 'UDP', '<parking><slots>75,75</slots></parking>');
  assert.match(invalid.error?.message ?? '', /parking|garde/i);
});

test('poste parking slots in features XML take precedence including empty list', async () => {
  const configured = await pull('300', 'digest-300', 'UDP', '<parking><slots>75</slots></parking>', '<parkingSlots><slot>71</slot><slot>79</slot></parkingSlots>');
  assert.equal(configured.result?.parkSlots, '71,79');
  const empty = await pull('300', 'digest-300', 'UDP', '', '<parkingSlots/>');
  assert.equal(empty.result?.parkSlots, '');
});

test('poste parking slots reject duplicates', async () => {
  const invalid = await pull('300', 'digest-300', 'UDP', '', '<parkingSlots><slot>71</slot><slot>71</slot></parkingSlots>');
  assert.match(invalid.error?.message ?? '', /parking|garde/i);
});

for (const transport of ['UDP', 'WSS']) {
  test(`${transport} rejects empty extension before activation with one credential fetch`, async () => {
    const { error, requests } = await pull('   ', 'digest-300', transport);
    assert.match(error?.message ?? '', /extension|identit|SIP/i);
    assert.equal(requests.filter(url => url.includes('sip-credentials')).length, 1);
  });
  test(`${transport} rejects blank credential username before activation with one credential fetch`, async () => {
    const { error, requests } = await pull('300', '   ', transport);
    assert.match(error?.message ?? '', /identifiant|SIP/i);
    assert.equal(requests.filter(url => url.includes('sip-credentials')).length, 1);
  });
  test(`${transport} preserves distinct AOR and Digest identity`, async () => {
    const { result, error, requests } = await pull('300', 'digest-300', transport);
    assert.equal(error, undefined);
    assert.equal(result.extension, '300');
    assert.equal(result.sipUsername, 'digest-300');
    assert.equal(result.transport, transport.toLowerCase());
    assert.equal(result.wssUrl, transport === 'UDP' ? '' : 'wss://sip.example.test/ws');
    assert.equal(requests.filter(url => url.includes('sip-credentials')).length, 1);
  });
}
