import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = (path) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

/** Coffre natif simulé (iOS / Android) : garde le bloc JSON comme le ferait le Trousseau ou le Keystore. */
async function nativeVault(initial = '') {
  const store = { data: initial, saves: 0 };
  const ctx = {
    exports: {}, console: { warn() {} }, setTimeout, crypto: globalThis.crypto, Promise,
    Capacitor: { isNativePlatform: () => true },
    require: (id) => id === './bzcall' ? { BzCallNative: {
      secretLoad: async () => ({ data: store.data }),
      secretSave: async ({ data }) => { store.data = data; store.saves++; },
    } } : {},
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(compile('../src/platform/secret-vault.ts'), ctx);
  await ctx.exports.initSecretVault();
  return { vault: ctx.bzVault, store, flush: () => new Promise(r => setTimeout(r, 20)) };
}

function settingsWith(vault) {
  const data = new Map();
  const exports = {};
  const ctx = { exports, require: () => ({}), localStorage: { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) }, bzVault: vault };
  ctx.globalThis = ctx;
  vm.runInNewContext(compile('../src/data/settings.ts'), ctx);
  exports.__storage = data;
  return exports;
}

test('native vault seals secrets: only an opaque reference reaches localStorage', async () => {
  const { vault, store, flush } = await nativeVault();
  assert.equal(vault.backend, 'natif');
  const s = settingsWith(vault);
  s.saveSettings({ ...s.emptySettings(), username: '211', domain: 'sip04.bztelecom.ca:5071', password: 'MotDePasse-SIP-211' });
  const raw = s.__storage.get('pbxphone.accounts');
  assert.ok(!raw.includes('MotDePasse-SIP-211'), raw);
  assert.match(raw, /enc:v1:ref:/);
  assert.equal(s.loadSettings().password, 'MotDePasse-SIP-211');
  assert.equal(s.loadSettings().domain, 'sip04.bztelecom.ca:5071', 'le format poste@sipXX:PORT reste intact');
  await flush();
  assert.ok(store.data.includes('MotDePasse-SIP-211'), 'le secret est confié au coffre natif');
});

test('a previously plaintext secret is migrated into the vault on first read', async () => {
  const { vault } = await nativeVault();
  const s = settingsWith(vault);
  s.__storage.set('pbxphone.accounts', JSON.stringify([{ id: 'a1', settings: { ...s.emptySettings(), username: '300', domain: 'sip04.bztelecom.ca:5071', password: 'clair-300' } }]));
  assert.equal(s.listAccounts()[0].settings.password, 'clair-300');
  assert.ok(!s.__storage.get('pbxphone.accounts').includes('clair-300'));
});

test('changing or removing a password drops the old secret from the vault', async () => {
  const { vault, store, flush } = await nativeVault();
  const s = settingsWith(vault);
  s.saveSettings({ ...s.emptySettings(), username: '211', domain: 'sip04.bztelecom.ca:5071', password: 'ancien' });
  s.saveSettings({ ...s.loadSettings(), password: 'nouveau' });
  await flush();
  assert.ok(!store.data.includes('ancien'), store.data);
  assert.ok(store.data.includes('nouveau'));
});

test('vault reloads its secrets at the next start', async () => {
  const first = await nativeVault();
  const ref = first.vault.sealSecret('jeton-de-rafraichissement');
  await first.flush();
  const second = await nativeVault(first.store.data);
  assert.equal(second.vault.openSecret(ref), 'jeton-de-rafraichissement');
});

test('without any usable vault, settings keep working as before', () => {
  const s = settingsWith(undefined);
  s.saveSettings({ ...s.emptySettings(), username: '211', domain: 'sip04.bztelecom.ca:5071', password: 'p' });
  assert.equal(s.loadSettings().password, 'p');
});
