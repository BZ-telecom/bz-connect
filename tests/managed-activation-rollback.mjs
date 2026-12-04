import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/app/accounts.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

function activation(regState, throwAt) {
  const calls = [];
  const previous = { username: '300', managedApi: 'https://old.test' };
  let current = previous;
  let disconnects = 0, connects = 0;
  const phone = { allCalls: [], regState, dnd: false, disconnect: async () => { calls.push('disconnect'); if (++disconnects === 1 && throwAt === 'disconnect') throw new Error('transport down'); if (disconnects === 1 && throwAt === 'null') throw null; if (disconnects === 1 && throwAt === 'hostile') throw { get message() { throw new Error('getter failed'); } }; } };
  const state = { phone, get settings() { return current; }, get addingAccount() { return false; }, setSettings(s) { current = s; calls.push(`settings:${s.username}`); }, setAddingAccount() {}, setVerifyingAccount() {} };
  const managed = { applyAccountFeatures: () => calls.push('features'), discardManagedActivation: () => calls.push('discard'), finishManagedActivation: () => calls.push('commit'), managedSignOut() {} };
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === './state') return state;
    if (id === './connection') return { connect: async () => { calls.push('connect'); if (++connects === 1 && throwAt === 'connect') throw new Error('transport down'); }, lastRegDetail: 'refus' };
    if (id === '../data/settings') return { isComplete: () => true, emptySettings: () => ({}), saveSettings: () => calls.push('save') };
    if (id === '../ui/settings/managed') return managed;
    if (id === '../ui/dom') return { toast() {} };
    if (id === '../ui/keys') return { refreshKeys: () => calls.push('keys') };
    if (id === '../ui/identity') return { renderIdentity() {} };
    if (id === '../ui/settings/manual') return { fillForm() {} };
    if (id === '../ui/settings/panels') return { closeAddAccount() {}, showPanel() {} };
    if (id === '../ui/navigation') return { showView() {} };
    return {};
  }, window: {} });
  return { exports, calls, get settings() { return current; } };
}

test('thrown SIP disconnect or connect restores previous account and discards pending extras', async () => {
  for (const failure of ['disconnect', 'connect', 'null', 'hostile']) {
    const h = activation('registered', failure);
    assert.equal(await h.exports.activate({ username: '400', managedApi: 'https://new.test' }), false, failure);
    assert.equal(h.settings.username, '300', failure);
    assert.equal(h.calls.includes('discard'), true, failure);
    assert.equal(h.calls.includes('commit'), false, failure);
  }
});

test('failed SIP activation discards pending managed extras and restores old account', async () => {
  const h = activation('error');
  assert.equal(await h.exports.activate({ username: '400', managedApi: 'https://new.test' }), false);
  assert.equal(h.settings.username, '300');
  assert.equal(h.calls.includes('discard'), true);
  assert.equal(h.calls.includes('commit'), false);
  assert.equal(h.calls.includes('features'), false);
});

test('successful SIP activation commits managed extras after account switch', async () => {
  const h = activation('registered');
  assert.equal(await h.exports.activate({ username: '400', managedApi: 'https://new.test' }), true);
  assert.equal(h.settings.username, '400');
  assert.equal(h.calls.indexOf('commit') > h.calls.indexOf('save'), true);
  assert.equal(h.calls.indexOf('commit') < h.calls.indexOf('keys'), true);
  assert.equal(h.calls.includes('discard'), false);
});
