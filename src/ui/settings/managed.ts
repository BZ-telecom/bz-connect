// Compte géré : connexion, application de la configuration reçue et synchronisation périodique.
// La partie réseau et les vérifications sont dans src/services/managed.ts.

import type { EnrollmentSession } from "../../services/enrollment-v2";
import type { EnrollmentQr } from "../../services/enrollment-v2";
import { savePendingEnrollment, readPendingEnrollment, clearPendingEnrollment } from "../../services/enrollment-recovery";
import { phone, setSettings, settings, settingsGeneration } from "../../app/state";
import { BRAND } from "../../config/brand";
import { setDirectory } from "../../data/contacts";
import { replaceKeys, type KeySlots, type ProgKey } from "../../data/keys";
import { emptySettings, saveSettings, type Settings } from "../../data/settings";
import { setFeatures, type FeatureFlags } from "../../modules/features";
import {
  deviceId,
  ManagedError,
  managedActivate,
  managedEnrollmentSession,
  managedLogin,
  managedLogout,
  managedPull,
  type ActivationQr,
  type ManagedConfig,
  type ManagedSession,
} from "../../services/managed";
import { el, sheet, toast } from "../dom";
import { renderIdentity } from "../identity";
import { refreshKeys } from "../keys";
import { allBlfTargets, renderKeysParking } from "../parking";
import { fillForm } from "./manual";

export const isManaged = (s: Settings = settings) => !!s.managedApi && !!s.managedUser;

let session: ManagedSession | undefined; // garde le jeton d'accès en mémoire entre deux synchronisations
let running: Promise<boolean> | undefined;
let runningSettings: Settings | undefined;
let runningGeneration: number | undefined;
let lastSync = 0;
let refreshEvery = 300;
let pendingInitial: { target: Settings; cfg: ManagedConfig } | undefined;
const sipFields = ["username", "authUser", "password", "domain", "wssUrl", "transport", "sipServer"] as const;
const ownerOf = (s: Settings) => JSON.stringify([s.managedApi, s.managedTenant, s.managedUser, s.managedDevice]);

function sessionFor(s: Settings): ManagedSession {
  if (session && session.userId === s.managedUser && session.tenantId === s.managedTenant &&
    session.deviceId === (s.managedDevice || deviceId()) && session.api === s.managedApi) return session;
  return (session = {
    api: s.managedApi,
    deviceId: s.managedDevice || deviceId(),
    tenantId: s.managedTenant,
    userId: s.managedUser,
    refreshToken: s.managedRefresh,
  });
}

async function askMfa(): Promise<string | undefined> {
  const input = el("input");
  input.inputMode = "numeric";
  input.autocomplete = "one-time-code";
  input.placeholder = "Code à 6 chiffres";
  const body = el("div", "contact-form");
  body.append(el("p", "muted small", "Entre le code de ton application d'authentification."), input);
  window.setTimeout(() => input.focus(), 50);
  return (await sheet({ title: "Vérification en deux étapes", body, ok: "Valider" })) ? input.value : undefined;
}

/** Réglages SIP du compte à partir de la configuration reçue */
function toSettings(base: Settings, cfg: ManagedConfig, s: ManagedSession): Settings {
  return {
    ...base,
    displayName: cfg.displayName || base.displayName,
    username: cfg.extension,
    authUser: cfg.sipUsername,
    password: cfg.sipPassword,
    ha1: "",
    domain: cfg.domain,
    wssUrl: cfg.wssUrl,
    transport: cfg.transport,
    sipServer: cfg.sipServer,
    provisioningUrl: "",
    locked: true,
    managedApi: s.api,
    managedRefresh: s.refreshToken,
    managedTenant: s.tenantId,
    managedUser: s.userId,
    managedDevice: s.deviceId,
    managedRevision: cfg.revision,
    managedFeatures: JSON.stringify(cfg.features),
    // Parking : la liste provisionnée seulement ; sinon les valeurs par défaut (70, places 71-72)
    parkNumber: cfg.parkNumber || emptySettings().parkNumber,
    parkSlots: cfg.parkSlots,
    // Messagerie : réglage voicemail.number du serveur, sinon la valeur par défaut (*97)
    voicemailNumber: cfg.voicemailNumber || emptySettings().voicemailNumber,
    managedTransfer: cfg.transferModes,
  };
}

/** Touches du portail → touches de l'app (BZ Connect : 48 au maximum, BRAND.maxKeys) */
function toKeys(cfg: ManagedConfig): KeySlots {
  const slots: KeySlots = [];
  for (const k of [...cfg.keys].sort((a, b) => a.position - b.position)) {
    let key: ProgKey | null = null;
    const base = { label: k.label || k.target, number: k.target, internal: false, pickup: false };
    if (k.type === "blf") key = { ...base, type: "contact", internal: true };
    else if (k.type === "speedDial") key = { ...base, type: "contact" };
    else if (k.type === "parking") key = { ...base, type: "park" };
    else if (k.type === "voicemail" || k.type === "queueLogin" || k.type === "queueLogout") key = { ...base, type: "func" };
    else if (k.type === "pickup" && BRAND.callPickup) key = { ...base, type: "func" };
    if (key) slots[k.position - 1] = key;
  }
  return Array.from(slots, (k) => k ?? null);
}

/**
 * Choix de transfert du serveur, lus par le CSS (body[data-transfer]) et par l'écran d'appel :
 * "" = les deux boutons, "blind" = Transférer maintenant, "attended" = Parler d'abord, "none" = aucun.
 * Le droit « transfer » lui-même reste géré par le module (bouton masqué s'il est coupé).
 */
function markTransferModes(modes: string) {
  const body = typeof document === "undefined" ? undefined : document.body;
  if (!body?.dataset) return; // hors navigateur (tests) : rien à afficher
  if (modes) body.dataset.transfer = modes;
  else delete body.dataset.transfer;
}

/** Droits, touches et annuaire reçus */
function applyExtras(cfg: ManagedConfig, target?: Settings) {
  if (target) {
    // Keep every incoming change pending until SIP activation succeeds. A failed
    // attempt must not replace even the incoming account's previously saved keys.
    pendingInitial = { target, cfg };
    return;
  }
  setFeatures(cfg.features, "provisioning");
  markTransferModes(cfg.transferModes);
  replaceKeys(toKeys(cfg));
  setDirectory(cfg.contacts);
  refreshKeys();
  refreshEvery = cfg.refreshSeconds;
}

export function discardManagedActivation(candidate: Settings) {
  if (pendingInitial && ownerOf(candidate) === ownerOf(pendingInitial.target) &&
      candidate.username === pendingInitial.target.username && candidate.domain === pendingInitial.target.domain &&
      candidate.managedRevision === pendingInitial.target.managedRevision) pendingInitial = undefined;
}

/** Commit the incoming rights and directory only after activate() accepted SIP. */
export function finishManagedActivation(active: Settings) {
  const pending = pendingInitial;
  if (!pending || ownerOf(active) !== ownerOf(pending.target) ||
      active.username !== pending.target.username || active.domain !== pending.target.domain ||
      active.managedRevision !== pending.target.managedRevision || ownerOf(settings) !== ownerOf(active) ||
      settings.username !== active.username || settings.domain !== active.domain) return;
  pendingInitial = undefined;
  setFeatures(pending.cfg.features, "provisioning");
  markTransferModes(pending.cfg.transferModes);
  replaceKeys(toKeys(pending.cfg), active);
  setDirectory(pending.cfg.contacts);
  refreshKeys();
  refreshEvery = pending.cfg.refreshSeconds;
}

/** Droits du compte actif : ceux du Compte géré, sinon tout est permis. À appeler à chaque changement de compte. */
export function applyAccountFeatures() {
  markTransferModes(isManaged() ? settings.managedTransfer : "");
  if (!isManaged()) return setFeatures(null);
  try {
    setFeatures(JSON.parse(settings.managedFeatures || "{}") as Partial<FeatureFlags>, "provisioning");
  } catch {
    setFeatures({}, "provisioning");
  }
}

/** Connexion « Compte géré » : renvoie les réglages du compte à activer. */
export async function managedSignIn(identifier: string, password: string, company: string): Promise<Settings> {
  const s = await managedLogin(identifier, password, company, askMfa);
  session = s;
  const cfg = await managedPull(s, 0);
  const next = toSettings({ ...emptySettings(), debug: settings.debug }, cfg, s);
  applyExtras(cfg, next);
  lastSync = Date.now();
  return next;
}

/** Activation par QR (code à usage unique du portail) : renvoie les réglages du compte à activer. */
export async function managedActivateSignIn(qr: ActivationQr): Promise<Settings> {
  const s = await managedActivate(qr);
  session = s;
  // Appareil activé : même si la suite échoue, la session est gardée pour réessayer sans nouveau code
  const cfg = await managedPull(s, 0);
  const next = toSettings({ ...emptySettings(), debug: settings.debug }, cfg, s);
  applyExtras(cfg, next);
  lastSync = Date.now();
  return next;
}

export async function managedEnrollmentSignIn(qr: EnrollmentQr, pair: EnrollmentSession, expectedDevice: string): Promise<Settings> {
  const s = managedEnrollmentSession(qr.server, pair, expectedDevice);
  savePendingEnrollment(qr, s);
  return pendingEnrollmentSettings(qr, s);
}

async function pendingEnrollmentSettings(qr: EnrollmentQr, s: ManagedSession): Promise<Settings> {
  s.onRefresh = () => {
    try { savePendingEnrollment(qr, s); }
    catch (e) {
      clearPendingEnrollment(qr, s.deviceId);
      throw e;
    }
  };
  session = s;
  const cfg = await managedPull(s, 0);
  const next = toSettings({ ...emptySettings(), debug: settings.debug }, cfg, s);
  applyExtras(cfg, next);
  lastSync = Date.now();
  return next;
}

export async function retryPendingEnrollment(qr: EnrollmentQr, expectedDevice: string): Promise<Settings | undefined> {
  const s = readPendingEnrollment(qr, expectedDevice);
  return s ? pendingEnrollmentSettings(qr, s) : undefined;
}
export function finishPendingEnrollment(qr: EnrollmentQr, expectedDevice: string): void {
  if (session?.api === qr.server + '/api/v1' && session.deviceId === expectedDevice) {
    session.onRefresh = undefined;
  }
  clearPendingEnrollment(qr, expectedDevice);
}

/** Session perdue (appareil révoqué, compte suspendu, jeton expiré) : on coupe et on demande de se reconnecter. */
async function sessionLost() {
  if (isManaged()) clearPendingEnrollment(sessionFor(settings));
  session = undefined;
  setSettings({ ...settings, password: "", managedRefresh: "" });
  saveSettings(settings);
  await phone.disconnect();
  // Plus rien de ce compte ne reste affiché : touches et annuaire venaient du serveur
  // (ils reviennent avec la configuration à la prochaine autorisation)
  replaceKeys([]);
  setDirectory([]);
  refreshKeys();
  renderIdentity();
  toast("Cet appareil a été retiré du Compte géré, ou ton accès a expiré : scanne de nouveau le QR pour te reconnecter", 10000);
}

/** Recharge la configuration du Compte géré. Renvoie true si quelque chose a changé. */
export function managedSync(manual: boolean): Promise<boolean> {
  if (!isManaged() || !settings.managedRefresh) return Promise.resolve(false);
  if (running && runningSettings === settings && runningGeneration === settingsGeneration) return running;
  // A replacement account (even A → B → A) must not inherit an in-flight pull.
  if (running) session = undefined;
  const current = settings;
  const generation = settingsGeneration;
  runningSettings = current;
  runningGeneration = generation;
  const task = (async () => {
    const owner = ownerOf(current);
    const s = sessionFor(current);
    try {
      const cfg = await managedPull(s, current.managedRevision);
      // A previous account's in-flight response must not overwrite the replacement account.
      if (settingsGeneration !== generation || settings !== current || ownerOf(settings) !== owner || settings.managedRefresh !== current.managedRefresh && settings.managedRefresh !== s.refreshToken) return false;
      const next = toSettings(settings, cfg, s);
      const sipChanged = sipFields.some((k) => next[k] !== settings[k]);
      const changed = cfg.revision !== settings.managedRevision || sipChanged;
      setSettings(next);
      saveSettings(settings);
      applyExtras(cfg);
      phone.setBlfTargets(allBlfTargets());
      renderKeysParking();
      lastSync = Date.now();
      if (changed) {
        fillForm(settings);
        renderIdentity();
      }
      // SIP transport changes need an explicit restart; connecting here can race call admission.
      if (sipChanged) toast("Configuration SIP mise à jour — redémarre l'application après tes appels", 8000);
      if (manual) toast(changed ? "Configuration mise à jour" : "Configuration déjà à jour");
      return changed;
    } catch (e) {
      if (settingsGeneration !== generation || runningSettings !== current || runningGeneration !== generation) return false;
      // Le jeton de rafraîchissement a pu changer avant l'erreur : il faut garder le nouveau
      if (settings === current && ownerOf(settings) === owner && settings.managedRefresh === current.managedRefresh && s.refreshToken !== settings.managedRefresh) {
        setSettings({ ...settings, managedRefresh: s.refreshToken });
        saveSettings(settings);
      }
      if (e instanceof ManagedError && e.sessionLost && runningSettings === current && runningGeneration === generation &&
          settingsGeneration === generation + (settings === current ? 0 : 1) && session === s && ownerOf(settings) === owner &&
          (settings === current || settings.managedRefresh === s.refreshToken && s.refreshToken !== current.managedRefresh) &&
          (settings.managedRefresh === current.managedRefresh || settings.managedRefresh === s.refreshToken)) await sessionLost();
      else if (manual) toast((e as Error).message, 6000);
      return false;
    } finally {
      if (runningSettings === current && runningGeneration === generation) {
        running = undefined;
        runningSettings = undefined;
        runningGeneration = undefined;
      }
    }
  })();
  running = task;
  return task;
}

/** Déconnexion d'un compte géré : prévenir le serveur (au mieux) */
export async function managedSignOut(s: Settings) {
  if (!isManaged(s) || !s.managedRefresh) return;
  const owner = sessionFor(s);
  try { await managedLogout(owner); } finally { clearPendingEnrollment(owner); }
  session = undefined;
}

export function initManaged() {
  applyAccountFeatures();
  // Synchronisation régulière tant que l'app est ouverte (fréquence fixée par le serveur)
  window.setInterval(() => {
    if (isManaged() && !document.hidden && Date.now() - lastSync >= refreshEvery * 1000) void managedSync(false);
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isManaged() && Date.now() - lastSync >= 60000) void managedSync(false);
  });
}
