// Point d'entrée de l'app (index.html).
//
// Les secrets des comptes (mot de passe SIP, jetons) sont chargés depuis le coffre du système
// AVANT tout le reste : data/settings.ts lit les réglages de façon synchrone dès le chargement
// de src/app/state.ts. Voir src/platform/secret-vault.ts (iOS, Android, PWA ; Electron a déjà
// son propre coffre). Le démarrage proprement dit est dans src/app-start.ts.

import "./styles/index.css";
import { initSecretVault } from "./platform/secret-vault";

void initSecretVault().finally(() => import("./app-start"));
