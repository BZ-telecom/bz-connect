import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import ts from 'typescript';

const source = readFileSync(new URL('../src/ui/settings/managed.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const sip = { username: '300', authUser: '300', password: 'old', domain: 'old.test', wssUrl: 'wss://old.test/ws', transport: 'wss', sipServer: '' };
function setup() {
  let settings = { ...sip, managedApi: 'https://api.test', managedUser: 'user', managedTenant: 'tenant', managedDevice: 'device', managedRefresh: 'token', managedRevision: 1 };
  let generation = 0;
  let disconnects = 0;
  const calls = [{ id: 'first' }, { id: 'second' }];
  const connections = [];
  const targets = [];
  const keyReplacements = [];
  const extras = [];
  const renders = [];
  let ended;
  let config = { revision: 2, extension: '300', sipUsername: '300', sipPassword: 'new', domain: 'new.test', wssUrl: '', transport: 'udp', sipServer: 'new.test:5060', features: {}, keys: [], contacts: [], refreshSeconds: 300 };
  let pull = async () => { if (!config) throw new Error('invalid config'); return config; };
  class ManagedError extends Error { constructor(message, sessionLost = false) { super(message); this.sessionLost = sessionLost; } }
  const state = { phone: { allCalls: calls, setBlfTargets: xs => targets.push([...xs]), disconnect: async () => { disconnects++; } }, get settings() { return settings; }, get settingsGeneration() { return generation; }, setSettings(s) { settings = s; generation++; } };
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === '../../app/state') return state;
    if (id === '../../app/connection') return { connect: async () => { connections.push({ ...settings }); } };
    if (id === '../../services/managed') return { deviceId: () => 'device', ManagedError, managedLogin: async () => ({ api: 'https://api.test', userId: 'new-user', tenantId: 'tenant', deviceId: 'device', refreshToken: 'token' }), managedPull: (...args) => pull(...args) };
    if (id === '../../data/settings') return { applyCallPreferences: s => s, saveSettings() {}, emptySettings: () => ({ parkNumber: '70', parkSlots: '71-78' }) };
    if (id === '../../config/brand') return { BRAND: {} };
    if (id === '../../modules/features') return { setFeatures: () => extras.push('features') };
    if (id === '../../data/keys') return { replaceKeys: (keys, target) => keyReplacements.push({ keys, target }) };
    if (id === '../../data/contacts') return { setDirectory: () => extras.push('contacts') };
    if (id === '../keys') return { refreshKeys: () => extras.push('render') };
    if (id === '../parking') return { allBlfTargets: () => settings.parkSlots ? settings.parkSlots.split(',') : [], renderKeysParking: () => renders.push(settings.parkSlots) };
    if (id === '../dom') return { toast() {} };
    if (id === '../identity') return { renderIdentity() {} };
    if (id === './manual') return { fillForm() {} };
    return {};
  }, Date, window: { setInterval() {} }, document: { addEventListener() {} } });
  return { exports, state, calls, connections, targets, renders, extras, keyReplacements, ManagedError, get settings() { return settings; }, get disconnects() { return disconnects; }, set settings(s) { state.setSettings(s); }, set config(c) { config = c; }, set pull(fn) { pull = fn; }, end() { calls.shift(); ended?.(); }, listen(fn) { ended = fn; } };
}

test('initial managed sign-in scopes empty keys to the new account, never the active one', async () => {
  const h = setup();
  h.config = { revision: 1, extension: '400', sipUsername: '400', sipPassword: 'new', domain: 'new.test', wssUrl: '', transport: 'udp', sipServer: 'new.test:5060', parkSlots: '', features: {}, keys: [], contacts: [], refreshSeconds: 300 };
  const next = await h.exports.managedSignIn('new', 'pass', 'company');
  assert.equal(next.username, '400');
  assert.equal(h.settings.username, '300');
  assert.equal(h.keyReplacements.length, 0, 'failed SIP must not overwrite either account’s saved keys');
  assert.deepEqual(h.extras, [], 'incoming rights and contacts must not touch active account before SIP acceptance');
  h.exports.discardManagedActivation(next);
  h.settings = next;
  h.exports.finishManagedActivation(next);
  assert.equal(h.keyReplacements.length, 0, 'discarded attempt cannot later commit');
});

test('successful managed activation commits target keys and extras only after account switch', async () => {
  const h = setup();
  h.config = { revision: 1, extension: '400', sipUsername: '400', sipPassword: 'new', domain: 'new.test', wssUrl: '', transport: 'udp', sipServer: 'new.test:5060', parkSlots: '', features: {}, keys: [], contacts: [], refreshSeconds: 300 };
  const next = await h.exports.managedSignIn('new', 'pass', 'company');
  assert.equal(h.keyReplacements.length, 0);
  h.settings = next;
  h.exports.finishManagedActivation(next);
  assert.equal(h.keyReplacements.at(-1)?.target?.username, '400');
  assert.equal(h.keyReplacements.at(-1)?.keys.length, 0);
  assert.deepEqual(h.extras, ['features', 'contacts', 'render']);
});

test('managed slot-only refresh updates live BLF subscriptions after applying settings', async () => {
  const h = setup();
  h.settings = { ...h.settings, parkSlots: '71,72' };
  h.config = { revision: 2, extension: '300', sipUsername: '300', sipPassword: 'old', domain: 'old.test', wssUrl: 'wss://old.test/ws', transport: 'wss', sipServer: '', parkSlots: '73,74', features: {}, keys: [], contacts: [], refreshSeconds: 300 };
  assert.equal(await h.exports.managedSync(false), true);
  assert.deepEqual(h.targets.at(-1), ['73', '74']);
  assert.equal(h.renders.at(-1), '73,74');
});

test('managed refresh removes previously programmed keys when publication has none', async () => {
  const h = setup();
  h.config = { revision: 2, extension: '300', sipUsername: '300', sipPassword: 'old', domain: 'old.test', wssUrl: 'wss://old.test/ws', transport: 'wss', sipServer: '', parkSlots: '', features: {}, keys: [], contacts: [], refreshSeconds: 300 };
  assert.equal(await h.exports.managedSync(false), true);
  assert.equal(h.keyReplacements.at(-1)?.keys.length, 0);
});

test('valid managed SIP change during two calls never automatically reconnects', async () => {
  const h = setup();
  h.state.phone.addCallEndedListener = h.listen;
  h.exports.initManaged();
  assert.equal(await h.exports.managedSync(false), true);
  assert.equal(h.connections.length, 0);
  h.end();
  await Promise.resolve();
  assert.equal(h.connections.length, 0);
  h.end();
  await Promise.resolve();
  assert.equal(h.connections.length, 0);
  assert.equal(h.settings.transport, 'udp');
  h.end();
  assert.equal(h.connections.length, 0);
});

test('idle managed SIP change requires restart rather than automatic disconnect', async () => {
  const h = setup();
  h.calls.splice(0);
  assert.equal(await h.exports.managedSync(false), true);
  assert.equal(h.connections.length, 0);
  assert.equal(h.settings.transport, 'udp');
});

test('account switch before final call never reconnects the replacement', async () => {
  const h = setup();
  await h.exports.managedSync(false);
  h.settings = { ...h.settings, managedUser: 'replacement', managedRefresh: 'replacement-token' };
  h.end(); h.end(); await Promise.resolve();
  assert.equal(h.connections.length, 0);
});

test('a later validated WSS update remains saved without automatic reconnect', async () => {
  const h = setup(); h.state.phone.addCallEndedListener = h.listen; h.exports.initManaged();
  await h.exports.managedSync(false);
  h.config = { revision: 3, extension: '301', sipUsername: 'auth-301', sipPassword: 'wss-new', domain: 'third.test', wssUrl: 'wss://third.test/ws', transport: 'wss', sipServer: '', features: {}, keys: [], contacts: [], refreshSeconds: 300 };
  await h.exports.managedSync(false);
  h.end(); h.end(); await Promise.resolve();
  assert.equal(h.connections.length, 0);
  assert.equal(h.settings.transport, 'wss');
  assert.equal(h.settings.password, 'wss-new');
});

test('stale failed pull cannot revoke replacement account', async () => {
  const h = setup();
  let rejectPull;
  h.pull = () => new Promise((_, reject) => { rejectPull = reject; });
  const syncing = h.exports.managedSync(false);
  h.settings = { ...h.settings, managedUser: 'replacement', managedRefresh: 'replacement-token' };
  rejectPull(new h.ManagedError('revoked', true));
  assert.equal(await syncing, false);
  assert.equal(h.settings.managedRefresh, 'replacement-token');
  assert.equal(h.settings.password, 'old');
});

test('A-B-A account switch cannot apply an old A response or share its pending pull', async () => {
  const h = setup();
  const original = h.settings;
  let finishOld;
  h.pull = () => new Promise(resolve => { finishOld = resolve; });
  const oldSync = h.exports.managedSync(false);
  h.settings = { ...original, managedUser: 'B', managedRefresh: 'B-token' };
  h.settings = { ...original };
  h.pull = async () => ({ revision: 3, extension: '300', sipUsername: '300', sipPassword: 'fresh', domain: 'fresh.test', wssUrl: 'wss://fresh.test', transport: 'wss', sipServer: '', features: {}, keys: [], contacts: [], refreshSeconds: 300 });
  const freshSync = h.exports.managedSync(false);
  assert.notEqual(freshSync, oldSync);
  assert.equal(await freshSync, true);
  finishOld({ revision: 2, extension: '300', sipUsername: '300', sipPassword: 'stale', domain: 'stale.test', wssUrl: '', transport: 'udp', sipServer: 'stale.test:5060', features: {}, keys: [], contacts: [], refreshSeconds: 300 });
  assert.equal(await oldSync, false);
  assert.equal(h.settings.password, 'fresh');
});

test('same-object A-B-A rollback rejects the old pull and does not share its promise', async () => {
  const h = setup();
  const original = h.settings;
  let finishOld;
  h.pull = () => new Promise(resolve => { finishOld = resolve; });
  const oldSync = h.exports.managedSync(false);
  h.settings = { ...original, managedUser: 'B', managedRefresh: 'B-token' };
  h.settings = original;
  h.pull = async () => ({ revision: 3, extension: '300', sipUsername: '300', sipPassword: 'fresh', domain: 'fresh.test', wssUrl: 'wss://fresh.test', transport: 'wss', sipServer: '', features: {}, keys: [], contacts: [], refreshSeconds: 300 });
  const freshSync = h.exports.managedSync(false);
  assert.notEqual(freshSync, oldSync);
  assert.equal(await freshSync, true);
  finishOld({ revision: 2, extension: '300', sipUsername: '300', sipPassword: 'stale', domain: 'stale.test', wssUrl: '', transport: 'udp', sipServer: 'stale.test:5060', features: {}, keys: [], contacts: [], refreshSeconds: 300 });
  assert.equal(await oldSync, false);
  assert.equal(h.settings.password, 'fresh');
  assert.equal(h.disconnects, 0);
});

test('same-object A-B-A rollback cannot save a stale refresh token or disconnect on session loss', async () => {
  const h = setup();
  const original = h.settings;
  let rejectOld;
  h.pull = (session) => new Promise((_, reject) => { rejectOld = () => { session.refreshToken = 'stale-token'; reject(new h.ManagedError('revoked', true)); }; });
  const oldSync = h.exports.managedSync(false);
  h.settings = { ...original, managedUser: 'B', managedRefresh: 'B-token' };
  h.settings = original;
  rejectOld();
  assert.equal(await oldSync, false);
  assert.equal(h.settings, original);
  assert.equal(h.settings.managedRefresh, 'token');
  assert.equal(h.settings.password, 'old');
  assert.equal(h.disconnects, 0);
});

test('call admitted while a pull is suspended cannot be disconnected by its completion', async () => {
  const h = setup();
  h.calls.splice(0);
  let finishPull;
  h.pull = () => new Promise((resolve) => { finishPull = resolve; });
  const syncing = h.exports.managedSync(false);
  h.calls.push({ id: 'new-call' });
  finishPull({ revision: 2, extension: '300', sipUsername: '300', sipPassword: 'new', domain: 'new.test', wssUrl: '', transport: 'udp', sipServer: 'new.test:5060', features: {}, keys: [], contacts: [], refreshSeconds: 300 });
  assert.equal(await syncing, true);
  assert.equal(h.connections.length, 0);
  h.end();
  await Promise.resolve();
  assert.equal(h.connections.length, 0);
});

test('a rejected pull does not reconnect or replace the active call', async () => {
  const h = setup();
  h.config = undefined;
  assert.equal(await h.exports.managedSync(false), false);
  assert.equal(h.calls.length, 2);
  h.end(); h.end(); await Promise.resolve();
  assert.equal(h.connections.length, 0);
});
