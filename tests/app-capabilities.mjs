import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const managed = readFileSync(new URL('../src/services/managed.ts', import.meta.url), 'utf8');
const modules = readFileSync(new URL('../src/modules/index.ts', import.meta.url), 'utf8');

test('declared capabilities only name functions the app really ships', () => {
  const block = /APP_CAPABILITIES = \[([\s\S]*?)\]/.exec(managed)?.[1] ?? '';
  const declared = [...block.matchAll(/"([a-zA-Z]+)"/g)].map(m => m[1]);
  assert.ok(declared.length > 0);
  // Gérés par le PBX : présents sans module dédié (appels, composition de la messagerie)
  const pbxOwned = ['incomingCalls', 'outgoingCalls', 'voicemail'];
  const gated = [...modules.matchAll(/feature: "([a-zA-Z]+)"/g)].map(m => m[1]);
  for (const c of declared) assert.ok(pbxOwned.includes(c) || gated.includes(c), `capacité sans module : ${c}`);
  assert.equal(new Set(declared).size, declared.length);
  for (const absent of ['mms', 'queueReports']) assert.ok(!declared.includes(absent), `${absent} n'existe pas encore dans l'app`);
});
