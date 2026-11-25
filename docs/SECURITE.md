# Sécurité — Bz Direct

## Déjà en place dans l'app

| Protection | Détail |
|---|---|
| Appels chiffrés | Signalisation en WSS (TLS), voix en DTLS-SRTP |
| Politique de sécurité du contenu (CSP) | `src/security.ts` : seuls les scripts de l'app peuvent s'exécuter ; connexions réseau limitées à HTTPS et WSS. Appliquée sur le web, la PWA, l'app de bureau et l'iPhone (pas sur Android, où Capacitor insère son propre script). |
| Mot de passe chiffré (Windows / Mac) | Mot de passe SIP, HA1 et jeton push chiffrés par le coffre du système (DPAPI sous Windows, Trousseau sous macOS) via `safeStorage` d'Electron. Les anciens comptes en clair sont chiffrés automatiquement au premier lancement. |
| App de bureau isolée | `contextIsolation`, `sandbox`, pont minimal (`preload.cjs`), liens externes ouverts dans le navigateur |
| Passerelle push | Jetons comparés à temps constant, limites de débit, abonnements web en HTTPS seulement |
| Provisioning | HTTPS obligatoire |


FreePBX : utiliser le module **Pare-feu** et le « Responsive Firewall » au lieu de ce script.

## Reste à faire avant un déploiement public

1. **En-tête CSP côté serveur web**
2. **Stockage sécurisé sur iPhone / Android** (Keychain / Keystore) : nécessite un module Capacitor (ex. `@capacitor-community/secure-storage` ou `capacitor-secure-storage-plugin`) à installer avec `npm install`. Sur le web, le mot de passe reste dans le stockage du navigateur : préférer un compte provisionné avec **HA1**.
3. **Liens de provisioning à usage unique** (jeton qui expire) au lieu de codes QR contenant le mot de passe.
4. **Signature du code** : certificat de signature Windows (évite l'avertissement SmartScreen), notarisation Apple pour Mac, signatures App Store / Play.
5. **Audit des dépendances** : `npm audit` sur le PC (et `npm audit` dans `push-gateway`).
6. **Légal (Québec / Canada)** : informer l'interlocuteur des enregistrements ; politique de confidentialité (Loi 25, exigée aussi par les magasins) pour les rapports de plantage, l'historique et les enregistrements ; durée de conservation.
7. **Test d'intrusion** indépendant avant un déploiement à grande échelle.
