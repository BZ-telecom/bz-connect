import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { parseEnrollmentQr, EnrollmentRequest } from '../src/services/enrollment-v2.ts';
const origin='https://example.test';
const id='12345678-1234-4234-8234-123456789abc';
const token='A'.repeat(43);
const qr=JSON.stringify({type:'bzconnect-managed-enrollment',version:2,server:origin,enrollmentId:id});
test('strict nonsecret QR and inert preview',()=>{
 assert.equal(parseEnrollmentQr(qr)?.enrollmentId,id);
 for(const bad of [qr.replace(origin,'http://example.test'),qr.replace(origin,origin+'/path'),qr.slice(0,-1)+',"code":"secret"}',qr.replace('4234','ZZZZ')]) assert.throws(()=>parseEnrollmentQr(bad));
 assert.equal(parseEnrollmentQr('{"username":"100"}'),undefined);
});
test('duplicate decoded managed QR keys are rejected before legacy routing',()=>{
 for (const key of ['type','server','enrollmentId']) {
  const parsed=JSON.parse(qr);
  const duplicate=qr.slice(0,-1)+`,"${key}":${JSON.stringify(parsed[key])}}`;
  assert.throws(()=>parseEnrollmentQr(duplicate),/Invitation gérée invalide/,key);
  const escaped=key.replace(/^./,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  assert.throws(()=>parseEnrollmentQr(qr.slice(0,-1)+`,"${escaped}":${JSON.stringify(parsed[key])}}`),/Invitation gérée invalide/,escaped);
 }
 assert.throws(()=>parseEnrollmentQr(qr.replace('"type":"bzconnect-managed-enrollment"','"type":"bzconnect-managed-enrollment","type":"generic"')),/Invitation gérée invalide/);
 assert.equal(parseEnrollmentQr('{"username":"100","username":"101"}'),undefined);
 assert.equal(parseEnrollmentQr('{"note":"escaped \\u0022server\\u0022 text"}'),undefined);
 assert.throws(()=>parseEnrollmentQr(qr.slice(0,-1)+',"note":"escaped \\u0022server\\u0022 text"}'),/Invitation gérée invalide/);
});
test('explicit request, pending, approved claim and session',async()=>{
 const calls=[];let activated;
 const replies=[{requestId:id,pollToken:token,status:'pending',expiresAt:new Date(Date.now()+300000).toISOString()},{status:'pending'},{status:'approved',claimToken:'B'.repeat(43)},{status:'authenticated',tokenType:'Bearer',sessionId:id,accessToken:'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZXZpY2UifQ.'+'A'.repeat(43),refreshToken:token,expiresIn:900,tenantId:id,userId:id,deviceId:id}];
 const fetcher=async(url,opts)=>{calls.push([url,JSON.parse(opts.body)]);return new globalThis.Response(JSON.stringify(replies.shift()),{status:calls.length===1?202:calls.length===4?201:200,headers:{'content-type':'application/json'}})};
 const request=new EnrollmentRequest(parseEnrollmentQr(qr),id,async s=>{activated=s},fetcher);
 assert.equal(calls.length,0);await request.start();assert.equal(request.requestId,id);await request.poll();assert.equal(activated,undefined);await request.poll();assert.equal(request.status,'claimed');assert.equal(activated.deviceId,id);assert.equal(calls.length,4);
});
test('activation failure after claim is reported, never marked claimed',async()=>{
 const replies=[{requestId:id,pollToken:token,status:'pending',expiresAt:new Date(Date.now()+300000).toISOString()},{status:'approved',claimToken:'B'.repeat(43)},{status:'authenticated',tokenType:'Bearer',sessionId:id,accessToken:'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZXZpY2UifQ.'+'A'.repeat(43),refreshToken:token,expiresIn:900,tenantId:id,userId:id,deviceId:id}];
 let calls=0;
 const fetcher=async()=>new globalThis.Response(JSON.stringify(replies.shift()),{status:++calls===1?202:calls===3?201:200,headers:{'content-type':'application/json'}});
 const request=new EnrollmentRequest(parseEnrollmentQr(qr),id,async()=>{throw new Error('SIP refused')},fetcher);
 await request.start(); await assert.rejects(request.poll(),/SIP refused/); assert.equal(calls,3); assert.notEqual(request.status,'claimed');
});
test('cancel is refused once the claim starts, including during slow activation',async()=>{
 const replies=[{requestId:id,pollToken:token,status:'pending',expiresAt:new Date(Date.now()+300000).toISOString()},{status:'approved',claimToken:'B'.repeat(43)},{status:'authenticated',tokenType:'Bearer',sessionId:id,accessToken:'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZXZpY2UifQ.'+'A'.repeat(43),refreshToken:token,expiresIn:900,tenantId:id,userId:id,deviceId:id}];
 let calls=0; let release; const activation=new Promise(resolve=>{release=resolve}); let request;
 const fetcher=async()=>new globalThis.Response(JSON.stringify(replies.shift()),{status:++calls===1?202:calls===3?201:200,headers:{'content-type':'application/json'}});
 request=new EnrollmentRequest(parseEnrollmentQr(qr),id,async()=>{assert.equal(request.status,'activating');assert.equal(request.cancel(),false);await activation},fetcher,()=>{assert.equal(request.status,'claiming');assert.equal(request.cancel(),false)});
 await request.start();const pending=request.poll();await Promise.resolve();await Promise.resolve();release();await pending;
 assert.equal(request.status,'claimed');assert.equal(calls,3);
});

test('claim body stall times out without pretending cancellation succeeded',async()=>{
 let calls=0; let activated=false;
 const fetcher=async()=>{
  calls++;
  if(calls===3) return {status:201,redirected:false,url:'',headers:new globalThis.Headers({'content-type':'application/json'}),text:()=>new Promise(()=>{})};
  const reply=calls===1?{requestId:id,pollToken:token,status:'pending',expiresAt:new Date(Date.now()+300000).toISOString()}:{status:'approved',claimToken:'B'.repeat(43)};
  return new globalThis.Response(JSON.stringify(reply),{status:calls===1?202:200,headers:{'content-type':'application/json'}});
 };
 const request=new EnrollmentRequest(parseEnrollmentQr(qr),id,()=>{activated=true},fetcher,undefined,25);
 await request.start();
 await assert.rejects(request.poll(),/délai|timeout/i);
 assert.equal(calls,3);assert.equal(activated,false);assert.equal(request.cancel(),false);
 assert.equal(request.status,'claiming');assert.equal(request.requestId,'');
 assert.notEqual(request.status,'cancelled');assert.notEqual(request.status,'claimed');
});
test('claim transport error leaves outcome uncertain and request tokens unavailable',async()=>{
 let calls=0;
 const fetcher=async()=>{
  calls++;
  if(calls===3) throw new Error('network lost');
  const reply=calls===1?{requestId:id,pollToken:token,status:'pending',expiresAt:new Date(Date.now()+300000).toISOString()}:{status:'approved',claimToken:'B'.repeat(43)};
  return new globalThis.Response(JSON.stringify(reply),{status:calls===1?202:200,headers:{'content-type':'application/json'}});
 };
 const request=new EnrollmentRequest(parseEnrollmentQr(qr),id,()=>{throw new Error('unexpected activation')},fetcher);
 await request.start();await assert.rejects(request.poll(),/network lost/);
 assert.equal(request.status,'claiming');assert.equal(request.requestId,'');assert.equal(request.cancel(),false);
 await assert.rejects(request.poll(),/Demande indisponible/);
});
test('UI distinguishes uncertain claim without a saved session from denied confirmation',()=>{
 const source=readFileSync(new globalThis.URL('../src/ui/settings/provisioning.ts',import.meta.url),'utf8');
 assert.match(source,/const claimOutcomeUncertain = \(\) => request\.status === "claiming"/);
 assert.match(source,/preflightPendingEnrollment\(\)[\s\S]*request\.start\(\)/);
 assert.match(source,/readPendingEnrollment\(qr, id\)[\s\S]{0,220}claimValidated\(\)[\s\S]{0,220}Appareil autorisé, mais session non enregistrée/);
 assert.match(source,/claimOutcomeUncertain\(\)[\s\S]{0,400}Courriel confirmé, mais la connexion n'a pas pu être finalisée\. Scanne le même QR pour recevoir un nouveau courriel/);
});
test('cancel clears identifier and blocks polling',async()=>{
 const r=new EnrollmentRequest(parseEnrollmentQr(qr),id,()=>{},async()=>new globalThis.Response(JSON.stringify({requestId:id,pollToken:token,status:'pending',expiresAt:new Date(Date.now()+300000).toISOString()}),{status:202,headers:{'content-type':'application/json'}}));
 await r.start();r.cancel();assert.equal(r.requestId,'');await assert.rejects(()=>r.poll());
});
