import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/modules/features.ts', import.meta.url), 'utf8');
function features() {
  const exports = {};
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(compiled, { exports, localStorage: { getItem: () => null } });
  return exports;
}

test('managed provisioning cannot disable PBX-owned calls, but still denies other rights', () => {
  const f = features();
  f.setFeatures({ incomingCalls: false, outgoingCalls: false, parking: false, contacts: false }, 'provisioning');
  assert.equal(f.isEnabled('incomingCalls'), true);
  assert.equal(f.isEnabled('outgoingCalls'), true);
  assert.equal(f.isEnabled('parking'), false);
  assert.equal(f.isEnabled('contacts'), false);
  assert.equal(f.featureSource(), 'provisioning');
  f.setFeatures({ incomingCalls: false, outgoingCalls: false, parking: true }, 'provisioning');
  assert.equal(f.isEnabled('incomingCalls'), true);
  assert.equal(f.isEnabled('outgoingCalls'), true);
  assert.equal(f.isEnabled('parking'), true);
});

test('test overrides and unmanaged defaults remain independent', () => {
  const f = features();
  f.setFeatures({ incomingCalls: false, outgoingCalls: false }, 'test');
  assert.equal(f.isEnabled('incomingCalls'), false);
  assert.equal(f.isEnabled('outgoingCalls'), false);
  f.setFeatures(null);
  assert.equal(f.isEnabled('incomingCalls'), true);
  assert.equal(f.isEnabled('outgoingCalls'), true);
});
