// Démarrage de l'app, lancé par src/main.ts une fois le coffre des secrets chargé.
import { connect } from "./app/connection";
import { hasProvisioning, setupNative } from "./app/native";
import { phone, settings } from "./app/state";
import { APP_VERSION } from "./config/version";
import { isComplete } from "./data/settings";
import { MODULES } from "./modules/index";
import { startModules } from "./modules/registry";
import { capacitor, desktop, isNative, platform } from "./platform/runtime";
import { applyContentSecurityPolicy } from "./platform/security";
import { nativeLastCrash } from "./platform/wake";
import { initActivityLog, logActivity } from "./services/activity";
import { initCrashReporting, recordCrash } from "./services/crash";
import { unlockAudio } from "./services/tones";
import { listenWebCallPush } from "./services/webpush";
import { handleDialLink } from "./ui/click-to-call";
import { $, toast } from "./ui/dom";
import { renderHistory } from "./ui/history";
import { renderIdentity } from "./ui/identity";
import { showView } from "./ui/navigation";
import { allBlfTargets } from "./ui/parking";
import { renderLine } from "./ui/settings/line";
import { fillForm } from "./ui/settings/manual";
import { applyLang, applyTheme, initPreferences } from "./ui/settings/preferences";
import { handleProvisioningInput, refreshRemoteConfig } from "./ui/settings/provisioning";
import { initTitlebar } from "./ui/titlebar";
import { onWebCallPush, renderWebPushButton } from "./ui/webpush";

applyContentSecurityPolicy();
// Journal d'activité (48 h) pour le rapport au support : avant tout le reste, pour tout capter
initActivityLog();
logActivity("info", "app", `BZ Connect ${APP_VERSION}`);

// Coffre des secrets indisponible : mot de passe SIP et jetons gardés sans chiffrement (choix assumé),
// mais signalé une fois par démarrage, dans le journal et à l'écran (voir data/settings.ts)
{
  const g = globalThis as { bzSecretsInClear?: boolean; bzVaultWarn?: () => void };
  let warned = false;
  g.bzVaultWarn = () => {
    if (warned) return;
    warned = true;
    logActivity("warn", "securite", "Coffre des secrets indisponible : mot de passe SIP et jetons gardés sans chiffrement");
    window.setTimeout(
      () => toast("Attention : le coffre sécurisé de cet appareil est indisponible, ton mot de passe est gardé sans chiffrement", 8000),
      3000,
    );
  };
  if (g.bzSecretsInClear) g.bzVaultWarn();
}

// Clé de l'ancien bouton « Se connecter / Déconnecter », remplacé par DND
try {
  localStorage.removeItem("pbxphone.userOffline");
} catch {
  /* stockage indisponible */
}

initTitlebar();
initPreferences();
document.addEventListener("pointerdown", unlockAudio, { once: true });

initCrashReporting(() =>
  isComplete(settings)
    ? {
        pushUrl: settings.pushUrl,
        pushToken: settings.pushToken,
        ext: settings.username,
        domain: settings.domain,
        version: APP_VERSION,
        platform: desktop ? `desktop-${desktop.platform}` : platform,
      }
    : undefined,
);

// Écrans et fonctions : voir src/modules/index.ts (base et modules activables)
startModules(MODULES, { onViewDisabled: () => showView("keypad") });

applyTheme();
applyLang();
renderLine();

window.addEventListener("beforeunload", () => void phone.disconnect());
void start();

/** « Desktop Windows », « Desktop Mac », « Android », « iPhone » ou « Web » */
function platformLabel(): string {
  if (desktop) {
    const os: Record<string, string> = { win32: "Windows", darwin: "Mac", linux: "Linux" };
    return `Desktop ${os[desktop.platform] ?? desktop.platform}`;
  }
  if (isNative) {
    const p = capacitor?.getPlatform?.() ?? "";
    return ({ android: "Android", ios: "iPhone" } as Record<string, string>)[p] ?? p;
  }
  return "Web";
}

async function start() {
  fillForm(settings);
  renderIdentity();
  renderHistory();
  $("#app-info").textContent = `Version ${APP_VERSION} - ${platformLabel()}`;
  phone.setBlfTargets(allBlfTargets());
  listenWebCallPush((p) => void onWebCallPush(p));

  // Les liens ?dial=, ?config= et #prov= sont retirés de l'URL dès la lecture (ils peuvent contenir un secret)
  const startUrl = location.href;
  if (/[?&]dial=/.test(startUrl)) {
    history.replaceState(null, "", location.pathname);
    void handleDialLink(startUrl);
  }
  if (hasProvisioning(startUrl)) {
    history.replaceState(null, "", location.pathname);
    await handleProvisioningInput(startUrl);
  } else if (settings.provisioningUrl) {
    await refreshRemoteConfig(false);
  }

  if (isComplete(settings)) {
    if (phone.regState === "offline") void connect();
  } else {
    showView("settings");
  }

  void setupNative();

  // PWA déjà ouverte : un lien #prov= ne change que l'ancre
  window.addEventListener("hashchange", () => {
    const url = location.href;
    if (!hasProvisioning(url)) return;
    history.replaceState(null, "", location.pathname);
    void handleProvisioningInput(url);
  });

  if ("serviceWorker" in navigator && !isNative && !desktop && location.protocol === "https:") {
    navigator.serviceWorker
      .register("./sw.js")
      .then(() => void renderWebPushButton())
      .catch(() => {});
  }

  // Plantage natif au lancement précédent (Android)
  if (isNative) {
    const last = await nativeLastCrash();
    if (last.crash) recordCrash({ kind: "native", message: last.crash.split("\n")[0], stack: last.crash, at: last.at });
  }
}
