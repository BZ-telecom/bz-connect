import { isComplete } from "../data/settings";
import { WakeManager } from "../platform/wake";
import { handleDialLink, isDialLink } from "../ui/click-to-call";
import { handleProvisioningInput } from "../ui/settings/provisioning";
import { connect, ensureRegistered } from "./connection";
import { phone, settings } from "./state";
import { isNative, platform } from "../platform/runtime";

export let wake: WakeManager | undefined; // réveil par notification push (app native seulement)

/** Lien ouvert depuis l'extérieur (QR scanné avec l'appareil photo, courriel, SMS…). */
export const hasProvisioning = (u: string) => /[#?&](prov|config|url)=|^(bztelecom|linphone)-config:/i.test(u);

export async function setupNative() {
  if (!isNative) return;
  let App: typeof import("@capacitor/app").App;
  try {
    ({ App } = await import("@capacitor/app"));
  } catch {
    return; // plugin absent
  }

  // Liens profonds (provisioning)
  App.addListener("appUrlOpen", ({ url }) => {
    if (hasProvisioning(url)) void handleProvisioningInput(url);
    else if (isDialLink(url)) void handleDialLink(url);
  });
  const launch = await App.getLaunchUrl().catch(() => undefined);
  if (launch?.url && hasProvisioning(launch.url)) await handleProvisioningInput(launch.url);
  if (launch?.url && !hasProvisioning(launch.url) && isDialLink(launch.url)) void handleDialLink(launch.url);

  // Avec le réveil par push, l'app se désenregistre en arrière-plan (batterie, contacts
  // SIP fantômes) et se réenregistre au retour ou à l'arrivée d'un push.
  let bgTimer: number | undefined;
  App.addListener("appStateChange", ({ isActive }) => {
    window.clearTimeout(bgTimer);
    if (isActive) {
      if (isComplete(settings) && phone.regState !== "registered" && phone.regState !== "connecting") void connect();
    } else if (wake?.isPushReady()) {
      // Réveil par push opérationnel : inutile (et coûteux en batterie) de rester connecté
      bgTimer = window.setTimeout(() => {
        if (!phone.call && !wake?.hasPending()) void phone.disconnect();
      }, 20000);
    }
  });

  // Réveil par notification push
  wake = new WakeManager({
    phone,
    platform,
    getSettings: () => settings,
    ensureRegistered,
  });
  try {
    await wake.start();
  } catch (e) {
    console.warn("[wake] plugin natif BzCall indisponible", e);
    wake = undefined;
  }
}
