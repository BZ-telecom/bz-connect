// Provisioning « ouvert », à la Linphone :
//  - un code QR ou un lien peut contenir soit la configuration elle-même, soit l'URL d'un
//    fichier de configuration hébergé (rechargé ensuite à chaque démarrage) ;
//  - le fichier peut être en JSON (format simple ci-dessous) ou au format XML de Linphone
//    (lpconfig.xsd), pour réutiliser un serveur de provisioning existant.
//
// Entrées reconnues (texte d'un QR code, lien ouvert, URL saisie) :
//   https://serveur/config/1001.xml            → URL distante (XML Linphone ou JSON)
//   bztelecom-config:https://serveur/...       → idem, ouvre directement l'app (schéma d'URL)
//   linphone-config:https://serveur/...        → idem (QR codes générés pour Linphone)
//   bztelecom://provision?url=<URL encodée>    → idem
//   https://app.bztelecom.ca/?config=<URL>     → idem, depuis la PWA
//   https://app.bztelecom.ca/#prov=<base64url> → configuration intégrée au lien
//   bztelecom://provision#prov=<base64url>     → idem, dans l'app native
//   { "username": "1001", ... }                → JSON brut
//   <config xmlns="http://www.linphone.org/xsds/lpconfig.xsd"> … → XML Linphone brut

import { defaultWss, type Settings } from "../data/settings";

export const APP_SCHEME = "bztelecom";

export type ProvisioningSource = { kind: "remote"; url: string } | { kind: "inline"; config: ProvisionedConfig };

export interface ProvisionedConfig {
  settings: Partial<Settings>;
  locked: boolean;
  /** Annuaire de l'entreprise (facultatif) */
  directory?: { name: string; number: string }[];
}

// ------------------------------------------------------------------ détection

export function classifyInput(raw: string): ProvisioningSource | undefined {
  const text = raw.trim();
  if (!text) return undefined;

  // Contenu brut (JSON / XML) directement dans le QR code
  if (text.startsWith("{") || text.startsWith("<")) return { kind: "inline", config: parseConfigText(text) };

  // Schémas « xxx-config:URL » (Linphone et le nôtre)
  const cfg = text.match(/^(?:linphone|bztelecom)-config:(.+)$/i);
  if (cfg) return remote(decodeMaybe(cfg[1]));

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }

  const prov = (url.hash.match(/prov=([A-Za-z0-9_-]+)/) ?? [])[1] ?? url.searchParams.get("prov");
  if (prov) return { kind: "inline", config: parseConfigText(b64urlDecode(prov)) };

  const configParam = url.searchParams.get("config") ?? url.searchParams.get("url");
  if (configParam) return remote(configParam);

  if (url.protocol === `${APP_SCHEME}:`) return undefined; // lien de l'app sans configuration
  if (url.protocol === "https:" || url.protocol === "http:") return remote(url.href);
  return undefined;
}

function remote(url: string): ProvisioningSource {
  const u = new URL(url); // lève une erreur si l'URL est invalide
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocalHost(u.hostname)))
    throw new Error("L'URL de configuration doit être en HTTPS");
  return { kind: "remote", url: u.href };
}

const isLocalHost = (h: string) => h === "localhost" || h === "127.0.0.1";

function decodeMaybe(s: string) {
  try {
    return s.includes("%3A") || s.includes("%2F") ? decodeURIComponent(s) : s;
  } catch {
    return s;
  }
}

// ------------------------------------------------------------------ récupération

/**
 * Télécharge et lit un fichier de configuration distant.
 * Accepte les identifiants dans l'URL (https://user:pass@serveur/…) comme Linphone :
 * ils sont convertis en en-tête Authorization (fetch refuse les URL avec identifiants).
 */
export async function fetchConfig(
  rawUrl: string,
  opts: { timeoutMs?: number; auth?: { user: string; pass: string } } = {},
): Promise<ProvisionedConfig> {
  const timeoutMs = opts.timeoutMs ?? 10000;
  const url = new URL(rawUrl);
  const headers: Record<string, string> = {
    Accept: "application/json, application/xml, text/xml;q=0.9, */*;q=0.5",
  };
  if (opts.auth) {
    headers.Authorization = "Basic " + btoa(unescape(encodeURIComponent(`${opts.auth.user}:${opts.auth.pass}`)));
  } else if (url.username || url.password) {
    headers.Authorization = "Basic " + btoa(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`);
    url.username = "";
    url.password = "";
  }
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url.href, { headers, cache: "no-store", signal: ctrl.signal });
  } catch (e) {
    throw new Error(
      (e as Error).name === "AbortError"
        ? "Le serveur de configuration ne répond pas"
        : "Impossible de joindre le serveur de configuration (réseau ou CORS)",
    );
  } finally {
    window.clearTimeout(t);
  }
  if (res.status === 401 || res.status === 403)
    throw new Error(
      opts.auth ? "Nom d'utilisateur ou mot de passe incorrect" : "Accès refusé par le serveur de configuration",
    );
  if (res.status === 404) throw new Error("Configuration introuvable (lien expiré ?)");
  if (!res.ok) throw new Error(`Erreur du serveur de configuration (${res.status})`);
  return parseConfigText(await res.text());
}

// ------------------------------------------------------------------ formats

export function parseConfigText(text: string): ProvisionedConfig {
  const t = text.trim().replace(/^\uFEFF/, "");
  let cfg: ProvisionedConfig;
  if (t.startsWith("{")) {
    let obj: unknown;
    try {
      obj = JSON.parse(t);
    } catch {
      throw new Error("Fichier de configuration JSON invalide");
    }
    cfg = fromJson(obj);
  } else if (t.startsWith("<")) {
    cfg = fromLinphoneXml(t);
  } else {
    throw new Error("Format de configuration non reconnu (JSON ou XML Linphone attendu)");
  }
  if (!cfg.settings.username || !cfg.settings.domain)
    throw new Error("Configuration incomplète : extension ou domaine manquant");
  if (!cfg.settings.wssUrl) cfg.settings.wssUrl = defaultWss(cfg.settings.domain);
  return cfg;
}

type Json = Record<string, unknown>;

/** Format JSON simple. Les noms courts (user, pass…) et longs (username, password…) sont acceptés. */
export function fromJson(input: unknown): ProvisionedConfig {
  if (!input || typeof input !== "object") throw new Error("Configuration JSON invalide");
  const root = input as Json;
  const o = (root.account && typeof root.account === "object" ? { ...root, ...(root.account as Json) } : root) as Json;
  const pick = (...keys: string[]) => {
    for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return String(o[k]);
    return undefined;
  };
  const settings: Partial<Settings> = strip({
    displayName: pick("displayName", "display_name", "name"),
    username: pick("username", "user", "extension"),
    authUser: pick("authUser", "auth_user", "auth", "userid"),
    password: pick("password", "pass", "passwd", "secret"),
    ha1: pick("ha1"),
    domain: pick("domain", "server", "host"),
    wssUrl: pick("wssUrl", "wss_url", "wss"),
    // SIP classique (app de bureau) : serveur:port, comme dans Acrobits
    sipServer: pick("sipServer", "sip_server", "sip"),
    transport: pick("sipServer", "sip_server", "sip") ? "udp" : undefined,
    stunServer: pick("stunServer", "stun_server", "stun"),
    pushUrl: pick("pushUrl", "push_url", "pu")?.replace(/\/$/, ""),
    pushToken: pick("pushToken", "push_token", "pt"),
    voicemailNumber: pick("voicemailNumber", "voicemail", "vm"),
    voicemailBox: pick("voicemailBox", "mailbox"),
    parkNumber: pick("parkNumber", "park"),
    parkSlots: pick("parkSlots", "park_slots"),
    pickupGroup: pick("pickupGroup", "pickup"),
    pickupPrefix: pick("pickupPrefix", "pickup_prefix"),
  });
  // Annuaire : [{ "name": "Réception", "number": "1000" }, …]
  const dirRaw = (root.directory ?? root.contacts) as unknown;
  const directory = Array.isArray(dirRaw)
    ? dirRaw
        .filter((d): d is Json => !!d && typeof d === "object")
        .map((d) => ({ name: String(d.name ?? d.number ?? ""), number: String(d.number ?? d.ext ?? "") }))
        .filter((d) => d.number)
    : undefined;
  return { settings, locked: o.lock === true || o.lock === "1" || o.locked === true, directory };
}

/** Format XML de Linphone (lpconfig) : sections auth_info_0, proxy_0, nat_policy_0… */
export function fromLinphoneXml(xml: string): ProvisionedConfig {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("Fichier de configuration XML invalide");

  const sections = new Map<string, Map<string, string>>();
  for (const sec of Array.from(doc.getElementsByTagName("section"))) {
    const entries = new Map<string, string>();
    for (const e of Array.from(sec.getElementsByTagName("entry")))
      entries.set(e.getAttribute("name") ?? "", (e.textContent ?? "").trim());
    sections.set(sec.getAttribute("name") ?? "", entries);
  }
  const get = (section: string, name: string) => sections.get(section)?.get(name) || undefined;

  // Premier compte uniquement (le prototype gère un compte)
  const auth = "auth_info_0";
  const proxy = "proxy_0";
  const ident = parseSipAddress(get(proxy, "reg_identity"));
  const proxyHost = parseSipAddress(get(proxy, "reg_proxy"))?.host;
  const ours = sections.has(APP_SCHEME) ? APP_SCHEME : "webrtc"; // section propre à l'app, optionnelle

  const domain = get(auth, "domain") ?? ident?.host ?? proxyHost;
  const settings: Partial<Settings> = strip({
    displayName: get(ours, "display_name") ?? ident?.name,
    username: get(auth, "username") ?? ident?.user,
    authUser: get(auth, "userid"),
    password: get(auth, "passwd"),
    ha1: get(auth, "ha1"),
    domain,
    // Linphone utilise UDP/TCP/TLS ; pour le WebRTC on dérive l'URL WSS du domaine,
    // sauf si <section name="bztelecom"><entry name="wss_url"> est fourni.
    wssUrl: get(ours, "wss_url"),
    stunServer: normalizeStun(get("nat_policy_0", "stun_server") ?? get("net", "stun_server")),
    pushUrl: get(ours, "push_url")?.replace(/\/$/, ""),
    pushToken: get(ours, "push_token"),
    voicemailNumber: get(ours, "voicemail"),
    voicemailBox: get(ours, "mailbox"),
    parkNumber: get(ours, "park"),
    parkSlots: get(ours, "park_slots"),
    pickupGroup: get(ours, "pickup"),
    pickupPrefix: get(ours, "pickup_prefix"),
  });
  const lock = get(ours, "lock");
  // Annuaire : <section name="bztelecom_directory"><entry name="Réception">1000</entry>…
  const dir = sections.get(`${APP_SCHEME}_directory`);
  const directory = dir ? [...dir].map(([name, number]) => ({ name, number })).filter((d) => d.number) : undefined;
  return { settings, locked: lock === "1" || lock === "true", directory };
}

function parseSipAddress(s?: string) {
  if (!s) return undefined;
  const m = s.match(/^\s*(?:"([^"]*)"|([^<"]*?))?\s*<?\s*sips?:(?:([^@;>]+)@)?([^;:>\s]+)/i);
  if (!m) return undefined;
  return { name: (m[1] ?? m[2] ?? "").trim() || undefined, user: m[3], host: m[4] };
}

function normalizeStun(s?: string) {
  if (!s) return undefined;
  return /^(stun|turn)s?:/i.test(s) ? s : `stun:${s}`;
}

function strip<T extends object>(o: T): T {
  for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k];
  return o;
}

// ------------------------------------------------------------------ liens à partager

const b64urlEncode = (s: string) =>
  btoa(unescape(encodeURIComponent(s)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const b64urlDecode = (s: string) => {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return decodeURIComponent(escape(atob(b64 + "===".slice((b64.length + 3) % 4))));
};

/** Base des liens : la page web en PWA, le schéma d'URL dans l'app native. */
export function linkBase(isNative: boolean) {
  return isNative ? `${APP_SCHEME}://provision` : location.href.split(/[?#]/)[0];
}

/** Lien (ou QR) contenant le compte lui-même. */
export function makeInlineLink(s: Settings, includeSecret: boolean, base: string) {
  const p = strip({
    name: s.displayName || undefined,
    user: s.username,
    auth: s.authUser || undefined,
    pass: includeSecret && s.password ? s.password : undefined,
    ha1: includeSecret && !s.password && s.ha1 ? s.ha1 : undefined,
    domain: s.domain,
    wss: s.wssUrl !== defaultWss(s.domain) ? s.wssUrl : undefined,
    sip: s.transport === "udp" ? s.sipServer || s.domain : undefined,
    stun: s.stunServer || undefined,
    lock: s.locked || undefined,
    // Le jeton push permet de recevoir les appels de l'extension : partagé seulement avec le secret
    pu: includeSecret && s.pushUrl ? s.pushUrl : undefined,
    pt: includeSecret && s.pushToken ? s.pushToken : undefined,
  });
  return `${base}#prov=${b64urlEncode(JSON.stringify(p))}`;
}

/** Lien (ou QR) pointant vers un fichier de configuration distant. */
export function makeRemoteLink(configUrl: string) {
  return `${APP_SCHEME}-config:${configUrl}`;
}
