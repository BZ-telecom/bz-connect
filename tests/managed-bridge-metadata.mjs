import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new globalThis.URL('../src/services/managed.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const api = 'https://example.test/api/v1';
const requested = `${api}/auth/login`;
function service(reply) {
  const exports = {};
  const desktop = { managedFetch: async () => reply };
  const storage = { getItem: () => api, setItem: () => {} };
  const context = { exports, require(id) {
    if (id === '../config/brand') return { BRAND: { managedApiUrl: api } };
    if (id === '../platform/runtime') return { desktop };
    if (id === '../platform/sip-bridge') return { sipBridge: undefined };
    if (id === '../modules/features') return { FEATURES: [] };
    throw Error(`Unexpected import ${id}`);
  }, window: { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }, localStorage: storage, crypto: { randomUUID: () => '12345678-1234-4123-8123-123456789abc' }, AbortController: globalThis.AbortController, Response: globalThis.Response, fetch: () => { throw Error('browser fetch used'); }, Date, URL: globalThis.URL };
  vm.runInNewContext(compiled, context);
  return exports;
}
const payload = JSON.stringify({ status: 'authenticated', accessToken: 'a', refreshToken: 'r', deviceId: '12345678-1234-4123-8123-123456789abc', tenantId: 't', userId: 'u', expiresIn: 60 });
for (const [name, change] of [
  ['missing URL', { url: undefined }], ['mismatched URL', { url: 'https://other.test/api/v1/auth/login' }],
  ['missing content type', { contentType: undefined }], ['wrong content type', { contentType: 'text/html' }],
]) test(`managed login refuses bridge ${name}`, async () => {
  const { managedLogin } = service({ status: 200, body: payload, url: requested, contentType: 'application/json; charset=utf-8', ...change });
  await assert.rejects(managedLogin('user', 'secret', 'company', async () => ''), /refus|joindre|invalide/i);
});
test('managed login accepts matching metadata', async () => {
  const { managedLogin } = service({ status: 200, body: payload, url: requested, contentType: 'application/json; charset=utf-8' });
  assert.equal((await managedLogin('user', 'secret', 'company', async () => '')).tenantId, 't');
});
