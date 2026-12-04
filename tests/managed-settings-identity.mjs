import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import ts from 'typescript';

const source = readFileSync(new URL('../src/ui/settings/managed.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const base = { username: '', authUser: '', password: '', debug: false, parkNumber: '70', parkSlots: '71-78' };
function configured(extension, sipUsername, transport = 'udp') {
  const cfg = { extension, sipUsername, sipPassword: 'synthetic', domain: 'sip.example.test', transport,
    sipServer: transport === 'udp' ? 'sip.example.test' : '', wssUrl: transport === 'wss' ? 'wss://sip.example.test/ws' : '',
    revision: 1, displayName: '', features: {}, keys: [], contacts: [], refreshSeconds: 300, parkNumber: '', parkSlots: '' };
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === '../../services/managed') return { managedLogin: async () => ({ api: 'https://example.test', refreshToken: 'synthetic', tenantId: 't', userId: 'u', deviceId: 'd' }), managedPull: async () => cfg };
    if (id === '../../data/settings') return { applyCallPreferences: s => s, emptySettings: () => ({ ...base }) };
    if (id === '../../app/state') return { settings: base };
    if (id === '../../config/brand') return { BRAND: {} };
    if (id === '../../modules/features') return { setFeatures() {} };
    if (id === '../../data/keys') return { replaceKeys() {} };
    if (id === '../../data/contacts') return { setDirectory() {} };
    if (id === '../keys') return { refreshKeys() {} };
    return {};
  } });
  return exports.managedSignIn('synthetic', 'synthetic', 'synthetic');
}
test('managed identity keeps extension as SIP AOR and distinct credential as Digest user', async () => {
  const s = await configured('300', 'auth-300');
  assert.equal(s.username, '300');
  assert.equal(s.authUser, 'auth-300');
  assert.equal(s.sipServer, 'sip.example.test');
  assert.equal(s.wssUrl, '');
});
test('matching managed AOR and Digest username remain consistent', async () => {
  const s = await configured('300', '300');
  assert.equal(s.username, '300');
  assert.equal(s.authUser, '300');
});
test('WSS managed identity preserves websocket and no native server', async () => {
  const s = await configured('300', 'auth-300', 'wss');
  assert.equal(s.username, '300');
  assert.equal(s.authUser, 'auth-300');
  assert.equal(s.sipServer, '');
  assert.equal(s.wssUrl, 'wss://sip.example.test/ws');
});
