import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

function load(path, imports = {}, globals = {}) {
  const exports = {};
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => imports[name] ?? {}, ...globals });
  return exports;
}
function settings() {
  const data = new Map();
  const s = load('../src/data/settings.ts', {}, { localStorage: {
    getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k),
  } });
  s.__storage = data;
  return s;
}

test('parking permission revoked while picker is open prevents blind transfer', async () => {
  let allowed = true, transferCount = 0, finish, autoClick;
  const handlers = new Map();
  const node = selector => ({ addEventListener: (event, fn) => handlers.set(`${selector}:${event}`, fn), click: () => finish(true), hidden: true });
  const parking = load('../src/ui/parking.ts', {
    '../app/state': { settings: { username: '300', parkSlots: '71-72' }, phone: { call: { id: 'c1', state: 'active' }, blf: new Map(), blindTransfer: async () => { transferCount++; } } },
    '../data/settings': { emptySettings: () => ({ parkNumber: '70' }) },
    '../modules/features': { isEnabled: () => allowed },
    '../i18n': { t: x => x },
    './dom': { $: node, el: (_tag, cls) => ({ append() {}, addEventListener(_event, fn) { if (cls === 'secondary wide park-auto') autoClick = fn; }, type: '', disabled: false }), sheet: () => new Promise(resolve => { finish = resolve; }), toast: () => {} },
    './blf-tile': { fillTile() {} },
  }, { document: { addEventListener() {} }, window: { addEventListener() {} } });
  parking.initParking();
  const pending = handlers.get('#btn-park:click')();
  autoClick();
  allowed = false;
  await pending;
  assert.equal(transferCount, 0);
});

test('parking denied excludes its BLF slots but retains contact targets', () => {
  const parking = load('../src/ui/parking.ts', {
    '../app/state': { settings: { username: '1001', parkSlots: '71-72' } },
    '../data/contacts': { blfTargets: () => ['1002'] }, '../data/keys': { keysActive: () => false },
    '../data/settings': { isComplete: () => true },
    '../modules/features': { isEnabled: f => f !== 'parking' },
  });
  assert.deepEqual(Array.from(parking.allBlfTargets()), ['1002']);
});

test('BV module remains available regardless of managed voicemail entitlement', () => {
  const modules = load('../src/modules/index.ts');
  const voicemail = modules.MODULES.find(module => module.id === 'voicemail');
  assert.equal(voicemail.feature, undefined);
  assert.deepEqual(Array.from(voicemail.ui), ['#vm-btn']);
});

test('legacy default migration never overwrites a managed parking range', () => {
  const s = settings();
  s.__storage.set('pbxphone.accounts', JSON.stringify([{ id: 'managed', settings: { ...s.emptySettings(), username: '300', parkSlots: '71-78', managedApi: 'https://example.test/api/v1', managedUser: 'u' } }]));
  assert.equal(s.listAccounts()[0].settings.parkSlots, '71-78');
});

test('managed account ignores stale local parking and voicemail overrides', () => {
  const s = settings();
  s.saveSettings({ ...s.emptySettings(), username: '1001', domain: 'example.test' });
  s.saveCallPreferences({ voicemailNumber: '*98', parkSlots: ['75'] });
  const managed = { ...s.loadSettings(), managedApi: 'https://example.test/api/v1', managedUser: 'u', parkSlots: '71-72', voicemailNumber: '*97' };
  s.saveSettings(managed);
  assert.equal(s.loadSettings().parkSlots, '71-72');
  assert.equal(s.applyCallPreferences(managed).parkSlots, '71-72');
  assert.throws(() => s.saveCallPreferences({ parkSlots: ['76'] }), /géré/i);
});

test('managed account editor is hidden even when server enables parking and voicemail', () => {
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { hidden: false, value: '', required: false, children: [], replaceChildren() { this.children = []; } });
    return nodes.get(selector);
  };
  const view = load('../src/ui/settings/call-preferences.ts', {
    '../../app/state': { settings: { username: '1001', password: 'x', domain: 'example.test', managedApi: 'https://example.test', managedUser: 'u' } },
    '../../data/settings': { isComplete: () => true },
    '../../modules/features': { isEnabled: () => true }, '../dom': { $: node },
  });
  view.renderCallPreferences('choices');
  assert.equal(node('#call-preferences').hidden, true);
});

test('voicemail-only save with empty slots preserves remotely updated parking', () => {
  const s = settings();
  s.saveSettings({ ...s.emptySettings(), username: '1001', parkSlots: '' });
  s.saveCallPreferences({ voicemailNumber: '*98' });
  s.saveSettings({ ...s.loadSettings(), parkSlots: '73-74', voicemailNumber: '*97' });
  assert.equal(s.loadSettings().voicemailNumber, '*98');
  assert.equal(s.loadSettings().parkSlots, '73-74');
});

test('parking-only save preserves remotely updated voicemail', () => {
  const s = settings();
  s.saveSettings({ ...s.emptySettings(), username: '1001' });
  s.saveCallPreferences({ parkSlots: ['75'] });
  s.saveSettings({ ...s.loadSettings(), voicemailNumber: '*99' });
  assert.equal(s.loadSettings().voicemailNumber, '*99');
  assert.equal(s.loadSettings().parkSlots, '75');
});

test('current main keeps local editor hidden while rights and account state still update', () => {
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { hidden: false, value: '', required: false, children: [], replaceChildren() { this.children = []; } });
    return nodes.get(selector);
  };
  const state = { settings: { username: '1001', parkSlots: '', voicemailNumber: '*97' } };
  let voicemail = true;
  const view = load('../src/ui/settings/call-preferences.ts', {
    '../../app/state': state, '../../data/settings': { isComplete: s => !!s.username },
    '../../modules/features': { isEnabled: f => f === 'voicemail' && voicemail },
    '../dom': { $: node },
  });
  view.renderCallPreferences('choices');
  assert.equal(node('#call-preferences').hidden, true);
  assert.equal(node('#voicemail-preferences').hidden, false);
  view.renderCallPreferences('profile');
  assert.equal(node('#call-preferences').hidden, true);
  view.renderCallPreferences('choices');
  voicemail = false;
  view.renderCallPreferences('choices');
  assert.equal(node('#call-preferences').hidden, true);
  assert.equal(node('#voicemail-preferences').hidden, true);
  voicemail = true;
  state.settings = { username: '' };
  view.renderCallPreferences('choices');
  assert.equal(node('#call-preferences').hidden, true);
});

test('parking entitlement transition refreshes live BLF subscriptions', () => {
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { hidden: false, value: '', required: false, children: [], append(child) { this.children.push(child); }, replaceChildren() { this.children = []; }, addEventListener() {} });
    return nodes.get(selector);
  };
  let callback, parking = true;
  const targets = [];
  const view = load('../src/ui/settings/call-preferences.ts', {
    '../../app/state': { settings: { username: '1001', parkSlots: '71-72' }, phone: { setBlfTargets: xs => targets.push(xs) } },
    '../../data/settings': { isComplete: () => true },
    '../../modules/features': { isEnabled: f => f === 'parking' && parking, onFeaturesChange: cb => { callback = cb; } },
    '../parking': { allBlfTargets: () => parking ? ['71','72'] : [] },
    '../dom': { $: node },
  }, { document: { createElement: () => ({ append() {}, addEventListener() {}, setAttribute() {} }) } });
  view.initCallPreferences();
  parking = false;
  callback();
  assert.deepEqual(targets.at(-1), []);
});

test('legacy refresh subscribes BLF after applying a parking-only change', async () => {
  let state = { username: '1001', provisioningUrl: 'https://legacy.test/account', parkSlots: '71-72', managedApi: '' };
  let generation = 0;
  const targets = [];
  const modules = {
    './managed': { isManaged: () => false },
    '../../app/state': { get settings() { return state; }, get settingsGeneration() { return generation; }, setSettings(next) { state = next; generation++; }, phone: { setBlfTargets: xs => targets.push(xs) } },
    '../../data/settings': { activeAccountId: () => 'account', applyCallPreferences: s => s, emptySettings: () => ({ parkNumber: '70', parkSlots: '71-72' }), saveSettings() {} },
    '../../services/provisioning': { fetchConfig: async () => ({ settings: { parkSlots: '75,76' }, locked: false }) },
    '../parking': { allBlfTargets: () => state.parkSlots.split(',') },
    '../identity': { renderIdentity() {} }, './manual': { fillForm() {} },
    '../dom': { toast() {} },
    '../../app/native': { wake: null },
  };
  const refresh = load('../src/ui/settings/provisioning.ts', modules);
  assert.equal(await refresh.refreshRemoteConfig(false), true);
  assert.equal(state.parkSlots, '75,76');
  assert.deepEqual(targets.at(-1), ['75','76']);
});

test('removed managed parking slot hides programmed key and BLF subscription without erasing it', () => {
  const data = new Map();
  const managed = { username: '300', domain: 'example.test', managedApi: 'https://api.test', parkSlots: '71,75' };
  const keys = load('../src/data/keys.ts', {
    '../config/brand': { BRAND: { maxKeys: 48 } },
    '../modules/features': { isEnabled: () => true }, './prefs': { loadPrefs: () => ({ keysEnabled: true }) },
    './settings': { loadSettings: () => managed, accountKey: () => '300@example.test', activeAccountId: () => 'managed' },
  }, { localStorage: { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v) } });
  keys.replaceKeys([{ type: 'park', number: '75', label: 'Garde', internal: false, pickup: false }]);
  assert.equal(keys.loadKeys()[0].number, '75');
  assert.deepEqual(Array.from(keys.keyBlfTargets()), ['75']);
  managed.parkSlots = '71';
  assert.equal(keys.loadKeys()[0], null);
  assert.deepEqual(Array.from(keys.keyBlfTargets()), []);
  assert.equal(JSON.parse(data.get('pbxphone.keys.300@example.test'))[0].number, '75');
});

test('initial managed key publication belongs to target account, including empty list', () => {
  const data = new Map();
  const active = { username: '300', domain: 'old.test', managedApi: 'https://api.test' };
  const incoming = { username: '400', domain: 'new.test', managedApi: 'https://api.test' };
  const key = s => `${s.username}@${s.domain}`;
  const keys = load('../src/data/keys.ts', {
    '../config/brand': { BRAND: { maxKeys: 48 } },
    '../modules/features': { isEnabled: () => true }, './prefs': { loadPrefs: () => ({ keysEnabled: true }) },
    './settings': { loadSettings: () => active, accountKey: key, activeAccountId: () => 'active' },
  }, { localStorage: { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v) } });
  data.set('pbxphone.keys.300@old.test', JSON.stringify([{ type: 'contact', label: 'A', number: '301', internal: true }]));
  data.set('pbxphone.keys.400@new.test', JSON.stringify([{ type: 'contact', label: 'B', number: '401', internal: true }]));
  keys.replaceKeys([], incoming);
  assert.equal(keys.loadKeys()[0].number, '301');
  assert.deepEqual(JSON.parse(data.get('pbxphone.keys.400@new.test')), []);
});

test('managed programmed keys stay editable locally (app-owned) and denied parking keys disappear', () => {
  let parking = true;
  const data = new Map();
  const managed = { username: '300', domain: 'example.test', managedApi: 'https://api.test', managedUser: 'u', parkSlots: '75' };
  const keys = load('../src/data/keys.ts', {
    '../config/brand': { BRAND: { maxKeys: 48 } },
    '../modules/features': { isEnabled: f => f === 'parking' ? parking : true },
    './prefs': { loadPrefs: () => ({ keysEnabled: true }) },
    './settings': { loadSettings: () => managed, accountKey: () => '300@example.test', activeAccountId: () => 'managed' },
  }, { localStorage: { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v) } });
  const park = { type: 'park', number: '75', label: 'Garde', internal: false, pickup: false };
  keys.setKey(0, { type: 'contact', number: '301', label: 'Collègue', internal: true, pickup: false });
  keys.setKey(1, park);
  keys.moveKey(0, 2);
  assert.equal(keys.loadKeys()[2].number, '301');
  assert.equal(keys.loadKeys()[1].number, '75');
  parking = false;
  assert.equal(keys.loadKeys()[1], null);
});

test('programmed parking keys lose BLF targets when parking is denied', () => {
  let parking = true;
  const data = new Map();
  const keys = load('../src/data/keys.ts', {
    '../config/brand': { BRAND: { maxKeys: 48 } },
    '../modules/features': { isEnabled: f => f === 'parking' ? parking : true },
    './prefs': { loadPrefs: () => ({ keysEnabled: true }) },
    './settings': { loadSettings: () => ({ username: '300', managedApi: '', parkSlots: '75' }), accountKey: () => 'account', activeAccountId: () => 'account' },
  }, { localStorage: { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v) } });
  keys.setKey(0, { type: 'park', number: '75', label: 'Garde', internal: false, pickup: false });
  keys.setKey(1, { type: 'contact', number: '300', label: 'Poste', internal: true, pickup: false });
  assert.deepEqual(Array.from(keys.keyBlfTargets()), ['75', '300']);
  parking = false;
  assert.deepEqual(Array.from(keys.keyBlfTargets()), ['300']);
});

test('all parking slots may be removed without restoring default 71/72', () => {
  const s = settings();
  s.saveSettings({ ...s.emptySettings(), username: '1001' });
  s.saveCallPreferences({ parkSlots: [] });
  assert.equal(s.loadSettings().parkSlots, '');
  s.saveSettings({ ...s.loadSettings(), parkSlots: '71-72' });
  assert.equal(s.loadSettings().parkSlots, '');
  const source = readFileSync(new URL('../src/ui/parking.ts', import.meta.url), 'utf8');
  assert.match(source, /settings\.parkSlots \?\? emptySettings\(\)\.parkSlots/);
});

test('manual form keeps an existing empty parking list rather than restoring defaults', () => {
  const s = settings();
  assert.equal(s.manualParkSlots('', false), '');
  assert.equal(s.manualParkSlots('', true), '71-72');
  const manual = readFileSync(new URL('../src/ui/settings/manual.ts', import.meta.url), 'utf8');
  assert.match(manual, /parkSlots: manualParkSlots\(get\("parkSlots"\), addingAccount\)/);
});

test('opening manual settings for an existing account loads current preferences', () => {
  const formCalls = [];
  const state = { settings: { username: '300', parkSlots: '71,72,75', voicemailNumber: '*98' }, addingAccount: false };
  const nodes = new Map();
  const node = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { hidden: true, scrollTop: 0 });
    return nodes.get(selector);
  };
  const panels = load('../src/ui/settings/panels.ts', {
    '../../app/state': state,
    '../../data/settings': { isComplete: s => !!s.username },
    '../../services/tones': { stopTones() {} },
    '../dom': { $: node },
    './manual': { TEST_SERVER: false, fillForm: s => formCalls.push(s), fillFormFor() {} },
    './profile': { fillProfileForm() {} },
    './call-preferences': { renderCallPreferences() {} },
  }, { document: { querySelectorAll: () => [] } });
  panels.showPanel('manual');
  assert.equal(formCalls.at(-1), state.settings);
});
