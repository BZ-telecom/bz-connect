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
  return load('../src/data/settings.ts', {}, { localStorage: {
    getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k),
  } });
}

test('parking denied excludes its BLF slots but retains contact targets', () => {
  const parking = load('../src/ui/parking.ts', {
    '../app/state': { settings: { username: '1001', parkSlots: '71-72' } },
    '../data/contacts': { blfTargets: () => ['1002'] }, '../data/keys': { keysActive: () => false },
    '../data/settings': { isComplete: () => true },
    '../modules/features': { isEnabled: f => f !== 'parking' },
  });
  assert.deepEqual(Array.from(parking.allBlfTargets()), ['1002']);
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

test('rendered editor hides on panel exit, account removal and feature denial', () => {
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
  assert.equal(node('#call-preferences').hidden, false);
  view.renderCallPreferences('profile');
  assert.equal(node('#call-preferences').hidden, true);
  view.renderCallPreferences('choices');
  voicemail = false;
  view.renderCallPreferences('choices');
  assert.equal(node('#call-preferences').hidden, true);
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

test('programmed parking keys lose BLF targets when parking is denied', () => {
  let parking = true;
  const data = new Map();
  const keys = load('../src/data/keys.ts', {
    '../config/brand': { BRAND: { maxKeys: 48 } },
    '../modules/features': { isEnabled: f => f === 'parking' ? parking : true },
    './prefs': { loadPrefs: () => ({ keysEnabled: true }) },
    './settings': { activeAccountId: () => 'account' },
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
