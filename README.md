# BZ Télécom — prototype de softphone pour FreePBX

Softphone **WebRTC** (SIP.js + TypeScript + Vite) qui s'enregistre sur une extension
FreePBX. Le même code tourne :

- dans le **navigateur**, installable en **PWA** sur Windows, Mac, Android et iOS ;
- en **app iOS / Android** via **Capacitor**, pour viser l'App Store et le Play Store.

## Fonctions du prototype

- Enregistrement SIP en WSS, reconnexion automatique (réseau perdu, Wi-Fi ↔ 4G)
- Appels sortants (clavier, appui long sur 0 = `+`, bouton vert vide = rappeler le dernier numéro)
- Appels entrants avec sonnerie, répondre / refuser (refus = renvoi messagerie vocale)
- En appel : muet, mise en attente, clavier DTMF, transfert aveugle, chronomètre
- Historique des appels (manqués, refusés, durée) avec rappel en un geste
- **Provisioning ouvert, comme Linphone** : code QR (caméra ou image), URL ou lien profond.
  Formats JSON et **XML Linphone**, rechargement de la config à chaque démarrage, comptes
  verrouillés par le fournisseur, affichage du QR du compte pour configurer un autre appareil
- Notification système d'appel entrant quand la PWA est en arrière-plan sur ordinateur
- **Réveil par notification push** (app fermée / écran verrouillé) : passerelle push,
  dialplan FreePBX, CallKit/PushKit (iOS) et FCM avec notification d'appel (Android).
  Voir **[docs/PUSH.md](docs/PUSH.md)**
- Écran **Réglages** en 3 choix : 1) nom d'utilisateur + mot de passe, 2) code QR,
  3) configuration manuelle SIP
- **Double appel** : 2ᵉ appel entrant pendant une communication, mise en attente, permutation,
  « Ajouter » un appel ; **transfert direct ou avec annonce** (« Parler d'abord »)
- **Haut-parleur** (iPhone / Android) et **choix de la sortie audio** (ordinateur)
- **Messagerie vocale** : voyant de nouveaux messages (MWI) et accès direct (*97 par défaut)
- **Contacts / annuaire** avec **voyants BLF** (vert disponible / orange ça sonne / rouge occupé / gris déconnecté) ; annuaire
  d'entreprise possible par provisioning (`directory`)
- **Reconnexion automatique** quand la connexion tombe (5 s, 10 s, 20 s… puis chaque minute)
- **Rapports de plantage** (JS + Android natif) envoyés à la passerelle, écran Diagnostic
- **Notifications push web** pour la PWA (Répondre / Refuser depuis la notification)
- **Ne pas déranger**, **statut de présence** (Disponible / Absent / Ne pas déranger, visible dans
  les voyants des collègues) et **renvoi d'appel** (toujours / si occupé / si pas de réponse), envoyés
  au PBX par les codes FreePBX (*78/*79, *72/*73, *90/*91, *52/*53, *351-*353)
- **Enregistrement des appels** sur l'appareil (écoute / téléchargement depuis Récents)
- **Réglages audio** : micro, sortie des appels, sortie de la sonnerie, annulation d'écho, réduction
  du bruit, gain automatique, vu-mètre
- **Clic pour appeler** : liens `tel:` / `sip:` / `callto:` (bureau, Android, navigateur ; iPhone : `sip:`)
- **Import de contacts** : vCard (.vcf) et CSV (Google, Outlook, Excel), contacts du téléphone (Android)
- **Thème clair / sombre / automatique** et **anglais** (automatique selon la langue de l'appareil)
- **Plusieurs comptes** (changer de compte) et **Déconnexion** en bas de la barre latérale
- **Appel maintenu en changeant de réseau** (Wi-Fi ↔ 4G) : reconnexion immédiate et renégociation de la
  voix (ICE restart), sans raccrocher
- **Conférence à 3** (fusion des deux appels, mixage dans l'app : fonctionne avec n'importe quel PBX)
- **Parcage** (transfert vers 70, voyants des places 71-78, toucher pour reprendre) et **interception**
  (*8 groupe, **EXT poste précis ; bouton orange sur un collègue dont le téléphone sonne)
- **Messagerie vocale visuelle** : liste, écoute, rappel, suppression (passerelle sur le serveur du PBX)
- **Rechercher des mises à jour** (app de bureau : téléchargement et installation ; web : rechargement) —
  voir `docs/MISES-A-JOUR.md`
- **Sécurité** : politique CSP, mot de passe chiffré par le coffre du système (Windows / Mac),
  installateurs de production sans certificat de test, script de durcissement d'Asterisk
  (`asterisk-test/harden-asterisk.sh`) — voir `docs/SECURITE.md`
- **App de bureau Windows / Mac** (Electron) : `npm run desktop`, installateur : `npm run desktop:win`

## Démarrer

```bash
npm install
npm run dev
```

Ouvre <https://localhost:5173>, va dans **Réglages**, choisis une des trois méthodes de
configuration, puis connecte-toi. La pastille en haut passe au vert.

Le serveur écoute sur `0.0.0.0` : il est joignable depuis **tous les appareils du réseau**
(téléphones, tablettes, autres PC) à l'adresse `https://<IP-du-PC>:5173`. Vite affiche
cette adresse au démarrage (ligne « Network »).

> Le serveur de développement est en **HTTPS** avec un certificat auto-signé (`certs/`), car
> les navigateurs n'autorisent le micro et la caméra qu'en HTTPS hors `localhost`. À la
> première visite, chaque appareil affiche un avertissement : choisis « Paramètres avancés →
> Continuer vers le site » (Chrome / Edge / Android) ou « Afficher les détails → visiter ce
> site web » (Safari / iPhone).

## Environnement de test (Asterisk 192.168.2.160)

1. **Sur le serveur** (Asterisk seul, pas FreePBX), une fois :
   ```bash
   sudo ./asterisk-test/setup-webrtc-test.sh 192.168.2.160
   ```
   Le script configure HTTPS/WSS (port 8089), ICE, un transport WSS, et crée les extensions de test
   **7001** et **7002** (mots de passe affichés à la fin, avec des codes QR si `qrencode` est
   installé) et un **test d'écho au \*43**. Il sauvegarde chaque fichier modifié et peut être relancé.
2. **Sur le PC** : `npm run dev`. En mode développement, **Réglages** affiche une carte
   « Serveur Asterisk de test » (adresse définie dans `src/test-env.ts`) :
   « Ouvrir » pour accepter le certificat du serveur, « Configurer » pour préremplir le compte.
   On peut aussi taper seulement `7001` dans « 1. Nom d'utilisateur et mot de passe ».
3. **Test** : appeler `*43` (tu dois t'entendre), puis appeler 7002 depuis 7001 sur un autre appareil.
4. **Appels entrants app fermée (Android)** : voir **[docs/TEST-ANDROID-PUSH.md](docs/TEST-ANDROID-PUSH.md)**.
   iPhone : **[docs/IOS.md](docs/IOS.md)** (nécessite un Mac).

FreePBX doit d'abord être prêt pour le WebRTC : voir **[docs/FREEPBX.md](docs/FREEPBX.md)**.

Pour configurer les téléphones par code QR ou par lien (formats, exemple de serveur sur le
FreePBX, sécurité) : voir **[docs/PROVISIONING.md](docs/PROVISIONING.md)**.

## Construire les apps mobiles

```bash
npm run build
npx cap add ios && npx cap add android
npm run ios       # Xcode
npm run android   # Android Studio
```

Permissions à ajouter, réception des appels app fermée (push VoIP + CallKit) et
publication : voir **[docs/STORES.md](docs/STORES.md)**.

## Structure

```
src/phone.ts    Couche SIP (SIP.js) : enregistrement, appels, attente, DTMF, transfert
src/main.ts     Interface : clavier, écran d'appel, historique, réglages
src/config.ts   Réglages et historique
src/provisioning.ts  Provisioning : détection QR/lien, JSON, XML Linphone, liens à partager
src/qr.ts       Lecture (caméra / image) et génération de codes QR
src/tones.ts    Sonnerie, retour d'appel et bips DTMF (Web Audio)
src/wake.ts     Réveil par push : enregistrement de l'appareil, rattachement de l'appel
src/brand.ts    Réglages de marque (domaine par défaut, serveur de connexion)
push-gateway/   Passerelle push (Node.js sans dépendance) + tests, service systemd, Apache
freepbx/        Dialplan de réveil (extensions_custom.conf, globals_custom.conf)
native/         Code natif à intégrer : ios/ (Swift) et android/ (Java)
src/style.css   Thème
public/         Manifest PWA, service worker, icônes (icon-1024.png pour les stores)
docs/           Guide FreePBX, provisioning, chemin vers les stores
```

## Limites connues (prototype)

- Une seule communication à la fois (un 2e appel entrant reçoit « occupé »).
- Réveil par push : le code natif iOS/Android n'a pas encore été compilé ni testé sur un
  vrai téléphone (voir la liste des risques dans `docs/PUSH.md`).
- Le mot de passe est stocké en clair dans `localStorage` : à remplacer par le trousseau
  iOS / Keystore Android avant toute diffusion.
- Version de SIP.js visée : 0.21.x.
