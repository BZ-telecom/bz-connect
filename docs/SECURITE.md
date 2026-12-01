# Sécurité — BZ Connect

## Déjà en place dans l'app

| Protection | Détail |
|---|---|
| Appels chiffrés | Signalisation en WSS (TLS), voix en DTLS-SRTP (WebRTC). En SIP classique (UDP, app de bureau), la signalisation et la voix ne sont pas chiffrées : à réserver aux réseaux de confiance ou derrière un SBC. |
| Politique de sécurité du contenu (CSP) | `src/platform/security.ts` : seuls les scripts de l'app peuvent s'exécuter ; connexions réseau limitées à HTTPS et WSS. Appliquée par le code sur le web, la PWA et l'iPhone (pas sur Android, où Capacitor insère son propre script). |
| CSP en en-tête HTTP (app de bureau) | `electron/main.cjs` envoie la même politique en en-tête sur les pages `app://`, avant même le chargement du JavaScript, plus `frame-ancestors 'none'` et `X-Content-Type-Options: nosniff`. Les deux listes sont à garder identiques. |
| Mot de passe chiffré (Windows / Mac) | Mot de passe SIP, HA1, jeton push et jeton du Compte géré chiffrés par le coffre du système (DPAPI sous Windows, Trousseau sous macOS) via `safeStorage` d'Electron. Les anciens comptes en clair sont chiffrés automatiquement au premier lancement. |
| App de bureau isolée | `contextIsolation`, `sandbox`, pont minimal (`preload.cjs`), liens externes ouverts dans le navigateur. Les appels au serveur du Compte géré passent par le processus principal : HTTPS et chemins `/api/v1/` seulement. |
| Compte géré | Code d'activation à usage unique (QR du portail), jetons à rotation, mot de passe SIP jamais lu dans le XML, réponses XML vérifiées (locataire, utilisateur, appareil, révision). |
| Passerelle push | Jetons comparés à temps constant, limites de débit, abonnements web en HTTPS seulement |
| Provisioning | HTTPS obligatoire, confirmation avant d'appliquer une configuration venue d'un QR ou d'un lien |

FreePBX : utiliser le module **Pare-feu** et le « Responsive Firewall ».

## En-tête CSP sur le serveur web (PWA)

À ajouter sur le serveur qui héberge la version web. Même politique que l'app.

Apache (`.htaccess` ou VirtualHost, module `headers` actif) :

```apache
<FilesMatch "\.html$">
  Header always set Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; font-src 'self' data:; connect-src 'self' https: wss:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  Header always set X-Content-Type-Options "nosniff"
</FilesMatch>
```

nginx :

```nginx
location ~* \.html$ {
  add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; font-src 'self' data:; connect-src 'self' https: wss:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" always;
  add_header X-Content-Type-Options "nosniff" always;
}
```

## Reste à faire avant un déploiement public

1. **En-tête CSP côté serveur web** : voir ci-dessus (l'app de bureau l'a déjà).
2. **Stockage sécurisé sur iPhone / Android** (Keychain / Keystore) : nécessite un module Capacitor (ex. `@capacitor-community/secure-storage`) à installer avec `npm install`. Sur le web, le mot de passe reste dans le stockage du navigateur : préférer un compte provisionné avec **HA1**, ou le Compte géré.
3. **Liens de provisioning à usage unique** (jeton qui expire) au lieu de codes QR contenant le mot de passe. Le QR d'activation du Compte géré respecte déjà ce principe.
4. **Signature du code** : certificat de signature Windows (évite l'avertissement SmartScreen), notarisation Apple pour Mac, signatures App Store / Play.
5. **Audit des dépendances** : `npm audit` à la racine et dans `push-gateway`.
6. **Légal (Québec / Canada)** : informer l'interlocuteur des enregistrements ; politique de confidentialité (Loi 25, exigée aussi par les magasins) pour les rapports de plantage, l'historique et les enregistrements ; durée de conservation.
7. **Test d'intrusion** indépendant avant un déploiement à grande échelle.
