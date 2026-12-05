// Liste des modules de l'app, dans l'ordre de démarrage.
//
// L'ordre est celui de l'ancien main.ts : ne pas le changer sans vérifier les dépendances
// entre écrans (par exemple, l'écran d'appel doit exister avant le transfert).
//
// Base (pas de `feature`) : toujours là.
// Activables (`feature`) : retirés quand le droit correspondant est coupé.
// Pas encore de module : mms, cdr, queueReports (fonctions à venir) ;
// incomingCalls / outgoingCalls (font partie de la base pour l'instant).

import { initConnection } from "../app/connection";
import { initAudioOutput } from "../ui/call/audio-output";
import { initRecording } from "../ui/call/recording";
import { initCallScreen } from "../ui/call/screen";
import { initTransfer } from "../ui/call/transfer";
import { initClickToCall } from "../ui/click-to-call";
import { initContacts } from "../ui/contacts";
import { initKeys } from "../ui/keys";
import { initDiagnostics } from "../ui/diagnostics";
import { initDialer } from "../ui/dialer";
import { initHistory } from "../ui/history";
import { initContactImport } from "../ui/import-contacts";
import { initNavigation } from "../ui/navigation";
import { initParking } from "../ui/parking";
import { initAccountCard } from "../ui/settings/account-card";
import { initCallPreferences } from "../ui/settings/call-preferences";
import { initSettingsExtras } from "../ui/settings/extras";
import { initLoginForm } from "../ui/settings/login";
import { initManualForm } from "../ui/settings/manual";
import { initSettingsPanels } from "../ui/settings/panels";
import { initProfile } from "../ui/settings/profile";
import { initManaged } from "../ui/settings/managed";
import { initProvisioning } from "../ui/settings/provisioning";
import { initUpdates } from "../ui/settings/updates";
import { initVoicemail } from "../ui/voicemail";
import { initWebPush } from "../ui/webpush";
import type { AppModule } from "./registry";

export const MODULES: readonly AppModule[] = [
  // ── Base ──
  { id: "navigation", init: initNavigation },
  { id: "dialer", init: initDialer },
  { id: "connection", init: initConnection },
  { id: "call-screen", init: initCallScreen },

  // ── Activables ──
  { id: "transfer", feature: "transfer", init: initTransfer, callUi: ["#btn-transfer", "#transfer-panel"] },
  // La conférence est gérée par l'écran d'appel ; le module ne possède que son bouton
  { id: "conference", feature: "conference", callUi: ["#btn-conference"] },

  // ── Base ──
  { id: "audio-output", init: initAudioOutput },
  // Historique des appels : droit « cdr » du serveur (onglet Historique)
  { id: "history", feature: "cdr", init: initHistory, views: ["history"] },
  { id: "settings-extras", init: initSettingsExtras },

  // ── Activables ──
  { id: "contacts", feature: "contacts", init: initContacts, views: ["contacts"] },
  { id: "parking", feature: "parking", init: initParking, ui: ["#park-btn", "#park-pop"], callUi: ["#btn-park"] },
  // Boîte vocale : toujours disponible, comme les appels (relève du PBX, *97) ;
  // seul son numéro vient du serveur (voicemail.number). Voir tests/parking-regressions.mjs
  { id: "voicemail", init: initVoicemail, ui: ["#vm-btn"] },

  // ── Base ──
  { id: "diagnostics", init: initDiagnostics },
  { id: "webpush", init: initWebPush },
  { id: "settings-panels", init: initSettingsPanels },
  { id: "login", init: initLoginForm },
  { id: "manual", init: initManualForm },
  { id: "profile", init: initProfile },
  { id: "account-card", init: initAccountCard },
  { id: "call-preferences", init: initCallPreferences },
  { id: "provisioning", init: initProvisioning },
  { id: "managed", init: initManaged },

  // ── Activable ──
  // Le bouton « Enregistrer » a été retiré ; seul le voyant REC lui appartient
  { id: "recording", feature: "recording", init: initRecording, callUi: ["#rec-indicator"] },

  // ── Base ──
  { id: "click-to-call", init: initClickToCall },
  // Import vCard / CSV : le bouton est dans la vue Contacts, il disparaît avec elle
  { id: "contact-import", init: initContactImport },
  { id: "updates", init: initUpdates },

  // ── Activables sans code propre pour l'instant ──
  // SMS : l'onglet « À venir » disparaît si le droit est coupé
  { id: "sms", feature: "sms", views: ["sms"] },
  // Touches programmables à droite du clavier (voyants BLF, numéros abrégés, parking, codes *)
  { id: "keys", feature: "blf", init: initKeys, ui: ["#keys-pane", "#keys-strip", "#keys-seg", "#pref-keys-row"] },
];
