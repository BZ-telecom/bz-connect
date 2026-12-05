// Réglages du compte SIP et historique d'appels.
// Prototype : tout est dans localStorage. En production, le mot de passe doit aller
// dans le trousseau iOS / Keystore Android (plugin de stockage sécurisé).

export interface Settings {
  displayName: string;
  username: string; // numéro d'extension FreePBX, ex. 1001
  authUser: string; // vide = même valeur que username
  password: string; // « Secret » de l'extension
  ha1: string; // alternative au mot de passe : MD5(user:realm:password), comme Linphone
  domain: string; // FQDN du FreePBX, ex. pbx.mondomaine.com
  wssUrl: string; // ex. wss://pbx.mondomaine.com:8089/ws
  /** "wss" = WebRTC (toutes les plateformes) ; "udp" = SIP classique, comme Acrobits (app de bureau) */
  transport: "wss" | "udp";
  sipServer: string; // SIP classique : serveur:port, ex. sip111.bztelecom.ca:5174
  stunServer: string; // ex. stun:stun.l.google.com:19302 (optionnel)
  debug: boolean;
  // Provisioning à distance
  provisioningUrl: string; // URL rechargée à chaque démarrage (comme Linphone)
  locked: boolean; // compte géré par le fournisseur : champs non modifiables
  // Réveil par notification push (voir docs/PUSH.md)
  pushUrl: string; // URL publique de la passerelle, ex. https://pbx.bztelecom.ca/bzpush
  pushToken: string; // HMAC fourni par le provisioning, autorise l'enregistrement de l'appareil
  voicemailNumber: string; // numéro à composer pour la messagerie vocale (FreePBX : *97)
  voicemailBox: string; // boîte vocale « ext@contexte » pour la messagerie visuelle (vide = ext@default)
  parkNumber: string; // parcage : transfert vers ce numéro (FreePBX : 70)
  parkSlots: string; // places de parcage surveillées (défaut 71-72 ; le provisioning peut en donner d'autres)
  pickupGroup: string; // interception d'un appel du groupe (FreePBX : *8)
  pickupPrefix: string; // interception d'un poste précis : préfixe + extension (FreePBX : **)
  // État du poste (propre au compte)
  dnd: boolean; // ne pas déranger
  presence: Presence; // statut affiché aux collègues
  forward: Forwarding; // renvois d'appel (appliqués par le PBX)
  pbxCodes: boolean; // envoyer DND / renvois / statut au PBX par codes étoile (FreePBX)
  // Compte géré (serveur de provisioning BZ Connect, src/services/managed.ts) ; vide = compte classique
  managedApi: string; // adresse de l'API …/api/v1
  managedRefresh: string; // jeton de rafraîchissement (secret, à usage unique, change à chaque rotation)
  managedTenant: string;
  managedUser: string;
  managedDevice: string; // identifiant d'appareil activé sur le serveur (vide = celui de l'installation)
  managedRevision: number; // dernière révision de configuration appliquée
  managedFeatures: string; // droits reçus (JSON), appliqués dès le démarrage
  /** Choix de transfert du serveur : "" = les deux, "blind", "attended" ou "none" */
  managedTransfer: string;
}

export type Presence = "available" | "away" | "dnd";

export interface Forwarding {
  always: string; // *72 numéro / *73
  busy: string; // *90 numéro / *91
  noAnswer: string; // *52 numéro / *53
  alwaysOn: boolean;
  busyOn: boolean;
  noAnswerOn: boolean;
}

export interface HistoryEntry {
  number: string;
  name?: string;
  direction: "in" | "out";
  status: "answered" | "missed" | "rejected" | "failed";
  at: number;
  duration: number; // secondes
  recordingId?: string; // enregistrement de l'appel (recorder.ts)
  account?: string; // compte qui a reçu / passé l'appel
}

const SETTINGS_KEY = "pbxphone.settings";
const HISTORY_KEY = "pbxphone.history";
const MAX_HISTORY = 100;

export const emptySettings = (): Settings => ({
  displayName: "",
  username: "",
  authUser: "",
  password: "",
  ha1: "",
  domain: "",
  wssUrl: "",
  transport: "wss",
  sipServer: "",
  stunServer: "",
  debug: false,
  provisioningUrl: "",
  locked: false,
  pushUrl: "",
  pushToken: "",
  voicemailNumber: "*97",
  voicemailBox: "",
  parkNumber: "70",
  parkSlots: "71-72",
  pickupGroup: "*8",
  pickupPrefix: "**",
  dnd: false,
  presence: "available",
  forward: emptyForwarding(),
  pbxCodes: true,
  managedApi: "",
  managedRefresh: "",
  managedTenant: "",
  managedUser: "",
  managedDevice: "",
  managedRevision: 0,
  managedFeatures: "",
  managedTransfer: "",
});

export const emptyForwarding = (): Forwarding => ({
  always: "",
  busy: "",
  noAnswer: "",
  alwaysOn: false,
  busyOn: false,
  noAnswerOn: false,
});

/**
 * Nom du serveur sans protocole ni port : « pbx.exemple.ca:5060 » → « pbx.exemple.ca ».
 * Le port SIP des téléphones de bureau ne sert pas en WebRTC (connexion par wss sur 8089).
 */
export const hostOnly = (domain: string) =>
  domain
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/[/:].*$/, "");

export const defaultWss = (domain: string) => (domain ? `wss://${hostOnly(domain)}:8089/ws` : "");

function readJson<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* stockage indisponible (navigation privée, etc.) */
  }
}

// ---------------------------------------------------------------- comptes multiples
// Plusieurs comptes SIP peuvent être enregistrés sur l'appareil ; un seul est actif (connecté)
// à la fois. « Changer de compte » passe de l'un à l'autre.

export interface Account {
  id: string;
  settings: Settings;
}

const ACCOUNTS_KEY = "pbxphone.accounts";
const PARK_DEFAULT_KEY = "pbxphone.parkDefault72";
const ACTIVE_KEY = "pbxphone.activeAccount";
const CALL_PREFS_KEY = "pbxphone.callPreferences";
type CallPreferences = Partial<Pick<Settings, "voicemailNumber" | "parkSlots">>;

/** An existing account may intentionally have no parking places. */
export const manualParkSlots = (input: string, addingAccount: boolean): string =>
  addingAccount ? input || emptySettings().parkSlots : input;

/** Local choices are separate from remotely managed configuration. */
export function validateParkSlots(slots: string[]): string {
  if (slots.length > 30 || slots.some((n) => !/^\d{1,8}$/.test(n) || n === "70") ||
      new Set(slots).size !== slots.length) throw new Error("Places de garde invalides ou en double (maximum 30, 1 à 8 chiffres, sauf 70)");
  return slots.join(",");
}

export function saveCallPreferences(input: { voicemailNumber?: string; parkSlots?: string[] }) {
  const id = activeAccountId();
  if (!id) throw new Error("Aucun compte actif");
  if (loadSettings()?.managedApi) throw new Error("Préférences du compte géré définies par le serveur");
  if (input.voicemailNumber === undefined && input.parkSlots === undefined) throw new Error("Aucune préférence à enregistrer");
  const voicemailNumber = input.voicemailNumber?.trim();
  if (voicemailNumber !== undefined && !/^\*?\d{1,8}$/.test(voicemailNumber)) throw new Error("Numéro de messagerie invalide");
  const parkSlots = input.parkSlots === undefined ? undefined : validateParkSlots(input.parkSlots);
  const prefs = readJson<Record<string, CallPreferences>>(CALL_PREFS_KEY) ?? {};
  prefs[id] = { ...prefs[id], ...(voicemailNumber === undefined ? {} : { voicemailNumber }), ...(parkSlots === undefined ? {} : { parkSlots }) };
  writeJson(CALL_PREFS_KEY, prefs);
  const current = loadSettings();
  if (current) saveSettings({ ...current, ...prefs[id] });
}

function localPreferences(id: string): Partial<CallPreferences> {
  return (readJson<Record<string, CallPreferences>>(CALL_PREFS_KEY) ?? {})[id] ?? {};
}

export function applyCallPreferences(s: Settings): Settings {
  const id = activeAccountId();
  return id && !s.managedApi ? { ...s, ...localPreferences(id) } : s;
}
/** Réglages gardés après « Déconnexion », par compte (extension@domaine), repris à la reconnexion */
const REMEMBER_KEY = "pbxphone.remembered.";

/** Identifiant stable d'un compte : extension@domaine (ne change pas d'une connexion à l'autre) */
export const accountKey = (s: Pick<Settings, "username" | "domain">) =>
  `${s.username}@${s.domain}`.trim().toLowerCase();

// ---- Secrets chiffrés
// Le mot de passe SIP, le HA1, le jeton push et le jeton du Compte géré passent par le coffre
// du système avant d'être stockés :
//   - Windows / Mac : app de bureau (DPAPI Windows, Trousseau macOS), globalThis.bzDesktop
//   - iOS / Android / PWA : src/platform/secret-vault.ts (Trousseau, Keystore ou clé non
//     exportable du navigateur), globalThis.bzVault, chargé avant les réglages (src/main.ts)
// Sans coffre disponible, ils restent dans le stockage de l'app (choix assumé) avec un avertissement
// visible : globalThis.bzVaultWarn, défini dans src/app-start.ts.

const SEALED = "enc:v1:";
const SECRET_FIELDS = ["password", "ha1", "pushToken", "managedRefresh"] as const;

interface SecretVault {
  sealSecret?(v: string): string;
  openSecret?(v: string): string;
  /** Coffre iOS / Android / PWA : efface les secrets qui ne sont plus référencés */
  retainSecrets?(inUse: string[]): void;
}
const vault = (): SecretVault | undefined => {
  const g = globalThis as { bzDesktop?: SecretVault; bzVault?: SecretVault };
  return g.bzDesktop?.sealSecret ? g.bzDesktop : g.bzVault;
};

function sealValue(v: string): string {
  if (!v || v.startsWith(SEALED) || !vault()?.sealSecret) return v;
  try {
    const out = vault()!.sealSecret!(v);
    return out ? SEALED + out : v;
  } catch {
    return v;
  }
}

function openValue(v: string): string {
  if (!v?.startsWith(SEALED)) return v;
  try {
    return vault()?.openSecret?.(v.slice(SEALED.length)) ?? "";
  } catch {
    return ""; // illisible (autre utilisateur Windows, coffre réinitialisé) : à ressaisir
  }
}

function mapSecrets(s: Settings, f: (v: string) => string): Settings {
  const out = { ...s };
  for (const k of SECRET_FIELDS) out[k] = f(out[k] ?? "");
  return out;
}

/** Écrit la liste des comptes, secrets chiffrés quand c'est possible. */
function writeAccounts(list: Account[]) {
  const sealed = list.map((a) => ({ id: a.id, settings: mapSecrets(a.settings, sealValue) }));
  writeJson(ACCOUNTS_KEY, sealed);
  // Coffre indisponible (ou refus de chiffrer) : secrets gardés en clair, choix assumé mais SIGNALÉ
  if (sealed.some((a) => SECRET_FIELDS.some((k) => a.settings[k] && !a.settings[k]!.startsWith(SEALED)))) {
    const g = globalThis as { bzSecretsInClear?: boolean; bzVaultWarn?: () => void };
    g.bzSecretsInClear = true;
    try {
      g.bzVaultWarn?.();
    } catch {
      /* avertissement best-effort */
    }
  }
  // Ancien mot de passe, compte supprimé : son secret quitte aussi le coffre
  const inUse = sealed.flatMap((a) => SECRET_FIELDS.map((k) => a.settings[k] ?? "").filter((v) => v.startsWith(SEALED)).map((v) => v.slice(SEALED.length)));
  try {
    vault()?.retainSecrets?.(inUse);
  } catch {
    /* coffre indisponible : rien à nettoyer */
  }
}

const withDefaults = (s: Partial<Settings>): Settings => ({
  ...emptySettings(),
  ...s,
  forward: { ...emptyForwarding(), ...(s.forward ?? {}) },
});

export function listAccounts(): Account[] {
  let list = readJson<Account[]>(ACCOUNTS_KEY);
  if (!list) {
    // Ancienne version : un seul compte sous « pbxphone.settings »
    const old = readJson<Partial<Settings>>(SETTINGS_KEY);
    list = old ? [{ id: newId(), settings: withDefaults(old) }] : [];
    writeAccounts(list);
    if (list[0]) writeJson(ACTIVE_KEY, list[0].id);
  }
  // Ancienne valeur par défaut du parking (71-78) : passe une seule fois au nouveau défaut (71-72).
  // Le provisioning remettra sa propre liste au prochain rafraîchissement s'il en donne une.
  let migrated = false;
  if (!readJson<boolean>(PARK_DEFAULT_KEY)) {
    for (const a of list)
      if (a.settings.parkSlots === "71-78" && !a.settings.managedApi) {
        a.settings = { ...a.settings, parkSlots: emptySettings().parkSlots };
        migrated = true;
      }
    writeJson(PARK_DEFAULT_KEY, true);
  }
  const accounts = list.map((a) => ({ id: a.id, settings: { ...mapSecrets(withDefaults(a.settings), openValue), ...(a.settings.managedApi ? {} : localPreferences(a.id)) } }));
  if (migrated) writeAccounts(accounts);
  // Secrets encore en clair alors que le coffre est disponible : on les chiffre maintenant
  if (
    vault()?.sealSecret &&
    list.some((a) => SECRET_FIELDS.some((k) => a.settings[k] && !a.settings[k]!.startsWith(SEALED)))
  )
    writeAccounts(accounts);
  return accounts;
}

const newId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function activeAccountId(): string | undefined {
  const id = readJson<string>(ACTIVE_KEY);
  const list = listAccounts();
  return list.some((a) => a.id === id) ? id : list[0]?.id;
}

export function setActiveAccount(id: string) {
  writeJson(ACTIVE_KEY, id);
}

/** Libellé court d'un compte : 7001@pbx.exemple.ca */
export const accountLabel = (s: Settings) => `${s.username}@${s.domain}`;

/** Réglages du compte actif. */
export function loadSettings(): Settings | undefined {
  const id = activeAccountId();
  return listAccounts().find((a) => a.id === id)?.settings;
}

/**
 * Enregistre les réglages du compte actif. `asNew` : ajoute un nouveau compte (qui devient actif)
 * au lieu de modifier le compte actif. Un compte identique (même extension et domaine) est réutilisé.
 */
export function saveSettings(s: Settings, opts: { asNew?: boolean } = {}) {
  const list = listAccounts();
  let id = opts.asNew ? undefined : activeAccountId();
  if (opts.asNew) id = list.find((a) => s.username && accountLabel(a.settings) === accountLabel(s))?.id;
  const i = list.findIndex((a) => a.id === id);
  if (i >= 0) list[i] = { id: list[i].id, settings: { ...s, ...(s.managedApi ? {} : localPreferences(list[i].id)) } };
  else {
    // Poste déjà utilisé sur cet appareil puis déconnecté : on reprend ses places de garde et
    // ses préférences locales (modifié sur place : l'appelant passe les réglages en mémoire et
    // réaffiche le formulaire ensuite)
    const kept = !s.managedApi && s.username ? readJson<{ parkSlots?: string; prefs?: CallPreferences }>(REMEMBER_KEY + accountKey(s)) : undefined;
    id = newId();
    if (kept?.parkSlots && (!s.parkSlots || s.parkSlots === emptySettings().parkSlots)) Object.assign(s, { parkSlots: kept.parkSlots });
    if (kept?.prefs && Object.keys(kept.prefs).length) {
      const prefs = readJson<Record<string, CallPreferences>>(CALL_PREFS_KEY) ?? {};
      prefs[id] = kept.prefs;
      writeJson(CALL_PREFS_KEY, prefs);
      Object.assign(s, kept.prefs);
    }
    list.push({ id, settings: s });
  }
  writeAccounts(list);
  writeJson(ACTIVE_KEY, id);
  try {
    localStorage.removeItem(SETTINGS_KEY);
  } catch {
    /* ignore */
  }
}

/** Retire le compte actif ; le compte suivant (s'il y en a un) devient actif. */
export function clearSettings(): Settings | undefined {
  const id = activeAccountId();
  // Places de garde et préférences locales gardées pour la prochaine connexion de ce poste
  // (touches : voir data/keys.ts)
  const gone = listAccounts().find((a) => a.id === id)?.settings;
  if (id) {
    const prefs = readJson<Record<string, CallPreferences>>(CALL_PREFS_KEY) ?? {};
    if (gone?.username && !gone.managedApi) writeJson(REMEMBER_KEY + accountKey(gone), { parkSlots: gone.parkSlots, prefs: prefs[id] });
    delete prefs[id];
    writeJson(CALL_PREFS_KEY, prefs);
  }
  const list = listAccounts().filter((a) => a.id !== id);
  writeAccounts(list);
  if (list[0]) writeJson(ACTIVE_KEY, list[0].id);
  else
    try {
      localStorage.removeItem(ACTIVE_KEY);
    } catch {
      /* ignore */
    }
  return list[0]?.settings;
}

export function isComplete(s: Settings | undefined): s is Settings {
  if (!s || !s.username || !(s.password || s.ha1) || !s.domain) return false;
  return s.transport === "udp" ? !!(s.sipServer || s.domain) : !!s.wssUrl;
}

/** Serveur SIP classique : « hôte:port » (5060 par défaut). */
export function sipServerOf(s: Settings): { host: string; port: number } {
  const raw = (s.sipServer || s.domain).trim().replace(/^sips?:/i, "");
  const m = raw.match(/^([^:/\s]+)(?::(\d+))?/);
  return { host: m?.[1] ?? raw, port: Number(m?.[2]) || 5060 };
}

export function loadHistory(): HistoryEntry[] {
  return readJson<HistoryEntry[]>(HISTORY_KEY) ?? [];
}

export function addHistory(e: HistoryEntry) {
  const list = [e, ...loadHistory()].slice(0, MAX_HISTORY);
  writeJson(HISTORY_KEY, list);
}

/** Retire les appels de plus de « days » jours ; retourne ceux qui ont été retirés. */
export function pruneHistory(days: number): HistoryEntry[] {
  const limit = Date.now() - days * 86_400_000;
  const list = loadHistory();
  const keep = list.filter((h) => h.at >= limit);
  if (keep.length === list.length) return [];
  writeJson(HISTORY_KEY, keep);
  return list.filter((h) => h.at < limit);
}

export function clearHistory() {
  writeJson(HISTORY_KEY, []);
}
