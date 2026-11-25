import "./styles/index.css";
import { connect, initConnection } from "./app/connection";
import { hasProvisioning, setupNative } from "./app/native";
import { phone, settings } from "./app/state";
import { APP_VERSION } from "./config/version";
import { isComplete } from "./data/settings";
import { capacitor, desktop, isNative, platform } from "./platform/runtime";
import { applyContentSecurityPolicy } from "./platform/security";
import { nativeLastCrash } from "./platform/wake";
import { initCrashReporting, recordCrash } from "./services/crash";
import { unlockAudio } from "./services/tones";
import { listenWebCallPush } from "./services/webpush";
import { initAudioOutput } from "./ui/call/audio-output";
import { initRecording } from "./ui/call/recording";
import { initCallScreen } from "./ui/call/screen";
import { initTransfer } from "./ui/call/transfer";
import { handleDialLink, initClickToCall } from "./ui/click-to-call";
import { initContacts } from "./ui/contacts";
import { initDiagnostics } from "./ui/diagnostics";
import { initDialer } from "./ui/dialer";
import { $ } from "./ui/dom";
import { initHistory, renderHistory } from "./ui/history";
import { renderIdentity } from "./ui/identity";
import { initContactImport } from "./ui/import-contacts";
import { initNavigation, showView } from "./ui/navigation";
import { allBlfTargets, initParking } from "./ui/parking";
import { initAccountCard } from "./ui/settings/account-card";
import { renderLine } from "./ui/settings/line";
import { initLoginForm } from "./ui/settings/login";
import { fillForm, initManualForm } from "./ui/settings/manual";
import { initSettingsPanels } from "./ui/settings/panels";
import { initSettingsExtras } from "./ui/settings/extras";
import { applyLang, applyTheme, initPreferences } from "./ui/settings/preferences";
import { initProfile } from "./ui/settings/profile";
import { handleProvisioningInput, initProvisioning, refreshRemoteConfig } from "./ui/settings/provisioning";
import { initUpdates } from "./ui/settings/updates";
import { initTitlebar } from "./ui/titlebar";
import { initVoicemail } from "./ui/voicemail";
import { initWebPush, onWebCallPush, renderWebPushButton } from "./ui/webpush";

applyContentSecurityPolicy();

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

initNavigation();
initDialer();
initConnection();
initCallScreen();
initTransfer();
initAudioOutput();
initHistory();
initSettingsExtras();
initContacts();
initParking();
initVoicemail();
initDiagnostics();
initWebPush();
initSettingsPanels();
initLoginForm();
initManualForm();
initProfile();
initAccountCard();
initProvisioning();
initRecording();
initClickToCall();
initContactImport();
initUpdates();

applyTheme();
applyLang();
renderLine();

window.addEventListener("beforeunload", () => void phone.disconnect());
void start();

async function start() {
  fillForm(settings);
  renderIdentity();
  renderHistory();
  $("#app-info").textContent = `Version ${APP_VERSION} · ${
    desktop ? `app de bureau ${desktop.platform}` : isNative ? `app ${capacitor?.getPlatform?.()}` : "web / PWA"
  }`;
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
