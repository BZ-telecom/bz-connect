// Compte géré : client du serveur de provisioning BZ Connect (dépôt prov_bzconnect de Martin).
//
// Contrat : docs/openapi-v1.json et docs/xml-contract.md de prov_bzconnect (brouillon 1.0).
//   1. POST /auth/activate  → jetons, avec le code du QR d'activation (serveur en ligne : bzconnect01.bztelecom.ca)
//      ou POST /auth/login  → jetons (ou défi MFA → POST /auth/mfa), connexion par identifiants (pas encore côté serveur)
//   2. POST /devices/{id}/force-sync → révision courante
//   3. GET  /provisioning/{config,features,blf,contacts}.xml?revision=N
//   4. POST /provisioning/sip-credentials → identifiant et mot de passe SIP (jamais dans le XML)
//   5. POST /auth/refresh   → rotation du jeton de rafraîchissement (à usage unique)
//
// Ce fichier ne touche pas à l'interface : il parle au serveur et vérifie ce qu'il reçoit.
// L'application des réglages est dans src/ui/settings/managed.ts.

import { BRAND } from "../config/brand";
import type { EnrollmentSession } from "./enrollment-v2";
import { desktop } from "../platform/runtime";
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

/** Retient comme identifiant de cette installation celui qui vient d'être accepté par le serveur. */
export function adoptDeviceId(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) return;
  try {
    localStorage.setItem(DEVICE_KEY, id);
  } catch {
    /* identifiant pour cette session seulement */
  }
}

/** Nouvel identifiant d'appareil (après un conflit : cet identifiant a déjà été activé sur le serveur). */
function newDeviceId(): string {
  const id = crypto.randomUUID().toLowerCase();
  try {
    localStorage.setItem(DEVICE_KEY, id);
  } catch {
    /* identifiant pour cette session seulement */
  }
  return id;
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
      if (r.url !== base + path || actualType !== expectedType) throw new ManagedError("Réponse du serveur de comptes refusée");
      res = new Response(r.status === 204 || r.status === 304 ? null : r.body, {
        status: r.status,
        headers: { "Content-Type": r.contentType! },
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
  const attempt = async (id: string) =>
    sessionFrom(qr.api, await json<TokenPair>(await call(qr.api, "/auth/activate", { body: { code: qr.code, deviceId: id } })), id);
  try {
    return await attempt(deviceId());
  } catch (e) {
    if (!(e instanceof ManagedError)) throw e;
    // Cet identifiant d'installation appartient à un autre utilisateur sur ce serveur
    // (cette installation change de compte) : le code n'est pas consommé, on réessaie
    // une fois avec un identifiant neuf. Un appareil révoqué du même utilisateur, lui,
    // est réactivé par le serveur avec le même identifiant.
    if (e.code === "REVISION_CONFLICT") return attempt(newDeviceId());
    const reason = ACTIVATION_MESSAGES[e.code] ?? (e.status === 401 ? ACTIVATION_MESSAGES.ACTIVATION_INVALID : undefined);
    if (reason) throw new ManagedError(`${reason} (${e.status}${e.code ? " " + e.code : ""})`, e.status, e.code);
    if (e.status === 403)
      throw new ManagedError(`Activation refusée par le serveur de comptes (403${e.code ? " " + e.code : ""})`, e.status, e.code);
    throw e;
  }
}

/** Jeton d'accès valide (rotation du jeton de rafraîchissement si nécessaire). */
async function access(s: ManagedSession): Promise<string> {
  if (s.accessToken && (s.accessExpiresAt ?? 0) > Date.now()) return s.accessToken;
  const t = await json<TokenPair>(
    await call(s.api, "/auth/refresh", { body: { refreshToken: s.refreshToken, deviceId: s.deviceId } }),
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
 * L'identifiant d'installation reste le même : le serveur réactive un appareil révoqué
 * avec le même identifiant au prochain code d'activation (réactivation, 4 décembre).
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
  company: string;
  /** Parking provisionné (vide = valeurs par défaut de l'app : 70 et 71-72) */
  parkNumber: string;
  parkSlots: string;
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

/** Récupère et vérifie la configuration courante. `knownRevision` = dernière révision appliquée. */
export async function managedPull(s: ManagedSession, knownRevision: number): Promise<ManagedConfig> {
  const token = await access(s);
  const snap = await json<{ revision: number; deviceId: string; tenantId: string; userId: string }>(
    await call(s.api, `/devices/${s.deviceId}/force-sync`, { body: { knownRevision: Math.max(1, knownRevision) }, token }),
  );
  if (snap.deviceId !== s.deviceId || snap.tenantId !== s.tenantId || snap.userId !== s.userId)
    throw new ManagedError("Synchronisation destinée à un autre appareil", 403);
  const rev = snap.revision;
  if (!Number.isInteger(rev) || rev < 1) throw new ManagedError("Révision invalide");
  if (rev < knownRevision) throw new ManagedError("Le serveur propose une configuration plus ancienne : refusée");

  const get = async (name: string) =>
    (await call(s.api, `/provisioning/${name}.xml?revision=${rev}`, { token, accept: "application/xml" })).text();
  const [configTxt, featuresTxt, blfTxt, contactsTxt] = await Promise.all(
    ["config", "features", "blf", "contacts"].map(get),
  );
  const config = parseXml(configTxt, "provisioning", s, rev);
  const featuresEl = parseXml(featuresTxt, "features", s, rev);
  const blf = parseXml(blfTxt, "blf", s, rev);
  const contactsEl = parseXml(contactsTxt, "contacts", s, rev);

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
  const cred = await json<{ username: string; password: string; domain: string; revision: number; deviceId: string }>(credRes);
  if (cred.deviceId !== s.deviceId || cred.revision !== rev || !cred.username?.trim() || !cred.password)
    throw new ManagedError("Identifiants SIP invalides");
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
  const parkSlots = posteSlots ? posteValues.join(",") : slotsElement ? (slotsXml ? (expandSlots(slotsXml), slotsXml) : "") :
    parkFromKeys.length ? expandSlots([...new Set(parkFromKeys)].join(",")).join(",") : "71-72";

  return {
    revision: rev,
    displayName: text(account, "displayName"),
    extension,
    sipUsername: cred.username,
    sipPassword: cred.password,
    ...sipSettings,
    features: parseFeatures(featuresEl),
    keys,
    contacts,
    refreshSeconds: Number.isFinite(refresh) && refresh >= 60 ? refresh : 300,
    company: text(child(config, "company"), "name"),
    parkNumber: /^\d{1,8}$/.test(text(parking, "number")) ? text(parking, "number") : "",
    parkSlots,
  };
}
