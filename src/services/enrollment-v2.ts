// Permanent QR is a public reference, never an activation credential.
export interface EnrollmentQr { type: 'bzconnect-managed-enrollment'; version: 2; server: string; enrollmentId: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
// Le serveur fixe l'expiration à 10 min selon SON horloge : on tolère un petit décalage avec celle du PC
const CLOCK_SKEW_MS = 60_000;
// Access credentials are signed JWTs, unlike the opaque 43-character poll/claim/refresh tokens.
const ACCESS_JWT = /^[A-Za-z0-9_-]{2,512}\.[A-Za-z0-9_-]{2,2048}\.[A-Za-z0-9_-]{16,512}$/;
/** Raisons de refus du QR permanent renvoyées par le serveur (contrat du 5 décembre 2026) */
const ENROLLMENT_MESSAGES: Record<string, string> = {
  ENROLLMENT_NOT_FOUND: "Ce QR n'est plus valide (réémis ou révoqué) : demande le QR à jour à l'administrateur",
  USER_INACTIVE: "Ce compte est suspendu ou archivé : contacte l'administrateur",
  TENANT_INACTIVE: "L'entreprise de ce compte est suspendue : contacte l'administrateur",
  LICENSE_INACTIVE: "Licence inactive ou expirée pour ce compte : contacte l'administrateur",
  DEVICE_QUOTA_REACHED: "Nombre maximal d'appareils atteint pour ce compte : demande à l'administrateur d'en retirer un ou d'augmenter le quota",
  DEVICE_ALREADY_ACTIVE: "Cet appareil est déjà actif sur ce compte : retire-le dans le portail ou utilise le compte déjà configuré",
  ENROLLMENT_EXPIRED: "La demande a expiré (10 minutes) : scanne le QR de nouveau",
  ENROLLMENT_DENIED: "La demande a été refusée dans le courriel de confirmation",
  RATE_LIMITED: "Trop de demandes : patiente quelques minutes avant de réessayer",
};
const invalid = (): never => { throw new Error('Invitation gérée invalide'); };
const exact = (o: unknown, keys: string[]): Record<string, unknown> => {
  if (!o || typeof o !== 'object' || Array.isArray(o) || Object.keys(o).length !== keys.length || keys.some(k => !Object.prototype.hasOwnProperty.call(o, k))) return invalid();
  return o as Record<string, unknown>;
};
// JSON.parse discards duplicate keys; scan only the bounded top-level object after syntax validation.
const inspectTopLevelKeys = (raw: string): { duplicate: boolean; managed: boolean } => {
  const seen = new Set<string>();
  let duplicate = false;
  let managed = false;
  let i = 1;
  const whitespace = () => { while (/\s/.test(raw[i] ?? '')) i++; };
  whitespace();
  while (raw[i] !== '}') {
    const start = i++;
    while (i < raw.length) {
      if (raw[i] === '\\') { i += 2; continue; }
      if (raw[i++] === '"') break;
    }
    const key = JSON.parse(raw.slice(start, i)) as string;
    if (seen.has(key)) duplicate = true;
    seen.add(key);
    whitespace(); i++; whitespace(); // colon
    const valueStart = i;
    let depth = 0;
    let quoted = false;
    for (; i < raw.length; i++) {
      const char = raw[i];
      if (quoted) {
        if (char === '\\') i++;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '{' || char === '[') depth++;
      else if (char === '}' || char === ']') {
        if (depth === 0) break;
        depth--;
      } else if (char === ',' && depth === 0) break;
    }
    if (key === 'type' && JSON.parse(raw.slice(valueStart, i)) === 'bzconnect-managed-enrollment') managed = true;
    if (raw[i] === '}') break;
    i++; whitespace();
  }
  return { duplicate, managed };
};
export function parseEnrollmentQr(raw: string): EnrollmentQr | undefined {
  if (raw.length > 2048) return undefined;
  const text = raw.trim();
  let value: unknown;
  try { value = JSON.parse(text); } catch { return undefined; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const keys = inspectTopLevelKeys(text);
  if (keys.duplicate && keys.managed) return invalid();
  if ((value as Record<string, unknown>).type !== 'bzconnect-managed-enrollment') return undefined;
  const o = exact(value, ['type','version','server','enrollmentId']);
  if (o.version !== 2 || typeof o.server !== 'string' || typeof o.enrollmentId !== 'string' || !UUID.test(o.enrollmentId)) return invalid();
  let url: URL;
  try { url = new URL(o.server); } catch { return invalid(); }
  if (url.protocol !== 'https:' || url.origin !== o.server || url.username || url.password || url.search || url.hash) return invalid();
  return o as unknown as EnrollmentQr;
}
export type EnrollmentSession = {status:'authenticated';accessToken:string;refreshToken:string;expiresIn:number;tenantId:string;userId:string;deviceId:string};
export class EnrollmentRequest {
  status: 'preview'|'pending'|'claiming'|'activating'|'claimed'|'expired'|'cancelled' = 'preview';
  private controller = new AbortController();
  private id = '';
  private pollToken = '';
  private expires = 0;
  private busy = false;
  get requestId() { return this.status === 'pending' ? this.id : ''; }
  readonly invitation: EnrollmentQr;
  readonly deviceId: string;
  readonly activate: (session: EnrollmentSession) => Promise<void> | void;
  readonly onClaimStart?: () => void;
  readonly fetcher: typeof fetch;
  readonly timeoutMs: number;
  /** Champs optionnels d'identité envoyés avec la demande (plateforme, nom, version, capacités) */
  metadata: Record<string, unknown> = {};
  constructor(invitation: EnrollmentQr, deviceId: string, activate: (session: EnrollmentSession) => Promise<void> | void, fetcher: typeof fetch = fetch, onClaimStart?: () => void, timeoutMs = 15000) {
    if (!UUID.test(deviceId)) throw new Error('Invitation gérée invalide (identifiant d\'appareil non UUID)');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) invalid();
    this.invitation=invitation; this.deviceId=deviceId; this.activate=activate; this.fetcher=fetcher; this.onClaimStart=onClaimStart; this.timeoutMs=timeoutMs;
  }
  cancel(): boolean {
    if (this.status === 'claiming' || this.status === 'activating' || this.status === 'claimed') return false;
    this.controller.abort(); this.pollToken = ''; this.id = ''; this.status = 'cancelled'; return true;
  }
  private async post(path: string, body: Record<string,unknown>, expected: number): Promise<Record<string,unknown>> {
    const url = this.invitation.server + '/api/v1/enrollment/requests' + path;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        this.controller.abort();
        reject(new Error('Délai de confirmation dépassé'));
      }, this.timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async () => {
        const r = await this.fetcher(url, {method:'POST',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body),credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:this.controller.signal});
        if (r.status !== expected || r.redirected || (r.url && r.url !== url) || r.headers.get('content-type')?.split(';')[0] !== 'application/json') {
          // Diagnostic : code HTTP et code d'erreur du serveur (jamais le corps complet)
          let code = '';
          try { const j = JSON.parse((await r.text()).slice(0, 2048)) as { code?: unknown }; if (typeof j.code === 'string' && /^[A-Z_]{2,40}$/.test(j.code)) code = ' ' + j.code; } catch { /* corps illisible */ }
          // Étape en cause : demande initiale, attente de confirmation ou récupération de la session
          const step = path === '' ? 'demande' : path.endsWith('/poll') ? 'attente' : 'récupération';
          const reason = ENROLLMENT_MESSAGES[code.trim()];
          throw new Error(reason ? `${reason} (${r.status}${code}, étape ${step})` : `Réponse de confirmation refusée (HTTP ${r.status}${code}, étape ${step})`);
        }
        const text = await r.text();
        if (text.length > 16384) throw new Error('Réponse trop grande');
        return JSON.parse(text) as Record<string,unknown>;
      })()]);
    } finally { clearTimeout(timer!); }
  }
  async start() {
    if (this.status !== 'preview') throw new Error('Demande déjà lancée');
    this.status = 'pending';
    try {
      const reply = await this.post('',{...this.metadata,enrollmentId:this.invitation.enrollmentId,deviceId:this.deviceId},202);
      // Diagnostic sans secret : noms des champs reçus et contrôles qui échouent (jamais le jeton lui-même)
      const why = (r: Record<string, unknown>): string => {
        const out = [`champs: ${Object.keys(r).join(',')}`];
        if (typeof r.requestId !== 'string' || !UUID.test(r.requestId)) out.push('requestId');
        if (typeof r.pollToken !== 'string' || !TOKEN.test(r.pollToken)) out.push(`pollToken(${typeof r.pollToken === 'string' ? r.pollToken.length : typeof r.pollToken})`);
        if (r.status !== 'pending') out.push(`status=${String(r.status).slice(0, 20)}`);
        if (typeof r.expiresAt === 'string') out.push(`expiresAt=${r.expiresAt.slice(0, 40)}`); else out.push('expiresAt absent');
        return out.join(' ; ');
      };
      let p: Record<string, unknown>;
      try { p = exact(reply,['requestId','pollToken','status','expiresAt']); }
      catch { throw new Error(`Invitation gérée invalide (${why(reply)})`); }
      const expiry = typeof p.expiresAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(p.expiresAt) ? Date.parse(p.expiresAt) : NaN;
      if (typeof p.requestId !== 'string' || !UUID.test(p.requestId) || typeof p.pollToken !== 'string' || !TOKEN.test(p.pollToken) || p.status !== 'pending' || !Number.isFinite(expiry) || expiry <= Date.now() || expiry > Date.now()+600000+CLOCK_SKEW_MS)
        throw new Error(`Invitation gérée invalide (${why(p)} ; heure locale ${new Date().toISOString()})`);
      if (this.controller.signal.aborted) return;
      this.id = p.requestId as string; this.pollToken = p.pollToken as string; this.expires = expiry;
    } catch (e) { if (!this.controller.signal.aborted) this.status = 'expired'; throw e; }
  }
  async poll() {
    if (this.status !== 'pending' || !this.id || this.busy) throw new Error('Demande indisponible');
    if (Date.now() >= this.expires) { this.cancel(); this.status='expired'; throw new Error('Demande expirée'); }
    this.busy = true;
    try {
      const p = await this.post('/'+this.id+'/poll',{pollToken:this.pollToken},200);
      if (this.controller.signal.aborted || Date.now() >= this.expires) { this.cancel(); this.status='expired'; return; }
      const shape = () => `réponse d'attente : champs ${Object.keys(p).join(',')} ; status=${String(p.status).slice(0, 20)}`;
      if (p.status === 'pending') { try { exact(p,['status']); } catch { throw new Error(`Invitation gérée invalide (${shape()})`); } return; }
      try { exact(p,['status','claimToken']); } catch { throw new Error(`Invitation gérée invalide (${shape()})`); }
      if (p.status !== 'approved' || typeof p.claimToken !== 'string' || !TOKEN.test(p.claimToken)) throw new Error(`Invitation gérée invalide (${shape()})`);
      // After this point the server may consume the claim: the UI must stop offering cancellation.
      this.status = 'claiming'; this.onClaimStart?.();
      const claimed = await this.post('/'+this.id+'/claim',{pollToken:this.pollToken,claimToken:p.claimToken as string},201);
      // Diagnostic sans secret : noms des champs reçus et contrôles qui échouent (jamais les jetons)
      let t: Record<string, unknown>;
      try { t = exact(claimed,['status','tokenType','sessionId','accessToken','expiresIn','refreshToken','tenantId','userId','deviceId']); }
      catch { throw new Error(`Session reçue invalide (champs : ${Object.keys(claimed).join(',')}, étape récupération)`); }
      if (this.controller.signal.aborted) return;
      const failed = [
        t.status !== 'authenticated' && 'status', t.tokenType !== 'Bearer' && 'tokenType',
        (typeof t.sessionId !== 'string' || !UUID.test(t.sessionId)) && 'sessionId', t.deviceId !== this.deviceId && 'deviceId',
        (typeof t.accessToken !== 'string' || !ACCESS_JWT.test(t.accessToken)) && 'accessToken',
        (typeof t.refreshToken !== 'string' || !TOKEN.test(t.refreshToken)) && 'refreshToken',
        (!Number.isInteger(t.expiresIn) || (t.expiresIn as number) <= 0) && 'expiresIn',
        (typeof t.tenantId !== 'string' || !UUID.test(t.tenantId)) && 'tenantId', (typeof t.userId !== 'string' || !UUID.test(t.userId)) && 'userId',
      ].filter(Boolean);
      if (failed.length) throw new Error(`Session reçue invalide (contrôles : ${failed.join(', ')}, étape récupération)`);
      this.status = 'activating';
      await this.activate(t as unknown as EnrollmentSession);
      this.status='claimed'; this.pollToken=''; this.id='';
    } catch(e) {
      if (this.status === 'claiming' || this.status === 'activating') {
        // Claim may already have been consumed; never represent this as cancellation.
        this.pollToken=''; this.id='';
      } else if (!this.controller.signal.aborted) {
        this.status='cancelled'; this.pollToken=''; this.id='';
      }
      throw e;
    } finally { this.busy=false; }
  }
}
