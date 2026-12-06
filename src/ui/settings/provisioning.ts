import { isManaged, managedActivateSignIn, managedEnrollmentSignIn, retryPendingEnrollment, finishPendingEnrollment, managedSync } from "./managed";
import { EnrollmentRequest, parseEnrollmentQr, type EnrollmentQr } from "../../services/enrollment-v2";
import { deviceId, deviceMeta, ManagedError } from "../../services/managed";
import { readPendingEnrollment, preflightPendingEnrollment } from "../../services/enrollment-recovery";
import { desktop } from "../../platform/runtime";
import { parseActivationQr, type ActivationQr } from "../../services/managed";
import { activate } from "../../app/accounts";
import { connect } from "../../app/connection";
import { wake } from "../../app/native";
import { addingAccount, phone, setAddingAccount, setSettings, settings, settingsGeneration } from "../../app/state";
import { setDirectory } from "../../data/contacts";
import { activeAccountId, applyCallPreferences, emptySettings, isComplete, saveSettings, type Settings } from "../../data/settings";
import {
  classifyInput,
  fetchConfig,
  type ProvisionedConfig,
  type ProvisioningSource,
} from "../../services/provisioning";
import { scanImageFile, scanWithCamera } from "../../services/qr";
import { $, el, sheet, toast } from "../dom";
import { renderIdentity } from "../identity";
import { showView } from "../navigation";
import { allBlfTargets } from "../parking";
import { fillForm, form } from "./manual";
import { showPanel } from "./panels";

/**
 * Applique une configuration venant d'un QR code, d'un lien ou d'une URL saisie.
 * Demande toujours confirmation : un QR code malveillant ne doit pas pouvoir rediriger
 * silencieusement les appels vers un autre serveur.
 */
async function applyProvisioning(source: ProvisioningSource) {
  let cfg: ProvisionedConfig;
  let remoteUrl = "";
  try {
    if (source.kind === "remote") {
      remoteUrl = source.url;
      toast("Téléchargement de la configuration…", 10000);
      cfg = await fetchConfig(source.url);
    } else {
      cfg = source.config;
    }
  } catch (e) {
    toast((e as Error).message, 6000);
    return;
  }

  const s = cfg.settings;
  const details = el("dl", "summary");
  const row = (k: string, v?: string) => {
    if (!v) return;
    details.append(el("dt", undefined, k), el("dd", undefined, v));
  };
  row("Nom", s.displayName);
  row("Extension", s.username);
  row("Serveur", s.domain);
  if (s.transport === "udp") row("Serveur SIP", s.sipServer || s.domain);
  else row("WebSocket", s.wssUrl);
  if (remoteUrl) row("Source", new URL(remoteUrl).host);
  row("Mot de passe", s.password || s.ha1 ? "inclus" : "à saisir");
  if (cfg.locked) row("Gestion", "par le fournisseur (non modifiable)");

  const ok = await sheet({ title: "Configurer ce compte ?", body: details, ok: "Configurer" });
  if (!ok) return;
  setAddingAccount(isComplete(settings)); // un compte déjà identique est simplement mis à jour

  const next: Settings = {
    ...emptySettings(),
    debug: settings.debug,
    ...s,
    locked: cfg.locked,
    provisioningUrl: remoteUrl,
  };
  if (cfg.directory) {
    setDirectory(cfg.directory);
    phone.setBlfTargets(allBlfTargets());
  }

  if (!next.password && !next.ha1) {
    // Compte importé sans secret : on pré-remplit la configuration manuelle
    await phone.disconnect();
    setSettings({ ...next, locked: false });
    saveSettings(settings, { asNew: addingAccount });
    setAddingAccount(false);
    fillForm(settings);
    renderIdentity();
    showView("settings");
    showPanel("manual");
    (form.elements.namedItem("password") as HTMLInputElement).focus();
    toast("Compte importé — saisis le mot de passe pour te connecter", 6000);
    return;
  }
  await activate(next, "Compte configuré");
}

/** QR d'activation du Compte géré (portail BZ Connect) : confirmation, activation, connexion. */
async function applyActivation(qr: ActivationQr) {
  const details = el("dl", "summary");
  const row = (k: string, v?: string) => v && details.append(el("dt", undefined, k), el("dd", undefined, v));
  row("Type", "Compte géré");
  row("Courriel", qr.email);
  row("Serveur", qr.host);
  const ok = await sheet({ title: "Activer ce Compte géré ?", body: details, ok: "Activer" });
  if (!ok) return;
  // Même fenêtre que le QR permanent : activation en cours (cercle) → réussite ou échec
  await showManagedActivation("Vérification du code", async (progress) => {
    const next = await managedActivateSignIn(qr);
    setAddingAccount(isComplete(settings));
    progress.step("Connexion au PBX");
    if (!await activate(next, "Compte géré activé"))
      throw new Error("Compte autorisé, mais la connexion SIP a échoué. Vérifie le poste puis scanne le QR de nouveau.");
    return next.displayName || next.username;
  });
}

async function applyEnrollment(qr: EnrollmentQr) {
  const id = deviceId(); // identifiant fixe de cette installation, quel que soit le compte
  if (readPendingEnrollment(qr, id)) {
    if (phone.allCalls.length) { toast("Termine l'appel en cours avant de réessayer"); return; }
    const body = el("p", "summary", "Cet appareil est déjà autorisé. Réessayer la configuration sans nouvelle demande ni courriel ?");
    if (!await sheet({title: "Reprendre le Compte géré", body, ok: "Réessayer"})) return;
    await showManagedActivation("Téléchargement de la configuration", async (progress) => {
      try {
        const next = await retryPendingEnrollment(qr, id);
        if (!next) throw new Error("Session de confirmation indisponible");
        setAddingAccount(isComplete(settings));
        progress.step("Connexion au PBX");
        if (!await activate(next, "Compte géré activé")) throw new Error("Appareil autorisé, mais la connexion SIP a échoué. Réessaie avec le même QR.");
        finishPendingEnrollment(qr, id);
        return next.displayName || next.username;
      } catch (e) {
        if (e instanceof ManagedError && e.sessionLost) finishPendingEnrollment(qr, id);
        throw e;
      }
    });
    return;
  }
  const details = el("dl", "summary");
  details.append(el("dt", undefined, "Serveur"), el("dd", undefined, qr.server),
    el("dt", undefined, "Confirmation"), el("dd", undefined, "Un courriel sera envoyé à l'adresse du compte après ta demande. Aucun mot de passe SIP dans ce QR."));
  if (!await sheet({title: "Demander l'accès à ce Compte géré ?", body: details, ok: "Demander la confirmation"})) return;
  if (phone.allCalls.length) { toast("Termine l'appel en cours avant de demander un appareil"); return; }
  try { preflightPendingEnrollment(); }
  catch (e) { toast((e as Error).message + ". Aucune demande envoyée; rétablis le coffre et le stockage avant de réessayer.", 8000); return; }
  // Electron uses the existing bounded, HTTPS-only managed-fetch bridge.
  const managedFetch = desktop?.managedFetch;
  const transport: typeof fetch = managedFetch ? async (url, init) => {
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const r = await managedFetch(String(url), {method: "POST", headers: {Accept: "application/json", "Content-Type": "application/json"}, body: String(init?.body ?? ""), redirect: init?.redirect});
    if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (r.url !== String(url) || r.contentType?.split(";")[0].trim().toLowerCase() !== "application/json") throw new Error(`Réponse de confirmation refusée (HTTP ${r.status}, ${r.contentType || "sans type"})`);
    const response = new Response(r.body, {status: r.status, headers: {"content-type": r.contentType}});
    Object.defineProperty(response, "url", {value: r.url});
    return response;
  } : fetch.bind(window);
  let commitStarted = false;
  // Fenêtre d'activation : attente du courriel → activation en cours (cercle) → réussite ou échec
  const progress = enrollmentProgress();
  const request = new EnrollmentRequest(qr, id, async (pair) => {
    progress.step("Téléchargement de la configuration");
    const next = await managedEnrollmentSignIn(qr, pair, id);
    setAddingAccount(isComplete(settings));
    progress.step("Connexion au PBX");
    if (!await activate(next, "Compte géré activé"))
      throw new Error("Appareil autorisé, mais la connexion SIP a échoué. Scanne le QR de nouveau après vérification du poste.");
    finishPendingEnrollment(qr, id);
  }, transport, () => {
    // Courriel confirmé : la demande ne peut plus être annulée, la fenêtre montre l'activation
    commitStarted = true;
    progress.running();
  });
  // Plateforme, nom, version et fonctions prises en charge par cette version de l'app
  request.metadata = deviceMeta(true);
  try {
    await request.start();
  } catch (e) {
    // Le détail (code HTTP, code du serveur) aide le support ; il est aussi gardé dans le journal d'activité
    toast(`Demande de confirmation refusée : ${(e as Error).message}`, 10000);
    return;
  }
  if (request.status !== "pending") return;
  // Attente du courriel : consigne, identifiant sur toute la largeur, état d'attente
  const waiting = el("p", "enroll-waiting");
  waiting.innerHTML = MAIL_ICON;
  waiting.append(el("span", undefined, "En attente de confirmation par courriel (10 minutes maximum)."));
  progress.wait.append(el("p", "enroll-lead", "Compare cet identifiant avec celui du courriel avant de confirmer :"),
    el("code", "enroll-id", request.requestId), waiting);
  let open = true;
  const dialog = sheet({title: "Confirmation par courriel", body: progress.root, ok: "Annuler la demande", cancel: false}).then(() => {
    open = false;
    if (!commitStarted) request.cancel();
  });
  let failed = false;
  const claimOutcomeUncertain = () => request.status === "claiming";
  const claimValidated = () => request.status === "activating";
  while (open && request.status === "pending") {
    await new Promise((resolve) => window.setTimeout(resolve, 3000));
    if (!open) break;
    // Never consume the one-use claim while SIP cannot switch accounts.
    if (phone.allCalls.length) continue;
    try { await request.poll(); } catch (e) {
      if (e instanceof ManagedError && e.sessionLost) finishPendingEnrollment(qr, id);
      const message = readPendingEnrollment(qr, id)
        ? "Appareil autorisé, mais configuration indisponible. Scanne le même QR pour réessayer sans nouveau courriel."
        : claimValidated()
          ? "Appareil autorisé, mais session non enregistrée. Demande une nouvelle confirmation par courriel sur ce même appareil; ne réessaie pas l'ancienne session."
          : claimOutcomeUncertain()
            // Courriel confirmé, mais la récupération de la session a échoué : le serveur a peut-être
            // déjà utilisé la confirmation. On ne réessaie pas en silence : nouveau scan, nouveau courriel.
            ? `Courriel confirmé, mais la connexion n'a pas pu être finalisée. Scanne le même QR pour recevoir un nouveau courriel. Détail : ${(e as Error).message}`
            : `Confirmation refusée ou expirée : ${(e as Error).message}`;
      // Après la confirmation, l'échec reste affiché dans la fenêtre (avec le détail) jusqu'à « Fermer »
      if (open && commitStarted) {
        progress.failed(message);
        failed = true;
      } else if (open) toast(message, 12000);
      break;
    }
  }
  if (open && !failed && (request.status as string) === "claimed") {
    progress.done(settings.displayName || settings.username);
    await new Promise((resolve) => window.setTimeout(resolve, 2000));
  }
  if (open && !failed) {
    const button = $<HTMLButtonElement>("#sheet-ok");
    button.disabled = false;
    button.click();
  }
  await dialog;
}

/** Traite un texte lu (QR, lien, saisie). */
export async function handleProvisioningInput(raw: string) {
  try {
    const enrollment = parseEnrollmentQr(raw);
    if (enrollment) return await applyEnrollment(enrollment);
  } catch (e) {
    toast((e as Error).message, 6000);
    return;
  }
  // QR d'activation du Compte géré (avant les autres formats : c'est aussi du JSON)
  try {
    const qr = parseActivationQr(raw);
    if (qr) return await applyActivation(qr);
  } catch (e) {
    toast((e as Error).message, 6000);
    return;
  }
  let source: ProvisioningSource | undefined;
  try {
    source = classifyInput(raw);
  } catch (e) {
    toast((e as Error).message, 6000);
    return;
  }
  if (!source) {
    toast("Ce code ne contient pas de configuration reconnue", 5000);
    return;
  }
  await applyProvisioning(source);
}

/** Recharge la configuration distante (au démarrage ou à la demande), comme Linphone. */
export async function refreshRemoteConfig(manual: boolean): Promise<boolean> {
  if (isManaged()) return managedSync(manual);
  const url = settings.provisioningUrl;
  if (!url) return false;
  const owner = settings;
  const ownerId = activeAccountId();
  const ownerGeneration = settingsGeneration;
  const stillOwner = () => settings === owner && settingsGeneration === ownerGeneration && activeAccountId() === ownerId && !isManaged() && settings.provisioningUrl === url;
  try {
    const cfg = await fetchConfig(url);
    // No directory, settings, persistence, UI or wake side effect may use a stale response.
    if (!stillOwner()) return false;
    if (cfg.directory) {
      setDirectory(cfg.directory);
    }
    const next: Settings = applyCallPreferences({
      ...settings,
      // Parking : la liste du provisioning si elle est donnée, sinon les valeurs par défaut (70, 71-72)
      parkNumber: emptySettings().parkNumber,
      parkSlots: emptySettings().parkSlots,
      ...cfg.settings,
      locked: cfg.locked,
      provisioningUrl: url,
    });
    const changed = JSON.stringify(next) !== JSON.stringify(settings);
    if (changed) {
      setSettings(next);
      phone.setBlfTargets(allBlfTargets());
      saveSettings(settings);
      fillForm(settings);
      renderIdentity();
      void wake?.registerDevice(true);
    } else if (cfg.directory) {
      phone.setBlfTargets(allBlfTargets());
    }
    if (manual) toast(changed ? "Configuration mise à jour" : "Configuration déjà à jour");
    return changed;
  } catch (e) {
    // Hors ligne ou serveur indisponible : on garde la dernière configuration connue
    if (manual && stillOwner()) toast((e as Error).message, 6000);
    return false;
  }
}

// Lecture d'un QR avec la caméra
let scanAbort: AbortController | undefined;

export function initProvisioning() {
  $("#refresh-prov").addEventListener("click", async () => {
    const managed = isManaged();
    const ownerId = activeAccountId();
    const ownerGeneration = settingsGeneration;
    const changed = await refreshRemoteConfig(true);
    if (changed && !managed && !isManaged() && activeAccountId() === ownerId && settingsGeneration === ownerGeneration + 1 && !phone.allCalls.length) await connect();
  });

  // Saisie / collage d'un lien
  $("#prov-url-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $<HTMLInputElement>("#prov-url");
    const v = input.value.trim();
    if (!v) return;
    void handleProvisioningInput(v).then(() => (input.value = ""));
  });

  $("#scan-qr").addEventListener("click", async () => {
    const overlay = $("#qr-scanner");
    overlay.hidden = false;
    scanAbort = new AbortController();
    try {
      const text = await scanWithCamera($<HTMLVideoElement>("#qr-video"), scanAbort.signal);
      overlay.hidden = true;
      if (navigator.vibrate) navigator.vibrate(60);
      await handleProvisioningInput(text);
    } catch (e) {
      overlay.hidden = true;
      if ((e as Error).name !== "AbortError") toast((e as Error).message, 6000);
    }
  });

  $("#qr-cancel").addEventListener("click", () => scanAbort?.abort());

  // Lecture d'un QR dans une image (ordinateur sans caméra, capture d'écran reçue par courriel…)
  $<HTMLInputElement>("#qr-file").addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      await handleProvisioningInput(await scanImageFile(file));
    } catch (err) {
      toast((err as Error).message, 6000);
    }
  });
}

/**
 * Contenu de la fenêtre de confirmation par courriel, en quatre états :
 * attente (identifiant + « Annuler la demande »), activation en cours (cercle, étape, aucun bouton),
 * réussite (coche, fermeture automatique) et échec (message, détail technique, « Fermer »).
 * Couleurs : variables des deux thèmes (sheets.css, .enroll-*).
 */
function enrollmentProgress() {
  const root = el("div", "enroll");
  const wait = el("div", "enroll-wait");
  const state = el("div", "enroll-state");
  state.hidden = true;
  const icon = el("div", "enroll-icon");
  const title = el("h4", "enroll-title");
  const step = el("p", "enroll-step");
  const note = el("p", "enroll-note");
  state.setAttribute("role", "status");
  state.setAttribute("aria-live", "polite");
  state.append(icon, title, step, note);
  root.append(wait, state);
  const ok = () => $<HTMLButtonElement>("#sheet-ok");
  const show = (kind: "running" | "done" | "failed", heading: string, text: string, hint: string) => {
    $("#sheet-title").textContent = kind === "running" ? "Activation" : kind === "done" ? "Compte géré" : "Activation";
    wait.hidden = true;
    state.hidden = false;
    state.dataset.state = kind;
    icon.innerHTML = kind === "running" ? "" : kind === "done"
      ? '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
      : '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
    title.textContent = heading;
    step.textContent = text;
    note.textContent = hint;
    note.hidden = !hint;
  };
  return {
    root,
    wait,
    running() {
      show("running", "Activation en cours…", "Récupération de la session", "Ne ferme pas l'application.");
      ok().hidden = true; // plus d'annulation possible : le serveur a peut-être déjà utilisé la confirmation
    },
    step(text: string) {
      if (state.dataset.state === "running") step.textContent = text;
    },
    done(who: string) {
      show("done", "Compte activé", who, "");
    },
    failed(message: string) {
      // « … Détail : XYZ » : le détail technique va sur sa propre ligne, en petit
      const [main, detail = ""] = message.split(/\s*Détail\s*:\s*/);
      show("failed", "Activation non terminée", main, detail ? `Détail : ${detail}` : "");
      const button = ok();
      button.hidden = false;
      button.disabled = false;
      button.textContent = "Fermer";
      button.classList.add("btn-close");
    },
  };
}

const MAIL_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';

/**
 * Activation d'un Compte géré sans attente de courriel (QR temporaire, reprise d'une autorisation) :
 * la même fenêtre que le QR permanent, directement à l'état « Activation en cours ».
 * `work` renvoie le nom à afficher en cas de réussite, ou lève une erreur (affichée dans la fenêtre).
 */
async function showManagedActivation(
  firstStep: string,
  work: (progress: ReturnType<typeof enrollmentProgress>) => Promise<string>,
) {
  const progress = enrollmentProgress();
  let open = true;
  const dialog = sheet({ title: "Activation", body: progress.root, ok: "Fermer", cancel: false }).then(() => {
    open = false;
  });
  progress.running();
  progress.step(firstStep);
  try {
    const who = await work(progress);
    if (open) {
      progress.done(who);
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      if (open) $<HTMLButtonElement>("#sheet-ok").click();
    }
  } catch (e) {
    if (open) progress.failed((e as Error).message);
    else toast((e as Error).message, 8000);
  }
  await dialog;
}
