import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import ts from 'typescript';

function settings() {
  const data = new Map();
  const localStorage = { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) };
  const exports = {};
  const source = readFileSync(new URL('../src/data/settings.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, localStorage });
  return { ...exports, data };
}

test('local parking and voicemail preferences survive sync saves and stay account-specific', () => {
  const s = settings();
  s.saveSettings({ ...s.emptySettings(), username: '1001', parkSlots: '71-78' });
  const first = s.activeAccountId();
  s.saveCallPreferences({ voicemailNumber: '*98', parkSlots: ['71','72','75'] });
  s.saveSettings({ ...s.loadSettings(), parkSlots: '71-78', voicemailNumber: '*97' });
  assert.equal(s.loadSettings().parkSlots, '71,72,75');
  assert.equal(s.loadSettings().voicemailNumber, '*98');
  s.saveSettings({ ...s.emptySettings(), username: '1002' }, { asNew: true });
  assert.equal(s.loadSettings().parkSlots, '71-72');
  s.setActiveAccount(first);
  assert.equal(s.loadSettings().parkSlots, '71,72,75');
  assert.equal(s.applyCallPreferences({ ...s.loadSettings(), parkSlots: '71-78' }).parkSlots, '71,72,75');
});

test('slot validation rejects duplicates, invalid numbers and auto park number', () => {
  const s = settings();
  for (const slots of [['71','71'], ['70'], ['abc'], ['123456789']])
    assert.throws(() => s.validateParkSlots(slots));
  assert.equal(s.validateParkSlots(['71','72','75']), '71,72,75');
});

test('account settings expose independent parking and voicemail form', () => {
  const page = readFileSync(new URL('../src/views/settings/compte.html', import.meta.url), 'utf8');
  assert.match(page, /id="call-preferences"/);
  assert.match(page, /id="parking-slot-list"/);
  assert.match(page, /id="voicemail-preference"/);
  assert.match(page, /id="add-parking-slot"/);
  const modules = readFileSync(new URL('../src/modules/index.ts', import.meta.url), 'utf8');
  assert.match(modules, /initCallPreferences/);
});

test('saving a changed parking list refreshes subscribed BLF targets', () => {
  const source = readFileSync(new URL('../src/ui/settings/call-preferences.ts', import.meta.url), 'utf8');
  assert.match(source, /phone\.setBlfTargets\(allBlfTargets\(\)\)/);
});
