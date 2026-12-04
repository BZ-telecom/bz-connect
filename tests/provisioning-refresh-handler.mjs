import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import ts from 'typescript';

function load(path, requireModule, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: requireModule, ...globals });
  return exports;
}

function setup(managed) {
  let settings = { username: '300', authUser: '300', password: 'old', domain: 'old.test', wssUrl: 'wss://old.test', transport: 'wss', sipServer: '', managedApi: managed ? 'https://api.test' : '', managedUser: managed ? 'user' : '', managedTenant: 'tenant', managedDevice: 'device', managedRefresh: 'token', managedRevision: 1, provisioningUrl: 'https://legacy.test/config' };
  const calls = [{ id: 'active-call' }];
  let connects = 0;
  let generation = 0;
  let handler;
  const state = { phone: { allCalls: calls, setBlfTargets() {}, disconnect: async () => { calls.splice(0); } }, get settings() { return settings; }, get settingsGeneration() { return generation; }, setSettings(next) { settings = next; generation++; } };
  const config = { revision: 2, extension: '300', sipUsername: '300', sipPassword: 'new', domain: 'new.test', wssUrl: '', transport: 'udp', sipServer: 'new.test:5060', features: {}, keys: [], contacts: [], refreshSeconds: 300 };
  const connection = { connect: async () => { connects++; calls.splice(0); } };
  const noop = () => {};
  const modules = {
    '../../app/state': state, '../../app/connection': connection,
    '../../services/managed': { deviceId: () => 'device', ManagedError: class ManagedError extends Error {}, managedPull: async () => config },
    '../../data/settings': { applyCallPreferences: s => s, activeAccountId: () => 'account-A', saveSettings: noop, emptySettings: () => ({ parkNumber: '70', parkSlots: '71-78' }) },
    '../../config/brand': { BRAND: {} }, '../../modules/features': { setFeatures: noop }, '../../data/keys': { replaceKeys: noop }, '../../data/contacts': { setDirectory: noop },
    '../keys': { refreshKeys: noop }, '../parking': { allBlfTargets: () => [] }, '../dom': { toast: noop }, '../identity': { renderIdentity: noop }, './manual': { fillForm: noop },
  };
  const managedModule = load('../src/ui/settings/managed.ts', id => modules[id] || {}, { Date, window: { setInterval: noop }, document: { addEventListener: noop } });
  const button = { addEventListener(event, fn) { if (event === 'click') handler = fn; } };
  const provisioning = load('../src/ui/settings/provisioning.ts', id => id === './managed' ? managedModule : id === '../dom' ? { $: selector => selector === '#refresh-prov' ? button : { addEventListener: noop }, toast: noop } : id === '../../services/provisioning' ? { fetchConfig: async () => ({ settings: { password: 'new' }, locked: false }) } : id === '../../app/native' ? { wake: null } : modules[id] || {}, {});
  provisioning.initProvisioning();
  return { click: () => handler(), calls, get connects() { return connects; }, get settings() { return settings; } };
}

test('delayed legacy refresh cannot overwrite or reconnect a replacement account with the same URL', async () => {
  let resolveFetch;
  let settings = { username: 'A', password: 'old', provisioningUrl: 'https://same.test/config', managedApi: '' };
  let generation = 0, activeId = 'account-A', saves = 0, directories = 0, connects = 0, wakes = 0;
  const state = { get settings() { return settings; }, get settingsGeneration() { return generation; }, setSettings(s) { settings = s; generation++; }, phone: { allCalls: [], setBlfTargets() { directories++; } } };
  const handlers = {};
  const modules = {
    './managed': { isManaged: () => !!settings.managedApi },
    '../../app/state': state,
    '../../data/settings': { applyCallPreferences: s => s, activeAccountId: () => activeId, saveSettings: () => saves++, emptySettings: () => ({ parkNumber: '70', parkSlots: '71-72' }) },
    '../../services/provisioning': { fetchConfig: () => new Promise(resolve => { resolveFetch = resolve; }) },
    '../../app/connection': { connect: async () => { connects++; } },
    '../../app/native': { wake: { registerDevice: () => { wakes++; } } },
    '../../data/contacts': { setDirectory: () => { directories++; } },
    '../parking': { allBlfTargets: () => [] },
    '../dom': { $: id => ({ addEventListener: (event, fn) => { handlers[id + event] = fn; } }), toast: () => {} },
    '../identity': { renderIdentity: () => {} }, './manual': { fillForm: () => {} },
  };
  const provisioning = load('../src/ui/settings/provisioning.ts', id => modules[id] || {}, {});
  provisioning.initProvisioning();
  const original = settings;
  const pending = handlers['#refresh-provclick']();
  const replacement = { ...settings, username: 'B', password: 'replacement' };
  activeId = 'account-B'; state.setSettings(replacement);
  // Return to A with the original object and URL: the epoch must still reject the old fetch.
  activeId = 'account-A'; state.setSettings(original);
  const current = settings;
  resolveFetch({ settings: { username: 'A', password: 'stale' }, directory: [], locked: true });
  await pending;
  assert.equal(settings, current);
  assert.equal(saves, 0); assert.equal(directories, 0); assert.equal(wakes, 0); assert.equal(connects, 0);
});

test('manual managed refresh with changed SIP settings preserves an active call', async () => {
  const h = setup(true);
  await h.click();
  assert.equal(h.settings.transport, 'udp');
  assert.equal(h.calls.length, 1);
  assert.equal(h.connects, 0);
});

test('manual legacy refresh reconnects after changed configuration', async () => {
  const h = setup(false);
  h.calls.splice(0);
  await h.click();
  assert.equal(h.settings.password, 'new');
  assert.equal(h.connects, 1);
});

test('manual legacy refresh does not disconnect an active call', async () => {
  const h = setup(false);
  await h.click();
  assert.equal(h.settings.password, 'new');
  assert.equal(h.calls.length, 1);
  assert.equal(h.connects, 0);
});

test('manual managed refresh while idle does not double-connect', async () => {
  const h = setup(true);
  h.calls.splice(0);
  await h.click();
  assert.equal(h.settings.transport, 'udp');
  assert.equal(h.connects, 0);
});
