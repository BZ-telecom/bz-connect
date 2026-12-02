import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { URL } from 'node:url';
import ts from 'typescript';

const source = readFileSync(new URL('../src/services/managed.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function service(bridge) {
  const exports = {};
  vm.runInNewContext(compiled, { exports, require(id) {
    if (id === '../config/brand') return { BRAND: {} };
    if (id === '../platform/runtime') return { desktop: undefined };
    if (id === '../platform/sip-bridge') return { sipBridge: bridge };
    if (id === '../modules/features') return { FEATURES: [] };
    throw Error(id);
  } });
  return exports;
}
const domain = 'sip111.bztelecom.ca:5174';
test('managed UDP retains exact authority and leaves WSS empty', () => {
  const result = service({ open() {} }).managedSipSettings('UDP', domain, '');
  assert.deepEqual({ ...result }, { transport: 'udp', domain, sipServer: domain, wssUrl: '' });
});
test('managed UDP accepts bare hostname without fabricating a port or websocket', () => {
  const result = service({ open() {} }).managedSipSettings('UDP', 'sip.example.test', '');
  assert.deepEqual({ ...result }, { transport: 'udp', domain: 'sip.example.test', sipServer: 'sip.example.test', wssUrl: '' });
});
test('managed UDP accepts canonical DNS labels with explicit port 5071', () => {
  const authority = 'sip-1.branch.example.test:5071';
  const result = service({ open() {} }).managedSipSettings('UDP', authority, '');
  assert.deepEqual({ ...result }, { transport: 'udp', domain: authority, sipServer: authority, wssUrl: '' });
});
test('managed UDP rejects malformed DNS labels and port literals', () => {
  const managed = service({ open() {} });
  for (const authority of [
    'sip.-evil.test', 'sip.evil-.test', '-sip.example.test', 'sip-.example.test',
    'sip..example.test', '.sip.example.test', 'sip.example.test.',
    'sip.example.test:0', 'sip.example.test:065', 'sip.example.test:65536',
    'sip.example.test:', 'sip.example.test:5071:2',
    `${'a'.repeat(64)}.test`, `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}`,
  ]) {
    assert.throws(() => managed.managedSipSettings('UDP', authority, ''), /Domaine SIP classique invalide/, authority);
  }
});
test('managed WSS retains websocket and does not select native UDP', () => {
  const result = service(undefined).managedSipSettings('WSS', 'sip.example.test', 'wss://sip.example.test/ws');
  assert.deepEqual({ ...result }, { transport: 'wss', domain: 'sip.example.test', sipServer: '', wssUrl: 'wss://sip.example.test/ws' });
});
test('UDP refuses unavailable bridge and mixed websocket payload', () => {
  assert.throws(() => service(undefined).managedSipSettings('UDP', domain, ''), /SIP classique|UDP/);
  assert.throws(() => service({ open() {} }).managedSipSettings('UDP', domain, 'wss://invented.test/ws'), /WebSocket|invalide/);
  assert.throws(() => service({ open() {} }).managedSipSettings('UDP', 'sip.example.test:0001', ''), /domaine|serveur|invalide/i);
  assert.throws(() => service({ open() {} }).managedSipSettings('TCP', domain, ''), /transport/i);
});
