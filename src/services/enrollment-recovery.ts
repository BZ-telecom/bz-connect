import type { EnrollmentQr } from './enrollment-v2';
import type { ManagedSession } from './managed';

const KEY = 'pbxphone.pendingEnrollment';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ORIGIN = /^https:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?$/;
const MAX_ENTRIES = 16;
const MAX_BYTES = 8192;
const SEALED = 'enc:v1:';
const CANARY = 'pbxphone.pendingEnrollment.preflight';
const desktop = () => Boolean((globalThis as {bzDesktop?: unknown}).bzDesktop) || /Electron/i.test(globalThis.navigator?.userAgent ?? '');
const vault = () => (globalThis as {bzDesktop?: {sealSecret?: (v:string)=>string;openSecret?: (v:string)=>string}}).bzDesktop;
type Pending = {server:string;enrollmentId:string;deviceId:string;tenantId:string;userId:string;refreshToken:string};
const keys = 'deviceId,enrollmentId,refreshToken,server,tenantId,userId';
function valid(p: unknown): p is Pending {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  const v = p as Record<string, unknown>;
  return Object.keys(v).sort().join(',') === keys && typeof v.server === 'string' && ORIGIN.test(v.server) &&
    typeof v.enrollmentId === 'string' && UUID.test(v.enrollmentId) &&
    typeof v.deviceId === 'string' && UUID.test(v.deviceId) &&
    typeof v.tenantId === 'string' && UUID.test(v.tenantId) &&
    typeof v.userId === 'string' && UUID.test(v.userId) &&
    typeof v.refreshToken === 'string' && (TOKEN.test(v.refreshToken) || (v.refreshToken.startsWith(SEALED) && v.refreshToken.length > SEALED.length && v.refreshToken.length < 1024));
}
function entries(): Pending[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw || raw.length > MAX_BYTES) return [];
    const parsed: unknown = JSON.parse(raw);
    // Accept the former single-entry format without losing an authorized claim.
    const list = Array.isArray(parsed) ? parsed : [parsed];
    if (list.length > MAX_ENTRIES || !list.every(valid)) return [];
    // Legacy plaintext is unsafe on desktop: discard the entire collection,
    // including other accounts, rather than ever rewriting a raw credential.
    if (desktop() && list.some(p => !p.refreshToken.startsWith(SEALED))) {
      localStorage.removeItem(KEY);
      return [];
    }
    const seen = new Set<string>();
    for (const p of list) {
      const binding = `${p.server}|${p.enrollmentId}|${p.deviceId}`;
      if (seen.has(binding)) return [];
      seen.add(binding);
    }
    return list;
  } catch { return []; }
}
function persist(list: Pending[]): void {
  if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
  else localStorage.removeItem(KEY);
}
function sameBinding(p: Pending, qr: EnrollmentQr, device: string): boolean {
  return p.server === qr.server && p.enrollmentId === qr.enrollmentId && p.deviceId === device;
}
/** Check recovery before creating a one-use email request. */
export function preflightPendingEnrollment(): void {
  if (desktop()) {
    const probe = 'A'.repeat(43);
    let sealed: string | undefined;
    let opened: string | undefined;
    try {
      sealed = vault()?.sealSecret?.(probe);
      if (sealed && sealed !== probe && !sealed.includes(probe) && !sealed.startsWith(SEALED)) opened = vault()?.openSecret?.(sealed);
    } catch { /* fail closed */ }
    if (opened !== probe) throw new Error('Coffre de confirmation indisponible');
  }
  try {
    if (localStorage.getItem(CANARY) !== null) throw new Error('Canary occupied');
    localStorage.setItem(CANARY, 'ok');
    if (localStorage.getItem(CANARY) !== 'ok') throw new Error('Canary unreadable');
    localStorage.removeItem(CANARY);
  } catch { throw new Error('Stockage des confirmations indisponible'); }
}
/** Only the refresh credential and its immutable binding survive a restart. */
export function savePendingEnrollment(qr: EnrollmentQr, s: ManagedSession): void {
  const p = {server:qr.server,enrollmentId:qr.enrollmentId,deviceId:s.deviceId,tenantId:s.tenantId,userId:s.userId,refreshToken:s.refreshToken};
  if (!valid(p) || !TOKEN.test(p.refreshToken) || s.api !== qr.server + '/api/v1') throw new Error('Session de confirmation invalide');
  const list = entries().filter(v => !sameBinding(v, qr, s.deviceId));
  if (desktop()) {
    let sealed: string | undefined;
    try { sealed = vault()?.sealSecret?.(p.refreshToken); } catch { /* vault unavailable */ }
    if (!sealed || sealed === p.refreshToken || sealed.includes(p.refreshToken) || sealed.startsWith(SEALED)) throw new Error('Coffre de confirmation indisponible');
    p.refreshToken = SEALED + sealed;
  }
  list.push(p);
  // Refuse an extra account rather than silently evicting another pending claim.
  if (list.length > MAX_ENTRIES || JSON.stringify(list).length > MAX_BYTES) throw new Error('Trop de confirmations en attente');
  persist(list);
}
export function readPendingEnrollment(qr: EnrollmentQr, device: string): ManagedSession | undefined {
  if (!ORIGIN.test(qr.server) || !UUID.test(qr.enrollmentId) || !UUID.test(device)) return undefined;
  const p = entries().find(v => sameBinding(v, qr, device));
  if (!p) return undefined;
  let refreshToken = p.refreshToken;
  if (desktop()) {
    try { refreshToken = vault()?.openSecret?.(refreshToken.slice(SEALED.length)) ?? ''; }
    catch { return undefined; }
    if (!TOKEN.test(refreshToken)) return undefined;
  }
  return {api:p.server+'/api/v1',deviceId:p.deviceId,tenantId:p.tenantId,userId:p.userId,refreshToken};
}
/** Remove only a matching account, or an exact QR/device binding. */
export function clearPendingEnrollment(owner: ManagedSession | EnrollmentQr, device?: string): void {
  const list = entries();
  if (device !== undefined) {
    if (!ORIGIN.test((owner as EnrollmentQr).server) || !UUID.test((owner as EnrollmentQr).enrollmentId) || !UUID.test(device)) return;
    persist(list.filter(p => !sameBinding(p, owner as EnrollmentQr, device)));
  } else {
    const s = owner as ManagedSession;
    if (!s.api || !UUID.test(s.deviceId) || !UUID.test(s.tenantId) || !UUID.test(s.userId)) return;
    persist(list.filter(p => !(p.server+'/api/v1' === s.api && p.deviceId === s.deviceId && p.tenantId === s.tenantId && p.userId === s.userId)));
  }
}
