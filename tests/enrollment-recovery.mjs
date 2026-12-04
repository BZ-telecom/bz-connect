import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Buffer} from 'node:buffer';
import vm from 'node:vm';
import ts from 'typescript';
import {savePendingEnrollment, readPendingEnrollment, clearPendingEnrollment, preflightPendingEnrollment} from '../src/services/enrollment-recovery.ts';
const device='12345678-1234-4234-8234-123456789abc';
const tenant='22345678-1234-4234-8234-123456789abc';
const user='32345678-1234-4234-8234-123456789abc';
const qr={type:'bzconnect-managed-enrollment',version:2,server:'https://example.test',enrollmentId:device};
const session={api:qr.server+'/api/v1',deviceId:device,tenantId:tenant,userId:user,refreshToken:'A'.repeat(43),accessToken:'secret'};
const storage=()=>{const map=new Map();globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};return map};
const desktop=()=>{Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'Electron'}});globalThis.bzDesktop={sealSecret:v=>Buffer.from(v).toString('base64'),openSecret:v=>Buffer.from(v,'base64').toString()}};
test('preflight checks vault and writable storage without retaining a canary',()=>{
 desktop();const map=storage();const seal=globalThis.bzDesktop.sealSecret;
 globalThis.bzDesktop.sealSecret=()=>{throw Error('offline')};
 assert.throws(()=>preflightPendingEnrollment(),/Coffre/);assert.equal(map.size,0);
 globalThis.bzDesktop.sealSecret=seal;
 globalThis.localStorage.setItem=()=>{throw Error('quota')};
 assert.throws(()=>preflightPendingEnrollment(),/Stockage/);assert.equal(map.size,0);
 storage();preflightPendingEnrollment();assert.equal(globalThis.localStorage.getItem('pbxphone.pendingEnrollment'),null);
});
test('late rotated seal failure purges only its binding',async()=>{
 desktop();storage();const otherQr={...qr,enrollmentId:tenant};const other={...session,refreshToken:'B'.repeat(43)};
 savePendingEnrollment(qr,session);savePendingEnrollment(otherQr,other);
 const source=fs.readFileSync(new globalThis.URL('../src/ui/settings/managed.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};let pending;
 vm.runInNewContext(compiled,{exports,require(id){
  if(id==='../../services/enrollment-recovery') return {savePendingEnrollment,readPendingEnrollment,clearPendingEnrollment};
  if(id==='../../services/managed') return {managedPull:async(s)=>{pending=s;return {revision:1,displayName:'',sipUsername:'100',sipPassword:'sip',domain:'example.test',wssUrl:'wss://example.test',features:{},keys:[],contacts:[],refreshSeconds:300}},deviceId:()=>device};
  if(id==='../../app/state') return {settings:{debug:false}};
  if(id==='../../config/brand') return {BRAND:{callPickup:false}};
  if(id==='../../data/settings') return {applyCallPreferences:s=>s,emptySettings:()=>({parkNumber:'70',parkSlots:'71-78'})};
  return new Proxy({}, {get:()=>()=>{}});
 },Date,JSON});
 await exports.retryPendingEnrollment(qr,device);
 pending.refreshToken='C'.repeat(43);globalThis.bzDesktop.sealSecret=()=>{throw Error('offline')};
 assert.throws(()=>pending.onRefresh(pending),/Coffre/);
 desktop();assert.equal(readPendingEnrollment(qr,device),undefined);
 assert.equal(readPendingEnrollment(otherQr,device)?.refreshToken,other.refreshToken);
 exports.finishPendingEnrollment(qr,device);assert.equal(pending.onRefresh,undefined);
});
test('desktop seals pending refresh, opens after restart and rejects tampering',()=>{
 desktop();const map=storage();savePendingEnrollment(qr,session);
 assert.doesNotMatch(map.get('pbxphone.pendingEnrollment'),new RegExp(session.refreshToken));
 assert.match(map.get('pbxphone.pendingEnrollment'),/enc:v1:/);
 assert.equal(readPendingEnrollment(qr,device)?.refreshToken,session.refreshToken);
 const list=JSON.parse(map.get('pbxphone.pendingEnrollment'));list[0].refreshToken='enc:v1:invalid';map.set('pbxphone.pendingEnrollment',JSON.stringify(list));
 assert.equal(readPendingEnrollment(qr,device),undefined);
});
test('desktop missing or failed seal never persists raw and failed open never resumes',()=>{
 desktop();const map=storage();delete globalThis.bzDesktop;
 assert.throws(()=>savePendingEnrollment(qr,session));assert.equal(map.size,0);
 globalThis.bzDesktop={sealSecret:v=>v,openSecret:v=>v};
 assert.throws(()=>savePendingEnrollment(qr,session));assert.equal(map.size,0);
 globalThis.bzDesktop={sealSecret:()=>'',openSecret:()=>''};
 assert.throws(()=>savePendingEnrollment(qr,session));assert.equal(map.size,0);
 desktop();savePendingEnrollment(qr,session);
 globalThis.bzDesktop.openSecret=()=>{throw Error('vault failed')};
 assert.equal(readPendingEnrollment(qr,device),undefined);
});
test('desktop rejects and clears legacy plaintext without reviving it on logout',()=>{
 desktop();const map=storage();delete globalThis.navigator;
 savePendingEnrollment(qr,session);const old=map.get('pbxphone.pendingEnrollment');
 desktop();const list=JSON.parse(old);list[0].refreshToken=session.refreshToken;map.set('pbxphone.pendingEnrollment',JSON.stringify(list));
 assert.equal(readPendingEnrollment(qr,device),undefined);
 assert.equal(map.has('pbxphone.pendingEnrollment'),false);
 clearPendingEnrollment(session);assert.equal(map.size,0);
});
test('pending claim survives restart only for exact origin, QR and device; never persists access or SIP',()=>{
 const map=new Map();globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 savePendingEnrollment(qr,session);
 assert.doesNotMatch([...map.values()].join(' '),/secret|sipPassword/);
 assert.equal(readPendingEnrollment(qr,device)?.refreshToken,session.refreshToken);
 assert.equal(readPendingEnrollment({...qr,enrollmentId:tenant},device),undefined);
 assert.equal(readPendingEnrollment({...qr,server:'https://other.test'},device),undefined);
 assert.equal(readPendingEnrollment(qr,tenant),undefined);
 map.set('pbxphone.pendingEnrollment',JSON.stringify({...JSON.parse([...map.values()][0]),refreshToken:'bad'}));
 assert.equal(readPendingEnrollment(qr,device),undefined);
 clearPendingEnrollment(session);assert.equal(map.size,0);
});
test('two accounts survive independently and scoped logout preserves the other after reload',()=>{
 const map=new Map();globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const otherQr={...qr,enrollmentId:tenant};
 const other={...session,userId:tenant,refreshToken:'B'.repeat(43)};
 savePendingEnrollment(qr,session);savePendingEnrollment(otherQr,other);
 assert.equal(readPendingEnrollment(qr,device)?.refreshToken,session.refreshToken);
 assert.equal(readPendingEnrollment(otherQr,device)?.refreshToken,other.refreshToken);
 clearPendingEnrollment(session);
 assert.equal(readPendingEnrollment(qr,device),undefined);
 assert.equal(readPendingEnrollment(otherQr,device)?.refreshToken,other.refreshToken);
 assert.doesNotMatch([...map.values()].join(' '),new RegExp(`${session.refreshToken}|${other.refreshToken}`));
 assert.doesNotMatch([...map.values()].join(' '),/secret|sipPassword/);
});
test('successful activation disarms recovery while failed retry retains rotated refresh',async()=>{
 const map=new Map();globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 const otherQr={...qr,enrollmentId:tenant};
 const other={...session,userId:tenant,refreshToken:'B'.repeat(43)};
 savePendingEnrollment(qr,session);savePendingEnrollment(otherQr,other);
 const source=fs.readFileSync(new globalThis.URL('../src/ui/settings/managed.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 let pending;
 const config={revision:1,displayName:'',sipUsername:'100',sipPassword:'sip',domain:'example.test',wssUrl:'wss://example.test',features:{},keys:[],contacts:[],refreshSeconds:300};
 const context={exports,require(id){
  if(id==='../../services/enrollment-recovery') return {savePendingEnrollment,readPendingEnrollment,clearPendingEnrollment};
  if(id==='../../services/managed') return {managedPull:async(s)=>{pending=s;return config},deviceId:()=>device};
  if(id==='../../app/state') return {settings:{debug:false}};
  if(id==='../../config/brand') return {BRAND:{callPickup:false}};
  if(id==='../../data/settings') return {applyCallPreferences:s=>s,emptySettings:()=>({parkNumber:'70',parkSlots:'71-78'})};
  return new Proxy({}, {get:()=>()=>{}});
 },Date,JSON};
 vm.runInNewContext(compiled,context);
 const next=await exports.retryPendingEnrollment(qr,device);
 assert.ok(next);
 assert.ok(pending);
 assert.equal(typeof pending.onRefresh,'function');
 pending.refreshToken='C'.repeat(43);
 pending.onRefresh(pending); // a failed SIP connection still saves a rotated token
 assert.equal(readPendingEnrollment(qr,device)?.refreshToken,pending.refreshToken);
 exports.finishPendingEnrollment(qr,device); // successful SIP activation path
 pending.refreshToken='D'.repeat(43);
 pending.onRefresh?.(pending); // later managed sync must not resurrect the QR credential
 assert.equal(readPendingEnrollment(qr,device),undefined);
 assert.equal(readPendingEnrollment(otherQr,device)?.refreshToken,other.refreshToken);
 assert.equal(map.has('pbxphone.pendingEnrollment'),true);
});
test('untrusted storage rejects extra secret fields, duplicate bindings and oversized collections',()=>{
 const map=new Map();globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
 savePendingEnrollment(qr,session);
 const entry=JSON.parse(map.get('pbxphone.pendingEnrollment'))[0];
 for (const data of [[{...entry,accessToken:'secret'}],[entry,entry],Array(17).fill(entry)]) {
   map.set('pbxphone.pendingEnrollment',JSON.stringify(data));
   assert.equal(readPendingEnrollment(qr,device),undefined);
 }
 assert.throws(()=>savePendingEnrollment(qr,{...session,refreshToken:'invalid'}));
});
