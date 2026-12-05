import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new globalThis.URL('../electron/main.cjs', import.meta.url), 'utf8');
const handler = source.match(/ipcMain\.handle\("bz:managed-fetch", async \(e, url, init\) => \{[\s\S]*?\n\}\);/)?.[0];
assert.ok(handler, 'real managed-fetch handler is present');
function bridge(fetch, timer = globalThis.setTimeout) {
  let invoke;
  vm.runInNewContext(handler, {
    ipcMain: { handle(_name, fn) { invoke = fn; } },
    fromApp: () => true,
    net: { fetch }, URL: globalThis.URL, AbortController: globalThis.AbortController, setTimeout: timer, clearTimeout: globalThis.clearTimeout,
  });
  return (url, init) => invoke({}, url, init);
}
const url = 'https://bzconnect01.bztelecom.ca/api/v1/enrollment/requests/123e4567-e89b-42d3-a456-426614174000/claim';
test('credential-bearing requests never reach arbitrary hosts or unrelated paths', async () => {
  const calls = [];
  const call = bridge(async (target, init) => { calls.push({target, init}); return {status:200,url:target,headers:new globalThis.Headers({'content-type':'application/json'}),text:async()=> '{}'}; });
  for (const target of [
    'https://attacker.test/api/v1/auth/login',
    'https://bzconnect01.bztelecom.ca/other/api/v1/auth/login',
    'https://bzconnect01.bztelecom.ca/api/v1/secret/export',
    'https://bzconnect01.bztelecom.ca:444/api/v1/auth/login',
    'https://user@bzconnect01.bztelecom.ca/api/v1/auth/login',
    'https://bzconnect01.bztelecom.ca/api/v1/%61uth/login',
    'https://bzconnect01.bztelecom.ca/api/v1/auth/login?token=secret',
    'https://bzconnect01.bztelecom.ca/api/v1/auth/login#fragment',
    'https://bzconnect01.bztelecom.ca/api/v1/auth\\login',
  ]) await assert.rejects(call(target, {method:'POST',headers:{Authorization:'Bearer secret'},body:'secret'}), /refuse/i, target);
  assert.equal(calls.length, 0);
});
test('only canonical managed routes reach the network', async () => {
  const calls = [];
  const call = bridge(async target => { calls.push(target); return {status:200,url:target,redirected:false,headers:new globalThis.Headers({'content-type':'application/json'}),text:async()=> '{}'}; });
  const base = 'https://bzconnect01.bztelecom.ca/api/v1/';
  const routes = ['auth/activate','auth/login','auth/mfa','auth/refresh','auth/logout',
    'devices/123e4567-e89b-42d3-a456-426614174000/force-sync',
    'devices/123e4567-e89b-42d3-a456-426614174000/revoke',
    'devices/123e4567-e89b-42d3-a456-426614174000/applied',
    'devices/123e4567-e89b-42d3-a456-426614174000/capabilities',
    'provisioning/permissions.xml?revision=5','provisioning/branding.xml?revision=5','provisioning/codecs.xml?revision=5',
    'provisioning/sip-credentials','provisioning/config.xml?revision=1',
    'provisioning/features.xml?revision=2','provisioning/blf.xml?revision=3',
    'provisioning/contacts.xml?revision=4','enrollment/requests',
    'enrollment/requests/123e4567-e89b-42d3-a456-426614174000/poll',
    'enrollment/requests/123e4567-e89b-42d3-a456-426614174000/claim'];
  for (const route of routes) await call(base + route);
  assert.deepEqual(calls, routes.map(route => base + route));
});
test('307 claim does not follow redirect or disclose response body', async () => {
  const calls = [];
  const call = bridge(async (target, init) => {
    calls.push({target, init});
    return new globalThis.Response('private', {status: 307, headers: {location:'https://attacker.test/collect', 'content-type':'application/json'}});
  });
  await assert.rejects(call(url, {method:'POST', body:'claimToken=secret', redirect:'error'}), /refuse/i);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.redirect, 'manual');
  assert.equal(calls[0].target, url);
});
test('201 returns exact URL and actual content type', async () => {
  const call = bridge(async (target) => ({status:201, url:target, redirected:false, headers:new globalThis.Headers({'content-type':'application/json; charset=utf-8'}), text:async()=>'{"ok":true}'}));
  const result = await call(url, {method:'POST'});
  assert.equal(result.status,201);
  assert.equal(result.url,url);
  assert.equal(result.contentType,'application/json; charset=utf-8');
  assert.equal(result.body,'{"ok":true}');
});
test('stalled response body is bounded even when abort is ignored', async () => {
  const original = globalThis.setTimeout;
  const call = bridge(async (target) => ({status:200,url:target,redirected:false,headers:new globalThis.Headers({'content-type':'application/json'}),text:()=>new Promise(()=>{})}), (fn, ms) => original(fn, ms === 15000 ? 20 : ms));
  await Promise.race([
    assert.rejects(call(url, {method:'POST'}), /timeout|expire|delai|délai|abort/i),
    new Promise((_, reject) => original(() => reject(Error('bridge remained pending')), 250)),
  ]);
});
test('unexpected final URL is rejected without body disclosure', async () => {
  const call = bridge(async () => ({status:201,url:'https://attacker.test/collect',redirected:true,headers:new globalThis.Headers({'content-type':'application/json'}),text:async()=>{throw Error('body read');}}));
  await assert.rejects(call(url,{method:'POST'}), /refuse/i);
});
