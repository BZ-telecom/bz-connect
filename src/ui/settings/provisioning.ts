import { isManaged, managedActivateSignIn, managedSync } from "./managed";
import { parseActivationQr, type ActivationQr } from "../../services/managed";
import { activate } from "../../app/accounts";
import { connect } from "../../app/connection";
import { wake } from "../../app/native";
import { addingAccount, phone, setAddingAccount, setSettings, settings } from "../../app/state";
import { setDirectory } from "../../data/contacts";
import { emptySettings, isComplete, saveSettings, type Settings } from "../../data/settings";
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
  let next: Settings;
  try {
    toast("Activation du compte…", 15000);
    next = await managedActivateSignIn(qr);
  } catch (e) {
    toast((e as Error).message, 8000);
    return;
  }
  setAddingAccount(isComplete(settings));
  await activate(next, "Compte géré activé");
}

/** Traite un texte lu (QR, lien, saisie). */
export async function handleProvisioningInput(raw: string) {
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
  try {
    const cfg = await fetchConfig(url);
    if (cfg.directory) {
      setDirectory(cfg.directory);
      phone.setBlfTargets(allBlfTargets());
    }
    const next: Settings = {
      ...settings,
      // Parking : la liste du provisioning si elle est donnée, sinon les valeurs par défaut (70, 71-78)
      parkNumber: emptySettings().parkNumber,
      parkSlots: emptySettings().parkSlots,
      ...cfg.settings,
      locked: cfg.locked,
      provisioningUrl: url,
    };
    const changed = JSON.stringify(next) !== JSON.stringify(settings);
    if (changed) {
      setSettings(next);
      saveSettings(settings);
      fillForm(settings);
      renderIdentity();
      void wake?.registerDevice(true);
    }
    if (manual) toast(changed ? "Configuration mise à jour" : "Configuration déjà à jour");
    return changed;
  } catch (e) {
    // Hors ligne ou serveur indisponible : on garde la dernière configuration connue
    if (manual) toast((e as Error).message, 6000);
    return false;
  }
}

// Lecture d'un QR avec la caméra
let scanAbort: AbortController | undefined;

export function initProvisioning() {
  $("#refresh-prov").addEventListener("click", async () => {
    if (await refreshRemoteConfig(true)) await connect();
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
