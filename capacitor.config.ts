import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  // À remplacer par ton identifiant (doit correspondre à l'App ID Apple et au package Android)
  appId: "ca.bztelecom.phone",
  appName: "BZ Connect",
  webDir: "dist",
  ios: {
    // Le son continue quand l'écran se verrouille pendant un appel (avec UIBackgroundModes=audio)
    contentInset: "always",
  },
  android: {
    allowMixedContent: false,
  },
  plugins: {
    // Fait passer fetch() par la pile HTTP native : le serveur de provisioning
    // n'a pas besoin d'en-têtes CORS pour l'app iOS/Android (la PWA, elle, en a besoin).
    CapacitorHttp: { enabled: true },
  },
};

export default config;
