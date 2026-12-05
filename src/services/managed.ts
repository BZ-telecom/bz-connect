// Compte géré : client du serveur de provisioning BZ Connect (dépôt prov_bzconnect de Martin).
//
// Contrat : docs/openapi-v1.json et docs/xml-contract.md de prov_bzconnect (brouillon 1.0).
//   1. POST /auth/activate  → jetons, avec le code du QR d'activation (serveur en ligne : bzconnect01.bztelecom.ca)
//      ou POST /auth/login  → jetons (ou défi MFA → POST /auth/mfa), connexion par identifiants (pas encore côté serveur)
//   2. POST /devices/{id}/force-sync → révision courante et descripteurs des 7 XML (empreinte SHA-256, ETag)
//   3. GET  /provisioning/{config,permissions,contacts,blf,branding,codecs,features}.xml?revision=N
//   4. POST /provisioning/sip-credentials → identifiant et mot de passe SIP (jamais dans le XML)
//   5. POST /auth/refresh   → rotation du jeton de rafraîchissement (à usage unique, sérialisée)
//   6. POST /devices/{id}/applied → accusé « révision appliquée » (déclaration de l'appareil)
//   Signal rapide : GET /devices/{id}/events (SSE), voir managed-events.ts
//
// Ce fichier ne touche pas à l'interface : il parle au serveur et vérifie ce qu'il reçoit.
// L'application des réglages est dans src/ui/settings/managed.ts.

import { BRAND } from "../config/brand";
import type { EnrollmentSession } from "./enrollment-v2";
import { capacitor, desktop } from "../platform/runtime";
import { sipBridge } from "../platform/sip-bridge";
import { FEATURES, type FeatureFlags } from "../modules/features";

const NS = "urn:bztelecom:provisioning:1";
const DEVICE_KEY = "pbxphone.deviceId";
const API_OVERRIDE_KEY = "pbxphone.managedApi"; // essais : localStorage.setItem("pbxphone.managedApi", "https://…/api/v1")

/** Adresse de l'API (…/api/v1), sans barre finale. Vide = service pas encore configuré. */
export function managedApiBase(): string {
  let v = "";
  try {
    v = localStorage.getItem(API_OVERRIDE_KEY) ?? "";
  } catch {
    /* stockage indisponible */
  }
  return (v || BRAND.managedApiUrl || "").trim().replace(/\/+$/, "");
}

/** Identifiant aléatoire et permanent de cette installation (UUID v4 minuscule). */
export function deviceId(): string {
  let id = "";
  try {
    id = localStorage.getItem(DEVICE_KEY) ?? "";
  } catch {
    /* stockage indisponible */
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
    id = crypto.randomUUID().toLowerCase();
    try {
      localStorage.setItem(DEVICE_KEY, id);
    } catch {
      /* identifiant pour cette session seulement */
    }
  }
  return id;
}

// ── Identité de l'appareil envoyée au serveur (contrat du 5 décembre 2026) ──
// Un seul identifiant fixe par installation, même en changeant de compte : le serveur accepte
// le même UUID sur plusieurs comptes (le quota compte les associations actives de chaque compte).

declare const __APP_VERSION__: string;
export type DevicePlatform = "windows" | "macos" | "linux" | "ios" | "android" | "web";

/** Plateforme de cette installation : Electron (Windows, macOS, Linux), Capacitor (iOS, Android) ou PWA. */
export function devicePlatform(): DevicePlatform {
  const d = desktop?.platform;
  if (d === "win32") return "windows";
  if (d === "darwin") return "macos";
  if (d === "linux") return "linux";
  const c = capacitor?.getPlatform?.();
  if (c === "ios") return "ios";
  if (c === "android") return "android";
  return "web";
}

const PLATFORM_LABEL: Record<DevicePlatform, string> = {
  windows: "Windows", macos: "Mac", linux: "Linux", ios: "iOS", android: "Android", web: "Navigateur",
};

/**
 * Fonctions que CETTE version de l'app sait afficher (11 des 13 droits du serveur : ni mms ni
 * queueReports, absents de l'app). Le serveur intersecte cette liste avec les droits du compte.
 * Envoyée à l'activation et au QR permanent ; omise au rafraîchissement (= déclaration conservée).
 */
export const APP_CAPABILITIES = [
  "incomingCalls", "outgoingCalls", "sms", "parking", "transfer", "conference",
  "blf", "contacts", "cdr", "recording", "voicemail",
] as const;

/** Champs optionnels d'identité : plateforme, nom, version et (à l'activation) capacités. */
export function deviceMeta(withCapabilities: boolean): Record<string, unknown> {
  const platform = devicePlatform();
  const meta: Record<string, unknown> = { platform, deviceName: `BZ Connect ${PLATFORM_LABEL[platform]}` };
  const version = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "";
  if (/^\d+\.\d+\.\d+$/.test(version) && version.length <= 32) meta.appVersion = version;
  if (withCapabilities) meta.capabilities = [...APP_CAPABILITIES];
  return meta;
}

export class ManagedError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly code = "",
  ) {
    super(message);
  }
  /** La session n'est plus valable (révoquée, expirée, compte suspendu) : il faut se reconnecter. */
  get sessionLost() {
    return this.status === 401 || this.status === 403;
  }
}

const MESSAGES: Record<number, string> = {
  400: "Requête refusée par le serveur de comptes",
  401: "Identifiants invalides ou session expirée",
  403: "Accès refusé : appareil non autorisé, licence ou compte suspendu",
  404: "Service Compte géré introuvable à cette adresse",
  409: "Configuration en cours de mise à jour : réessaie dans un instant",
  429: "Trop d'essais : patiente une minute avant de réessayer",
  503: "Service Compte géré indisponible pour le moment",
};

async function call(
  base: string,
  path: string,
  opts: { method?: "GET" | "POST"; body?: unknown; token?: string; accept?: string } = {},
): Promise<Response> {
  const headers: Record<string, string> = { Accept: opts.accept ?? "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), 15000);
  let res: Response;
  try {
    // App de bureau : la requête passe par Electron, le serveur n'autorisant pas les appels CORS
    if (desktop?.managedFetch) {
      const r = await desktop.managedFetch(base + path, {
        method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const expectedType = (opts.accept ?? "application/json").toLowerCase();
      const actualType = typeof r.contentType === "string" ? r.contentType.split(";", 1)[0].trim().toLowerCase() : "";
      // 204 (accusé /applied) : corps vide, sans type
      if (r.url !== base + path || (r.status !== 204 && actualType !== expectedType))
        throw new ManagedError("Réponse du serveur de comptes refusée");
      const etag = typeof (r as { etag?: unknown }).etag === "string" ? (r as { etag: string }).etag : "";
      res = new Response(r.status === 204 || r.status === 304 ? null : r.body, {
        status: r.status,
        headers: { "Content-Type": r.contentType || "application/octet-stream", ...(etag ? { ETag: etag } : {}) },
      });
    } else
    res = await fetch(base + path, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: ctrl.signal,
    });
    if (res.redirected || (res.url && res.url !== base + path)) throw new ManagedError("Redirection du serveur de comptes refusée");
  } catch (e) {
    throw new ManagedError(
      (e as Error).name === "AbortError"
        ? "Le serveur de comptes ne répond pas"
        : "Impossible de joindre le serveur de comptes (réseau ou CORS)",
    );
  } finally {
    window.clearTimeout(t);
  }
  if (!res.ok) {
    let code = "";
    try {
      code = String(((await res.json()) as { code?: unknown }).code ?? "");
    } catch {
      /* corps illisible */
    }
    // Diagnostic : requête concernée (sans paramètres), code HTTP et code du serveur
    const where = path.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "…");
    const detail = ` (${res.status}${/^[A-Z_]{2,40}$/.test(code) ? " " + code : ""} sur ${where})`;
    throw new ManagedError((MESSAGES[res.status] ?? "Erreur du serveur de comptes") + detail, res.status, code);
  }
  return res;
}

const json = async <T>(r: Response) => (await r.json()) as T;

// ---------------------------------------------------------------- Session

export interface ManagedSession {
  api: string;
  onRefresh?: (session: ManagedSession) => void;
  deviceId: string;
  tenantId: string;
  userId: string;
  refreshToken: string;
  accessToken?: string;
  accessExpiresAt?: number;
}

interface TokenPair {
  status: "authenticated";
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  tenantId: string;
  userId: string;
  deviceId: string;
}
interface MfaChallenge {
  status: "mfa_required";
  challengeToken: string;
}

function sessionFrom(api: string, t: TokenPair, expectedDevice = deviceId()): ManagedSession {
  if (t.status !== "authenticated" || !t.accessToken || !t.refreshToken || t.deviceId !== expectedDevice)
    throw new ManagedError("Réponse de connexion invalide");
  return {
    api,
    deviceId: t.deviceId,
    tenantId: t.tenantId,
    userId: t.userId,
    refreshToken: t.refreshToken,
    accessToken: t.accessToken,
    // marge de 15 s pour ne pas envoyer un jeton qui expire en route
    accessExpiresAt: Date.now() + Math.max(0, t.expiresIn - 15) * 1000,
  };
}

export function managedEnrollmentSession(origin: string, pair: EnrollmentSession, expectedDevice: string): ManagedSession {
  return sessionFrom(origin + "/api/v1", pair, expectedDevice);
}

/**
 * Connexion par courriel OU nom d'utilisateur, mot de passe et identifiant d'entreprise.
 * `askMfa` est appelé si le serveur exige un second facteur (comptes administrateurs).
 */
export async function managedLogin(
  identifier: string,
  password: string,
  company: string,
  askMfa: () => Promise<string | undefined>,
): Promise<ManagedSession> {
  const api = managedApiBase();
  if (!api) throw new ManagedError("Le service Compte géré n'est pas encore configuré dans cette version de l'app");
  const id = identifier.trim();
  const body = {
    // Le contrat de Martin prévoit le courriel ; le nom d'utilisateur est à ajouter côté serveur
    ...(id.includes("@") ? { email: id.toLowerCase() } : { username: id }),
    password,
    companySlug: company.trim().toLowerCase(),
    deviceId: deviceId(),
  };
  const res = await json<TokenPair | MfaChallenge>(await call(api, "/auth/login", { body }));
  if (res.status === "mfa_required") {
    const code = await askMfa();
    if (!code) throw new ManagedError("Connexion annulée");
    const t = await json<TokenPair>(
      await call(api, "/auth/mfa", { body: { code: code.trim(), deviceId: deviceId() }, token: res.challengeToken }),
    );
    return sessionFrom(api, t);
  }
  return sessionFrom(api, res);
}

// ---------------------------------------------------------------- Activation par QR

/** Contenu d'un QR « bzconnect-managed-activation » (généré par le portail de Martin) */
export interface ActivationQr {
  api: string; // https://serveur/api/v1
  host: string;
  email: string;
  code: string; // secret à usage unique
}

/** Reconnaît un QR d'activation ; undefined si ce n'en est pas un, erreur s'il est invalide. */
export function parseActivationQr(raw: string): ActivationQr | undefined {
  let o: unknown;
  try {
    o = JSON.parse(raw.trim());
  } catch {
    return undefined;
  }
  if (!o || typeof o !== "object" || (o as { type?: unknown }).type !== "bzconnect-managed-activation") return undefined;
  const q = o as Record<string, unknown>;
  if (q.version !== 1) throw new ManagedError("Code d'activation d'une version plus récente : mets l'app à jour");
  const code = typeof q.code === "string" ? q.code : "";
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new ManagedError("Code d'activation invalide");
  let url: URL;
  try {
    url = new URL(String(q.server ?? ""));
  } catch {
    throw new ManagedError("Adresse du serveur invalide dans le code d'activation");
  }
  if (url.protocol !== "https:" || url.username || url.password)
    throw new ManagedError("Adresse du serveur refusée : HTTPS obligatoire");
  const path = url.pathname.replace(/\/+$/, "");
  return {
    api: url.origin + (path.endsWith("/api/v1") ? path : `${path}/api/v1`),
    host: url.host,
    email: typeof q.email === "string" ? q.email.slice(0, 254) : "",
    code,
  };
}

/** Raisons de refus d'activation renvoyées par le serveur (contrat du 4 décembre) */
const ACTIVATION_MESSAGES: Record<string, string> = {
  ACTIVATION_INVALID: "Code d'activation invalide ou expiré : demande un nouveau code",
  ACTIVATION_CONSUMED: "Ce code d'activation a déjà été utilisé : demande un nouveau code",
  DEVICE_ALREADY_ACTIVE:
    "Cet appareil est encore actif sur ce compte : déconnecte-le depuis l'app ou demande à l'administrateur de le révoquer",
  DEVICE_QUOTA_REACHED:
    "Nombre maximal d'appareils atteint pour ce compte : demande à l'administrateur d'en révoquer un ou d'augmenter le quota",
  LICENSE_INACTIVE: "Licence inactive ou expirée pour ce compte : contacte l'administrateur",
  USER_INACTIVE: "Ce compte est suspendu ou archivé : contacte l'administrateur",
  TENANT_INACTIVE: "L'entreprise de ce compte est suspendue : contacte l'administrateur",
  ROLE_NOT_ALLOWED: "Ce compte n'est pas un compte téléphone (rôle non permis) : contacte l'administrateur",
};

/** Active cet appareil avec le code du QR (usage unique) et ouvre la session. */
export async function managedActivate(qr: ActivationQr): Promise<ManagedSession> {
  const id = deviceId(); // identifiant fixe de cette installation, quel que soit le compte
  try {
    const body = { code: qr.code, deviceId: id, ...deviceMeta(true) };
    return sessionFrom(qr.api, await json<TokenPair>(await call(qr.api, "/auth/activate", { body })), id);
  } catch (e) {
    if (!(e instanceof ManagedError)) throw e;
    const reason = ACTIVATION_MESSAGES[e.code] ?? (e.status === 401 ? ACTIVATION_MESSAGES.ACTIVATION_INVALID : undefined);
    if (reason) throw new ManagedError(`${reason} (${e.status}${e.code ? " " + e.code : ""})`, e.status, e.code);
    if (e.status === 403)
      throw new ManagedError(`Activation refusée par le serveur de comptes (403${e.code ? " " + e.code : ""})`, e.status, e.code);
    throw e;
  }
}

/**
 * Rotation en cours par session : le jeton de rafraîchissement est à usage unique, deux rotations
 * simultanées avec le même jeton peuvent révoquer toute la famille de sessions. On n'en lance qu'une.
 */
const refreshing = new WeakMap<ManagedSession, Promise<string>>();

/** Jeton d'accès valide (rotation du jeton de rafraîchissement si nécessaire, une seule à la fois). */
async function access(s: ManagedSession): Promise<string> {
  if (s.accessToken && (s.accessExpiresAt ?? 0) > Date.now()) return s.accessToken;
  const inFlight = refreshing.get(s);
  if (inFlight) return inFlight;
  const task = rotate(s).finally(() => refreshing.delete(s));
  refreshing.set(s, task);
  return task;
}

/** Jeton d'accès pour le flux d'événements (même session, même rotation sérialisée). */
export const managedAccessToken = (s: ManagedSession) => access(s);

async function rotate(s: ManagedSession): Promise<string> {
  const t = await json<TokenPair>(
    // Pas de capacités ici : une liste différente serait refusée (409) pour un appareil déjà publié
    await call(s.api, "/auth/refresh", { body: { refreshToken: s.refreshToken, deviceId: s.deviceId, ...deviceMeta(false) } }),
  );
  const next = sessionFrom(s.api, t, s.deviceId);
  if (next.tenantId !== s.tenantId || next.userId !== s.userId) throw new ManagedError("Session incohérente", 401);
  Object.assign(s, next); // le nouveau refreshToken doit être enregistré par l'appelant
  s.onRefresh?.(s);
  return s.accessToken!;
}

/**
 * Déconnexion d'un compte géré : révoque cet appareil sur le serveur pour libérer sa place
 * dans le quota d'appareils du compte, puis ferme la session.
 * L'identifiant d'installation reste le même : après un retrait, une nouvelle autorisation
 * (QR permanent + courriel) recrée l'association de ce compte avec le même UUID.
 */
export async function managedLogout(s: ManagedSession) {
  let token: string;
  try {
    token = await access(s);
  } catch {
    return; /* hors ligne ou session déjà révoquée : rien d'autre à faire */
  }
  try {
    await call(s.api, `/devices/${s.deviceId}/revoke`, { body: { reason: "Déconnexion depuis BZ Connect" }, token });
    return; // la révocation ferme aussi les sessions de cet appareil
  } catch {
    /* révocation impossible (réseau, ancien serveur) : simple fermeture de session */
  }
  try {
    await call(s.api, "/auth/logout", { body: { deviceId: s.deviceId }, token });
  } catch {
    /* hors ligne ou déjà révoquée : rien d'autre à faire */
  }
}

// ---------------------------------------------------------------- Synchronisation

export type ManagedKeyType = "blf" | "speedDial" | "pickup" | "parking" | "queueLogin" | "queueLogout" | "voicemail";

export interface ManagedConfig {
  revision: number;
  displayName: string;
  extension: string;
  sipUsername: string;
  sipPassword: string;
  domain: string;
  transport: "wss" | "udp";
  sipServer: string;
  wssUrl: string;
  features: FeatureFlags;
  keys: { position: number; type: ManagedKeyType; label: string; target: string }[];
  contacts: { name: string; number: string }[];
  refreshSeconds: number;
  /** Publication complète vérifiée (7 XML, empreintes) : l'accusé /applied est permis après application */
  acknowledgeable: boolean;
  company: string;
  /** Parking provisionné (vide = valeurs par défaut de l'app : 70 et 71-72) */
  parkNumber: string;
  parkSlots: string;
  /** Réglages des modules publiés dans <modules> (seulement les modules effectifs qui en ont) */
  modules: ModuleSettings;
  /** Numéro de la messagerie (voicemail.number) ; vide = valeur par défaut de l'app (*97) */
  voicemailNumber: string;
  /** Transfert permis : "" = les deux, "blind", "attended" ou "none" (le droit transfer reste à part) */
  transferModes: string;
}

/**
 * Choix de transfert : blindEnabled / attendedEnabled d'abord ; l'ancien alias « modes » ne sert
 * que s'ils sont absents (il ne doit jamais réactiver un choix explicitement à false).
 */
function transferModes(t: ModuleSettings["transfer"]): string {
  const blind = t?.blindEnabled ?? (t?.modes ? t.modes.includes("blind") : true);
  const attended = t?.attendedEnabled ?? (t?.modes ? t.modes.includes("attended") : true);
  return blind && attended ? "" : blind ? "blind" : attended ? "attended" : "none";
}

/** Réglages connus du bloc <modules> de features.xml (contrat du 5 décembre 2026) */
export interface ModuleSettings {
  parking?: { slots?: string[] };
  voicemail?: { number?: string };
  transfer?: { blindEnabled?: boolean; attendedEnabled?: boolean; modes?: ("blind" | "attended")[] };
  conference?: { maxParticipants?: number };
  cdr?: { retentionDays?: number };
  recording?: { mode?: "onDemand" | "always" };
  sms?: { dids?: string[]; defaultDid?: string };
  mms?: { maxBytes?: number };
}

const E164 = /^\+[1-9]\d{7,14}$/;
const intIn = (min: number, max: number) => (v: string[]) =>
  v.length === 1 && /^[1-9]\d{0,8}$/.test(v[0]) && Number(v[0]) >= min && Number(v[0]) <= max ? Number(v[0]) : undefined;
const bool = (v: string[]) => (v.length === 1 && (v[0] === "true" || v[0] === "false") ? v[0] === "true" : undefined);
const oneOf = <T extends string>(allowed: readonly T[]) => (v: string[]) =>
  v.length === 1 && (allowed as readonly string[]).includes(v[0]) ? (v[0] as T) : undefined;

/** Validation de chaque réglage connu : undefined = valeur invalide (toute la révision est refusée). */
const MODULE_RULES: Record<string, Record<string, (values: string[]) => unknown>> = {
  parking: {
    slots: (v) =>
      v.length <= 20 && new Set(v).size === v.length && v.every((x) => /^[1-9]\d{0,5}$/.test(x) && x !== "70") ? v : undefined,
  },
  voicemail: { number: (v) => (v.length === 1 && /^[0-9*#+]{1,16}$/.test(v[0]) ? v[0] : undefined) },
  transfer: {
    // Deux choix séparés (contrat corrigé du 5 décembre) ; « modes » n'est qu'un alias de transition
    blindEnabled: bool,
    attendedEnabled: bool,
    modes: (v) => (new Set(v).size === v.length && v.every((x) => x === "blind" || x === "attended") ? v : undefined),
  },
  conference: { maxParticipants: intIn(3, 10) },
  cdr: { retentionDays: intIn(1, 365) },
  recording: { mode: oneOf(["onDemand", "always"] as const) },
  sms: {
    dids: (v) => (v.length <= 20 && new Set(v).size === v.length && v.every((x) => E164.test(x)) ? v : undefined),
    defaultDid: (v) => (v.length === 1 && E164.test(v[0]) ? v[0] : undefined),
  },
  mms: { maxBytes: intIn(1, 15728640) },
};

/**
 * Lit <modules> : <module name="…"><setting name="…"><value>…</value></setting></module>.
 * Un module n'y figure que s'il est effectif ET qu'il a des réglages : on lit d'abord le booléen.
 * Modules et réglages inconnus : ignorés (versions futures). Réglage connu invalide : révision refusée.
 */
function parseModules(featuresEl: Element, features: FeatureFlags): ModuleSettings {
  const out: Record<string, Record<string, unknown>> = {};
  const block = child(featuresEl, "modules");
  if (!block) return out as ModuleSettings;
  for (const mod of block.children) {
    if (mod.namespaceURI !== NS || mod.localName !== "module") continue;
    const name = mod.getAttribute("name") ?? "";
    const rules = MODULE_RULES[name];
    if (!rules) continue; // module inconnu de cette version
    if ((features as Record<string, boolean>)[name] !== true) continue; // droit non effectif : réglages sans objet
    const settings: Record<string, unknown> = {};
    for (const setting of mod.children) {
      if (setting.namespaceURI !== NS || setting.localName !== "setting") continue;
      const key = setting.getAttribute("name") ?? "";
      const rule = rules[key];
      if (!rule) continue; // réglage inconnu de cette version
      const values = [...setting.children]
        .filter((v) => v.namespaceURI === NS && v.localName === "value")
        .map((v) => v.textContent?.trim() ?? "");
      const value = rule(values);
      if (value === undefined) throw new ManagedError(`Réglage ${name}.${key} invalide dans la configuration`);
      settings[key] = value;
    }
    out[name] = settings;
  }
  const sms = out.sms as ModuleSettings["sms"] | undefined;
  if (sms?.defaultDid && !(sms.dids ?? []).includes(sms.defaultDid))
    throw new ManagedError("Réglage sms.defaultDid absent de sms.dids");
  return out as ModuleSettings;
}

function parseXml(text: string, root: string, s: ManagedSession, revision: number): Element {
  if (text.length > 256 * 1024) throw new ManagedError("Configuration trop volumineuse");
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new ManagedError("Configuration refusée (DTD)");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const el = doc.documentElement;
  if (doc.getElementsByTagName("parsererror").length || el.namespaceURI !== NS || el.localName !== root)
    throw new ManagedError(`Fichier ${root}.xml invalide`);
  // Le XML doit appartenir à CE compte, CET appareil et CETTE révision
  if (
    el.getAttribute("schemaVersion") !== "1.0" ||
    el.getAttribute("tenantId") !== s.tenantId ||
    el.getAttribute("userId") !== s.userId ||
    el.getAttribute("deviceId") !== s.deviceId ||
    Number(el.getAttribute("revision")) !== revision
  )
    throw new ManagedError(`Fichier ${root}.xml destiné à un autre compte ou à une autre version`);
  return el;
}

const child = (el: Element | undefined | null, name: string) =>
  el ? [...el.children].find((c) => c.namespaceURI === NS && c.localName === name) : undefined;
const text = (el: Element | undefined | null, name: string) => child(el, name)?.textContent?.trim() ?? "";

/** Only a published, explicit SIP endpoint may select a transport. */
export function managedSipSettings(transport: string, domain: string, websocket: string) {
  if (transport === "UDP") {
    if (!sipBridge) throw new ManagedError("SIP classique UDP indisponible sur cet appareil");
    if (websocket) throw new ManagedError("WebSocket invalide pour SIP classique UDP");
    // Keep the published authority byte-for-byte; do not infer a port or WSS endpoint.
    const parts = domain.split(":");
    const hostname = parts[0];
    if (domain.length < 1 || domain.length > 253 || parts.length > 2 ||
      hostname.split(".").some((label) => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) ||
      (parts.length === 2 && (!/^[1-9][0-9]{0,4}$/.test(parts[1]) || Number(parts[1]) > 65535)))
      throw new ManagedError("Domaine SIP classique invalide");
    return { transport: "udp" as const, domain, sipServer: domain, wssUrl: "" };
  }
  if (transport !== "WSS") throw new ManagedError("Transport SIP non pris en charge");
  if (!/^wss:\/\/[^\s/]+/i.test(websocket)) throw new ManagedError("Adresse WebSocket invalide");
  return { transport: "wss" as const, domain, sipServer: "", wssUrl: websocket };
}

/** Droits : chaque booléen doit être explicite ; un droit absent ou invalide est refusé. */
function parseFeatures(el: Element): FeatureFlags {
  const out = {} as FeatureFlags;
  for (const f of FEATURES) out[f] = text(el, f) === "true";
  return out;
}

/** Les 7 documents d'une publication (la racine de config.xml est <provisioning>). */
const DOCUMENTS = ["config", "permissions", "contacts", "blf", "branding", "codecs", "features"] as const;
type DocName = (typeof DOCUMENTS)[number];
interface DocDescriptor {
  path: string;
  revision: number;
  sha256: string;
  etag: string;
}

/**
 * Descripteurs du snapshot : exactement les 7 documents, même révision, empreintes valides.
 * Format du serveur (OpenAPI) : objet indexé par nom, { config: { path, revision, sha256, etag }, … }
 * avec path = "/provisioning/<nom>.xml". Un tableau des mêmes descripteurs est aussi accepté.
 */
function checkDescriptors(raw: unknown, rev: number): Map<DocName, DocDescriptor> {
  if (!raw || typeof raw !== "object") throw new ManagedError("Publication invalide (descripteurs absents)");
  const entries: [string | undefined, DocDescriptor][] = Array.isArray(raw)
    ? (raw as DocDescriptor[]).map((d) => [undefined, d])
    : Object.entries(raw as Record<string, DocDescriptor>);
  if (entries.length !== DOCUMENTS.length) throw new ManagedError(`Publication incomplète (${entries.length} documents sur 7)`);
  const out = new Map<DocName, DocDescriptor>();
  for (const [key, d] of entries) {
    const m = /(?:^|\/)(config|permissions|contacts|blf|branding|codecs|features)\.xml(?:\?revision=(\d+))?$/.exec(
      typeof d?.path === "string" ? d.path : "",
    );
    const name = m?.[1] as DocName | undefined;
    if (!m || !name || (key !== undefined && key !== name) || out.has(name) || d.revision !== rev ||
      (m[2] && Number(m[2]) !== rev) || typeof d.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(d.sha256) ||
      typeof d.etag !== "string")
      throw new ManagedError(`Publication invalide (descripteur ${key ?? name ?? "inconnu"})`);
    out.set(name, { ...d, sha256: d.sha256.toLowerCase() });
  }
  return out;
}

const bareEtag = (v: string) => v.trim().replace(/^W\//, "").replace(/^"|"$/g, "").toLowerCase();

/** SHA-256 (hexadécimal) des octets exacts du document. */
async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new ManagedError("Vérification des empreintes impossible sur cet appareil");
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Récupère et vérifie la configuration courante. `knownRevision` = dernière révision appliquée. */
export async function managedPull(s: ManagedSession, knownRevision: number): Promise<ManagedConfig> {
  const token = await access(s);
  const snap = await json<{ revision: number; deviceId: string; tenantId: string; userId: string; documents?: unknown }>(
    // Jamais 0 : sans révision locale (premier démarrage), on envoie 1
    await call(s.api, `/devices/${s.deviceId}/force-sync`, { body: { knownRevision: Math.max(1, knownRevision) }, token }),
  );
  if (snap.deviceId !== s.deviceId || snap.tenantId !== s.tenantId || snap.userId !== s.userId)
    throw new ManagedError("Synchronisation destinée à un autre appareil", 403);
  const rev = snap.revision;
  if (!Number.isInteger(rev) || rev < 1 || rev > 2147483647) throw new ManagedError("Révision invalide");
  if (rev < knownRevision) throw new ManagedError("Le serveur propose une configuration plus ancienne : refusée");

  // Serveur à jour : 7 documents liés au snapshot (empreinte + ETag). Ancien serveur : 4 XML, sans accusé.
  const documents = snap.documents !== undefined ? checkDescriptors(snap.documents, rev) : undefined;
  const get = async (name: DocName) => {
    const res = await call(s.api, `/provisioning/${name}.xml?revision=${rev}`, { token, accept: "application/xml" });
    const d = documents?.get(name);
    if (!d) return res.text(); // ancien serveur : pas d'empreinte à vérifier
    const copy = res.clone();
    const bytes = await res.arrayBuffer();
    if ((await sha256Hex(bytes)) !== d.sha256) throw new ManagedError(`Fichier ${name}.xml altéré ou d'une autre publication`);
    // Navigateur : l'ETag peut être masqué (CORS) ; app de bureau : Electron transmet le vrai ETag, exigé
    const etag = res.headers.get("ETag");
    if (!etag && desktop?.managedFetch) throw new ManagedError(`Fichier ${name}.xml sans ETag`);
    if (etag && bareEtag(etag) !== bareEtag(d.etag) && bareEtag(etag) !== d.sha256)
      throw new ManagedError(`Fichier ${name}.xml d'une autre publication (ETag)`);
    return copy.text();
  };
  const names: DocName[] = documents ? [...DOCUMENTS] : ["config", "features", "blf", "contacts"];
  const texts = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await get(n)] as const))) as Record<DocName, string>;
  const config = parseXml(texts.config, "provisioning", s, rev);
  const featuresEl = parseXml(texts.features, "features", s, rev);
  const blf = parseXml(texts.blf, "blf", s, rev);
  const contactsEl = parseXml(texts.contacts, "contacts", s, rev);
  // Les 3 autres documents doivent appartenir à la même publication (identité et révision)
  if (documents) for (const n of ["permissions", "branding", "codecs"] as const) parseXml(texts[n], n, s, rev);

  const sip = child(config, "sip");
  const sipSettings = managedSipSettings(text(sip, "transport"), text(sip, "domain"), text(sip, "websocket"));

  // Mot de passe SIP : seulement par cette route, jamais dans le XML
  let credRes: Response;
  try {
    credRes = await call(s.api, "/provisioning/sip-credentials", { body: { revision: rev }, token });
  } catch (e) {
    if (e instanceof ManagedError && e.status === 404)
      throw new ManagedError("Le serveur de comptes ne fournit pas encore le mot de passe SIP (route sip-credentials)", 404);
    throw e;
  }
  const cred = await json<{
    username: string; password: string; domain: string; revision: number; deviceId: string; tenantId?: string; userId?: string;
  }>(credRes);
  if (cred.deviceId !== s.deviceId || cred.revision !== rev || !cred.username?.trim() || !cred.password)
    throw new ManagedError("Identifiants SIP invalides");
  // Serveur à jour : le secret doit aussi nommer ce compte (entreprise et utilisateur)
  if ((documents || cred.tenantId !== undefined || cred.userId !== undefined) &&
    (cred.tenantId !== s.tenantId || cred.userId !== s.userId))
    throw new ManagedError("Identifiants SIP destinés à un autre compte", 403);
  if (cred.domain && cred.domain !== sipSettings.domain)
    throw new ManagedError("Domaine des identifiants SIP différent de la configuration");

  const account = child(config, "account");
  const extension = text(account, "extension");
  if (!extension) throw new ManagedError("Extension SIP invalide");
  const keys = [...blf.children]
    .filter((k) => k.namespaceURI === NS && k.localName === "key")
    .map((k) => ({
      position: Number(k.getAttribute("position")),
      type: k.getAttribute("type") as ManagedKeyType,
      label: text(k, "label"),
      target: text(k, "target"),
    }))
    .filter((k) => Number.isInteger(k.position) && k.position > 0 && k.target);
  const contacts = [...contactsEl.children]
    .filter((c) => c.namespaceURI === NS && c.localName === "contact")
    .map((c) => ({ name: text(c, "displayName"), number: text(c, "number") }))
    .filter((c) => c.number);
  const refresh = Number(text(child(config, "remoteManagement"), "refreshSeconds"));
  // Parking : <parking><number>70</number><slots>71-78</slots></parking> dans config.xml (facultatif).
  // Sinon, les touches « parking » du blf.xml donnent la liste des places.
  const parking = child(config, "parking");
  const parkFromKeys = keys.filter((k) => k.type === "parking").map((k) => k.target);
  const slotsElement = child(parking, "slots");
  const slotsXml = slotsElement?.textContent?.trim() ?? "";
  const expandSlots = (raw: string): string[] => {
    const slots: string[] = [];
    for (const part of raw.split(",")) {
      const value = part.trim();
      const range = /^(\d{1,8})-(\d{1,8})$/.exec(value);
      if (range) {
        const first = Number(range[1]), last = Number(range[2]);
        if (last < first || last - first > 29) throw new ManagedError("Places de parking invalides");
        for (let n = first; n <= last; n++) slots.push(String(n));
      } else if (/^\d{1,8}$/.test(value)) slots.push(value);
      else throw new ManagedError("Places de parking invalides");
    }
    if (slots.length > 30 || slots.includes("70") || new Set(slots).size !== slots.length)
      throw new ManagedError("Places de parking invalides");
    return slots;
  };
  const posteSlots = child(featuresEl, "parkingSlots");
  const posteValues = posteSlots ? [...posteSlots.children].map((slot) => {
    if (slot.namespaceURI !== NS || slot.localName !== "slot") throw new ManagedError("Places de garde invalides");
    const value = slot.textContent?.trim() ?? "";
    if (!/^[1-9]\d{0,5}$/.test(value) || value === "70") throw new ManagedError("Places de garde invalides");
    return value;
  }) : [];
  if (posteSlots && (posteValues.length > 20 || new Set(posteValues).size !== posteValues.length))
    throw new ManagedError("Places de garde invalides");
  const features = parseFeatures(featuresEl);
  const modules = parseModules(featuresEl, features);
  // Places : réglage parking.slots du bloc <modules> d'abord, puis l'ancien <parkingSlots> (transition)
  const moduleSlots = modules.parking?.slots;
  const parkSlots = moduleSlots ? moduleSlots.join(",") : posteSlots ? posteValues.join(",") :
    slotsElement ? (slotsXml ? (expandSlots(slotsXml), slotsXml) : "") :
    parkFromKeys.length ? expandSlots([...new Set(parkFromKeys)].join(",")).join(",") : "71-72";

  return {
    revision: rev,
    displayName: text(account, "displayName"),
    extension,
    sipUsername: cred.username,
    sipPassword: cred.password,
    ...sipSettings,
    features,
    keys,
    contacts,
    // Sondage borné à 60–300 s, même avec le flux d'événements (signal sans garantie de livraison)
    refreshSeconds: Number.isFinite(refresh) && refresh >= 60 ? Math.min(refresh, 300) : 300,
    acknowledgeable: !!documents,
    company: text(child(config, "company"), "name"),
    parkNumber: /^\d{1,8}$/.test(text(parking, "number")) ? text(parking, "number") : "",
    parkSlots,
    modules,
    voicemailNumber: modules.voicemail?.number ?? "",
    transferModes: transferModes(modules.transfer),
  };
}

/**
 * Accusé « révision appliquée » : à envoyer seulement après application complète (droits, touches,
 * annuaire ET SIP actif), jamais au téléchargement ni quand un changement SIP attend un redémarrage.
 * 204 = déclaration de l'appareil (pas une preuve). Renvoie "ok", "conflict" (409 : reprendre le
 * snapshot courant) ou "skipped" (version d'app inconnue, erreur réseau ou serveur).
 */
export async function managedApplied(s: ManagedSession, revision: number): Promise<"ok" | "conflict" | "skipped"> {
  const appVersion = deviceMeta(false).appVersion;
  if (typeof appVersion !== "string" || !Number.isInteger(revision) || revision < 1 || revision > 2147483647) return "skipped";
  try {
    const token = await access(s);
    const body = { revision, appliedAt: new Date().toISOString(), appVersion };
    await call(s.api, `/devices/${s.deviceId}/applied`, { body, token });
    return "ok";
  } catch (e) {
    if (e instanceof ManagedError && e.status === 409) return "conflict";
    if (e instanceof ManagedError && e.sessionLost) throw e;
    return "skipped";
  }
}
