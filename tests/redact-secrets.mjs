import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/services/redact.ts', import.meta.url), 'utf8');
const exports = {};
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports });
const { redactSecrets } = exports;

test('tokens, QR content and passwords never reach a log line', () => {
  const opaque = 'A'.repeat(20) + 'b_c-' + 'D'.repeat(19);
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZXZpY2UifQ.' + 'x'.repeat(43);
  const qr = '{"type":"bzconnect-managed-enrollment","version":2,"server":"https://x.test","enrollmentId":"12345678-1234-4234-8234-123456789abc"}';
  const line = `refresh ${opaque} jwt ${jwt} qr ${qr} body {"password":"s3cret","pollToken":"${opaque}"} url https://x.test/#prov=abc&x=1 Bearer abc.def`;
  const out = redactSecrets(line);
  for (const secret of [opaque, jwt, 's3cret', 'enrollmentId', '#prov=abc', 'Bearer abc.def']) assert.ok(!out.includes(secret), `still contains ${secret}: ${out}`);
  assert.match(out, /\[masqué\]/);
});

test('ordinary diagnostics are left untouched', () => {
  const line = 'Réponse de confirmation refusée (HTTP 403 FORBIDDEN, étape attente) poste 211@sip04.bztelecom.ca:5071';
  assert.equal(redactSecrets(line), line);
});

test('the source avoids regex lookbehind (older iOS WebViews cannot parse it)', () => {
  assert.ok(!source.includes('(?<!') && !source.includes('(?<='));
});
