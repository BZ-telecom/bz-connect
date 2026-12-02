# BZ Connect

**Softphone de BZ Télécom pour FreePBX.** Il remplace le téléphone de bureau sur Windows, Mac, Android, iPhone et dans le navigateur : même poste, mêmes fonctions, partout.

> Version actuelle : **1.4.7** · Une seule base de code en TypeScript pour toutes les plateformes.

---

## Sommaire

- [En bref](#en-bref)
- [Fonctions](#fonctions)
- [Démarrer en développement](#démarrer-en-développement)
- [Construire les applications](#construire-les-applications)
- [Vérifier le code](#vérifier-le-code)
- [Configurer un poste](#configurer-un-poste)
- [Environnement de test](#environnement-de-test)
- [Structure du projet](#structure-du-projet)
- [Documentation](#documentation)
- [Historique des versions](#historique-des-versions)
- [Limites connues](#limites-connues)

---

## En bref

| | |
|---|---|
| **Plateformes** | Windows et Mac (Electron), Android et iPhone (Capacitor), navigateur / PWA |
| **Connexion au PBX** | WebRTC (WSS) ou **SIP classique (UDP)**, comme un téléphone de bureau |
| **Codecs** | WebRTC : ceux du navigateur (Opus, G.722, G.711) · SIP classique : **G.722 (HD)**, G.711 u-law / A-law |
| **Configuration** | **Compte géré** (QR d'activation du portail BZ Connect), `extension@serveur:port`, code QR, lien ou réglage manuel |
| **Technologies** | TypeScript, SIP.js 0.21, Vite, Electron, Capacitor, Java (Android natif) |

---

## Fonctions

### Appels
- Appels sortants et entrants, sonnerie, répondre / refuser (refus = messagerie vocale)
- En appel : **muet, attente, clavier DTMF, sortie audio**, chronomètre
- **Double appel** : 2ᵉ appel entrant, permutation, « Ajouter » un appel
- **Conférence à 3** (mixage dans l'app, fonctionne avec n'importe quel PBX)
- **Transfert** direct ou avec annonce (« Parler d'abord »)
- **Gardes** (parcage) : bouton **P** à côté du bouton d'appel, places 71-72 par défaut (ou celles du provisioning) ; « Garder » en appel demande la place, toucher une place occupée reprend l'appel
- Appel maintenu en changeant de réseau (Wi-Fi ↔ 4G), reconnexion automatique

### Poste et présence
- **Statut** : Disponible / Absent / Ne pas déranger, visible dans les voyants des collègues
- **Ne pas déranger** et **renvoi d'appel** (toujours / si occupé / si pas de réponse), par les codes FreePBX
- **Messagerie vocale** : voyant de nouveaux messages, accès direct (\*97), messagerie visuelle
- **Plusieurs comptes**, changement de compte en un clic

### Contacts et historique
- Contacts avec **voyants BLF** (vert disponible, orange ça sonne, rouge occupé, gris déconnecté)
- Annuaire d'entreprise par provisioning, import vCard / CSV, contacts du téléphone (Android)
- **Historique** : manqués, refusés, durée, rappel en un geste ; effacés automatiquement après **7, 14 ou 30 jours**

### Ordinateur
- **Clic pour appeler** : liens `tel:`, `sip:`, `callto:` (BZ Connect proposé par Windows comme app d'appel)
- **Lancer au démarrage** de l'ordinateur, icône près de l'horloge
- **Sonner aussi sur** une 2ᵉ sortie audio (ex. haut-parleurs quand on porte un casque)
- **Indicatif régional** ajouté aux numéros à 7 chiffres
- Mises à jour intégrées

### Interface
- Thème **clair / sombre**, français / anglais (automatique)
- Barre latérale : Téléphone, Contacts, Historique, SMS *(à venir)* · Statut, compte, Thème, Réglages, **Aide**, Déconnexion
- **Envoyer un rapport au support** : diagnostic téléchargé et courriel prêt pour telecom@bzinc.ca, avec le journal des actions et erreurs des 48 dernières heures

### Mobile
- Réveil par **notification push** quand l'app est fermée (CallKit/PushKit sur iPhone, FCM sur Android) — voir [docs/PUSH.md](docs/PUSH.md)

---

## Démarrer en développement

```bash
npm install
npm run dev
```

1. Ouvre **https://localhost:5173**.
2. Connecte-toi avec un poste : identifiant + mot de passe, code QR ou configuration manuelle.
3. La pastille en haut passe au vert (« Connecté »).

> **Depuis un autre appareil du réseau** (téléphone, tablette) : `https://<IP-du-PC>:5173` (adresse affichée par Vite, ligne « Network »).
>
> Le serveur de développement est en HTTPS avec un **certificat auto-signé** (`certs/`), car le micro et la caméra exigent HTTPS. À la première visite, accepte l'avertissement : « Paramètres avancés → Continuer » (Chrome, Edge, Android) ou « Afficher les détails → visiter ce site » (Safari, iPhone).

---

## Construire les applications

| Plateforme | Commande | Résultat |
|---|---|---|
| **Windows** | `scripts\build-windows.cmd` (ou `npm run desktop:win`) | `release\BZ-Connect-Setup-<version>.exe` |
| **Mac** | `npm run desktop:mac` (sur un Mac) | `release/BZ-Connect-Setup-<version>.dmg` |
| **Android** | `scripts\build-android.cmd` | `release\BZ-Connect-Android.apk` |
| **Web / PWA** | `npm run build` | `dist/` |
| **iPhone** | `npm run build` puis `npm run ios` (Xcode, sur Mac) | voir [docs/IOS.md](docs/IOS.md) |

- Version : `package.json` (repris automatiquement par l'app, l'installateur et le diagnostic) et `android/app/build.gradle` (`versionName` + `versionCode`) (numérotation [SemVer](https://semver.org/lang/fr/) : nouvelles fonctions = 2ᵉ chiffre, corrections = 3ᵉ).
- Publication sur les stores : [docs/STORES.md](docs/STORES.md).

---

## Vérifier le code

| Commande | Rôle |
|---|---|
| `npm run check` | **Tout vérifier d'un coup** (avant un build ou un envoi sur GitHub) : types TypeScript, syntaxe des fichiers Electron et de test, ESLint, tests de la passerelle push, inclusions de `index.html`. Code de sortie 1 si une étape échoue. |
| `npm run typecheck` | Types TypeScript seulement |
| `npm run lint` | ESLint (`eslint.config.js`) : les règles bruyantes sont en avertissement, seules les vraies erreurs bloquent |
| `npm run format` | Met en forme le code avec Prettier (`.prettierrc`). `npm run format:check` vérifie sans rien modifier. |
| `npm run test:push` | Tests de la passerelle push (`push-gateway/test/`) |

> Après une mise à jour du dépôt, lancer `npm install` une fois pour installer ESLint et Prettier.

---

## Configurer un poste

### Côté FreePBX
- **WebRTC** : voir [docs/FREEPBX.md](docs/FREEPBX.md) (HTTPS/WSS sur le port 8089, `Enable WebRTC defaults = Yes`).
- **SIP classique (UDP)** : `Enable WebRTC defaults = No`, `Media Encryption = None`. Pour l'audio HD, autoriser **`g722`** (en premier) dans les codecs du poste. Voir [docs/SIP-CLASSIQUE.md](docs/SIP-CLASSIQUE.md).

### Côté app : provisioning
Comme Linphone, la configuration peut arriver par **code QR, lien ou URL**, en **JSON** ou **XML Linphone**. Exemple minimal :

```json
{
  "name": "Réception",
  "user": "1001",
  "pass": "secret-du-poste",
  "domain": "sip44.bztelecom.ca",
  "sip": "sip44.bztelecom.ca:5108",
  "directory": [{ "name": "Ventes", "number": "1002" }]
}
```

Champs, formats, exemple de serveur sur le FreePBX et règles de sécurité : [docs/PROVISIONING.md](docs/PROVISIONING.md).

> ⚠️ Un QR qui contient le mot de passe donne accès au poste à quiconque le photographie. Pour les clients, préférer un QR qui pointe vers une **URL de configuration** (`bztelecom-config:https://…`).

---

## Environnement de test

Serveur Asterisk de test (192.168.2.160), à préparer une fois :

```bash
sudo ./asterisk-test/setup-webrtc-test.sh 192.168.2.160
```

Le script configure HTTPS/WSS (8089), ICE et un transport WSS, crée les postes de test **7001** et **7002** et un test d'écho au **\*43**. Il sauvegarde chaque fichier modifié et peut être relancé.

En développement, Réglages affiche une carte « Serveur Asterisk de test » (adresse dans `src/config/test-env.ts`) pour accepter le certificat et préremplir le compte.

**Tester :** appeler **\*43** (tu dois t'entendre), puis appeler 7002 depuis 7001 sur un autre appareil.

- Appels entrants app fermée sur Android : [docs/TEST-ANDROID-PUSH.md](docs/TEST-ANDROID-PUSH.md)
- iPhone : [docs/IOS.md](docs/IOS.md) (nécessite un Mac)

---

## Structure du projet

```
src/
  main.ts         Démarrage : appelle les modules dans l'ordre
  modules/        Registre des modules et droits par fonction (voir ci-dessous)
  app/            État, connexion, comptes
  sip/            Couche SIP (SIP.js) : appels, transport UDP, média RTP
    codecs/       G.722 et G.711 (commun bureau et Android)
  ui/             Logique des écrans : clavier, appel, contacts, récents, parking, réglages, aide
  views/          HTML des écrans (keypad, contacts, call, settings/…), assemblé dans index.html
  services/       Sonneries (générées par le code), QR, provisioning, push, diagnostic
  platform/       Ponts vers Electron, Android et le navigateur
  data/           Réglages, préférences, historique
  i18n/           Traduction anglaise
  styles/         Thème clair / sombre
electron/         App de bureau : fenêtre, icône, sockets SIP/RTP UDP, codecs
native/           Code natif à intégrer : ios/ (Swift), android/ (Java)
android/          Projet Android (Capacitor)
push-gateway/     Passerelle push (Node.js) + tests, service systemd, Apache
freepbx/          Dialplan de réveil par push
asterisk-test/    Scripts du serveur de test (WebRTC, push, BLF, durcissement)
public/           PWA : manifest, service worker, icônes, worklets audio
scripts/          Builds Windows / Android, envoi sur GitHub, npm run check (check.mjs)
tests/            Outils SIP : PBX simulé, sonde, scan de ports, auto-test Electron
docs/             Guides (voir ci-dessous)
```

### HTML des écrans

`index.html` ne contient plus que le squelette de la page. Chaque écran est dans `src/views/` :
`keypad.html`, `contacts.html`, `parking.html`, `history.html`, `settings.html` (lui-même découpé dans `settings/`), `tabs.html`, `call.html`, `overlays.html`.

Une ligne `<!-- @include views/xxx.html -->` est remplacée par le fichier correspondant, au build comme en développement (plugin dans `vite.config.ts`). La page finale est identique à l'ancien `index.html` d'un seul bloc : le code TypeScript n'a pas changé.

### Modules et droits

L'app est découpée en **modules**, listés dans `src/modules/index.ts` dans leur ordre de démarrage.

- **Base** (toujours là) : connexion et comptes, clavier, écran d'appel, Historique, Réglages, Aide, statut, mises à jour…
- **Activables** : `transfer`, `conference`, `contacts`, `parking`, `voicemail`, `recording`, `sms`, `blf`. Chacun est lié à un **droit** ; quand le droit est coupé, tout ce que le module possède (onglet, vue, boutons) disparaît. Pendant un appel, les boutons d'appel restent jusqu'à la fin de l'appel.

Les droits (`src/modules/features.ts`) reprennent exactement la liste du serveur de provisioning BZ Connect (`prov_bzconnect`) : `incomingCalls`, `outgoingCalls`, `sms`, `mms`, `parking`, `transfer`, `conference`, `blf`, `contacts`, `cdr`, `queueReports`, `recording`, `voicemail`. **Par défaut, tout est activé** ; c'est le provisioning géré qui en coupera (à venir).

Ajouter un module : créer son fichier dans `src/ui/`, puis une entrée dans `MODULES` avec son `init`, son droit (`feature`) et ce qu'il possède (`views`, `ui`, `callUi`).

**Tester sans serveur** : dans la console (F12), `localStorage.setItem("pbxphone.features", '{"parking":false,"sms":false}')` puis recharger. `localStorage.removeItem("pbxphone.features")` pour tout réactiver. Le rapport du Diagnostic indique les modules coupés.

> Masquer n'est pas interdire : un code \* tapé au clavier (\*8, parking 70…) passe toujours. Pour bloquer vraiment une fonction, la couper aussi dans FreePBX.

---

## Documentation

| Sujet | Fichier |
|---|---|
| Préparer FreePBX pour le WebRTC | [docs/FREEPBX.md](docs/FREEPBX.md) |
| SIP classique (UDP), SBC, codecs | [docs/SIP-CLASSIQUE.md](docs/SIP-CLASSIQUE.md) |
| Provisioning (QR, liens, formats) | [docs/PROVISIONING.md](docs/PROVISIONING.md) |
| Réveil par notification push | [docs/PUSH.md](docs/PUSH.md) |
| Messagerie vocale visuelle | [docs/MESSAGERIE.md](docs/MESSAGERIE.md) |
| Mises à jour de l'app | [docs/MISES-A-JOUR.md](docs/MISES-A-JOUR.md) |
| Sécurité | [docs/SECURITE.md](docs/SECURITE.md) |
| iPhone | [docs/IOS.md](docs/IOS.md) |
| Publication sur les stores | [docs/STORES.md](docs/STORES.md) |

**Support :** telecom@bzinc.ca · 418 666-6663

---

## Historique des versions

### 1.4.7 — 2 décembre 2026
- **Gardes** (anciennement Parking) : en anglais « Parking » / « Park ». Bouton **P** à droite du bouton d'appel, avec la pastille du nombre d'appels en attente ; il ouvre la fenêtre « Gardes » (reprendre un appel, garder l'appel en cours). L'onglet Parking et le bloc au-dessus des touches BLF sont retirés.
- **« Garder » demande la place** (places occupées grisées) ou « Première place libre ».
- **Places par défaut : 71 et 72.** Si le provisioning donne une liste (`<parking><slots>` dans config.xml, ou touches « parking » du blf.xml), seule cette liste est affichée.
- **Touches BLF en pages** : 2 colonnes au maximum, jamais de défilement ; les pages se changent avec les flèches, les pastilles, la molette ou un glissement (mobile compris). Une pastille clignote quand une touche d'une autre page sonne ou est occupée. Plus de débordement en redimensionnant la fenêtre.
- **Glisser-déposer des touches** en mode édition (crayon) ; garder la touche sur une flèche change de page, Échap annule.
- **Exporter les contacts** (Contacts → Exporter) : vCard (.vcf) ou CSV pour Excel, annuaire de l'entreprise en option ; partage ou copie sur téléphone.
- **Notification d'appel manqué** avec les boutons **Rappeler** et **Plus tard** (rappel 30 min après, conservé au redémarrage). Windows : boutons du toast ; Mac : boutons de la notification ; web/PWA : notification du service worker ; Android/iOS : fenêtre dans l'app.
- **Compte géré : QR permanent avec confirmation par courriel** (PR #1, Martin). Correctifs : réponse Electron sans adresse finale, tolérance de 60 s sur l'horloge du PC, messages d'erreur détaillés (code HTTP, champ refusé).
- **Compte géré : SIP UDP natif sans WSS** et rafraîchissement du provisioning protégé lors d'un changement de compte (PR #2, Martin). Nettoyage du lint sans changer le comportement SIP (PR #3).
- **Sécurité : 0 vulnérabilité npm** (17 avant) : electron-builder 26, tar 8 et minimatch 11 imposés (`overrides`). Les outils de build demandent maintenant **Node 22 ou plus**. Installateur Windows adapté à electron-builder 26 (`build/installer.nsh`).
- Écran d'appel (ordinateur) : plus de barre de défilement, espacements réduits sur les écrans bas.
- `package.json` : auteur Hocine Slimani.

### 1.4.6 — 30 novembre 2026
- **Connexion seulement avec des identifiants valides** : avant d'ouvrir l'app, BZ Connect essaie de s'enregistrer sur le PBX. Refus (401/403/404), PBX injoignable ou sans réponse en 15 s : message d'erreur, rien n'est enregistré, l'écran de connexion reste affiché (l'identifiant reste rempli, le mot de passe est sélectionné) et l'ancien compte éventuel se reconnecte. Vaut pour la connexion principale, la configuration manuelle, les codes QR et l'ajout d'un compte.
- Ajout ou changement de compte refusé pendant un appel (l'appel aurait été coupé).

### 1.4.5 — 30 novembre 2026
- **« Récents » devient « Historique »** (onglet, titre, barre latérale). La colonne Récents à côté du clavier est retirée de l'écran Téléphone : elle répétait l'onglet Historique. Le clavier est maintenant centré quand les touches sont désactivées ou masquées.
- **Touches BLF compactes, jusqu'à 48** (`BRAND.maxKeys`) : une ligne par touche (barre de couleur, nom, poste ; l'état en toutes lettres est dans l'infobulle), grille qui s'adapte à la largeur et défile au besoin. Seules les touches programmées sont affichées, plus une case « Ajouter » ; le crayon montre les 48 cases. Titre « Touches BLF ».
- **Places de parking juste au-dessus des touches BLF** : une pastille par place (verte libre, rouge clignotante quand un appel attend). Toucher reprend l'appel ; en appel, parque l'appel en cours.
- **Rapport au support : journal des 48 dernières heures** (`src/services/activity.ts`) : boutons touchés, réglages changés, connexion au PBX, appels (entrants, sortants, états, fin et raison), messages affichés, erreurs JavaScript, `console.error` et `console.warn`. Jamais le contenu tapé (mots de passe, saisies). Les lignes de plus de 48 heures sont effacées automatiquement, comme les erreurs du Diagnostic. Sur ordinateur, le rapport ajoute aussi les messages SIP des 48 dernières heures (`sip-trace.log`, purgé de la même façon).

### 1.4.4 — 30 novembre 2026
- **Compte géré par QR d'activation** : scanner le QR du portail BZ Connect (`bzconnect01.bztelecom.ca`) active l'appareil avec un code à usage unique, puis récupère poste, droits, touches et annuaire. Sur ordinateur, les requêtes passent par Electron (le serveur n'autorise pas le CORS). `extension@serveur:port` reste disponible.
- **Mini-fenêtre d'appel** (ordinateur) : quand l'app est réduite pendant un appel, petite fenêtre toujours visible avec égaliseur de voix, nom, durée, Muet, Attente, Raccrocher et Afficher. Suit le thème clair / sombre, se ferme à la fin de l'appel.
- **Égaliseur de voix** dans le rond de l'écran d'appel (réglages de sensibilité dans `src/ui/call/voice-meter.ts`).
- Écran d'appel : dernière rangée de boutons centrée. Carte du compte : « Éditer » (le bouton Modifier est retiré).
- Contacts : case **« Ajouter aux touches BLF »** dans Nouveau et Modifier le contact.
- Clavier : « Numéro ou poste » centré, effacement complet en maintenant 1,5 s, lettres refusées.
- Ajout d'un compte entièrement en fenêtre ; boutons des fenêtres plus aérés, « Fermer » en contour rouge.
- **Ménage du code** : `index.html` découpé par écran (`src/views/`), ESLint + Prettier + `npm run check`, CSP envoyée en en-tête HTTP par l'app de bureau.

### 1.4.2 — 28 novembre 2026
- **Compte géré** (méthode 1, anciennement « Nom d'utilisateur et mot de passe ») : connexion au serveur de provisioning BZ Connect par courriel ou nom d'utilisateur, mot de passe et entreprise. Compte SIP, droits, touches et annuaire envoyés par le serveur, mis à jour automatiquement. `extension@serveur` garde la connexion SIP directe. Voir `docs/COMPTE-GERE.md` (serveur pas encore en ligne).
- **16 touches programmables** au maximum (au lieu de 12), **désactivées par défaut** : chaque utilisateur les active dans Réglages → Mon poste.
- Appels vers **+1 suivi de 10 chiffres** (rappel d'un appel reçu, lien `tel:`) : le +1 est retiré avant de composer.
- **Interception d'appel retirée de BZ Connect** (réservée à BZ Queue, `BRAND.callPickup`) : bouton Intercepter des Contacts, option des touches et réglages d'interception.
- Barre de titre : « BZ Connect ». Fenêtre « Clic pour appeler » : bouton Fermer en rouge, plus d'espace.
- Installation Windows : le dossier s'appelle maintenant `BZ-Connect` (`%LOCALAPPDATA%\Programs\BZ-Connect`) au lieu de `pbx-softphone`. Les données (comptes, historique) restent dans `%APPDATA%\Bz Direct`.

### 1.4.0 — 27 novembre 2026
- **Touches programmables** (module `blf`) à droite du clavier : 16 touches maximum (`BRAND.maxKeys`), désactivées par défaut (Réglages → Mon poste), type Contact (case « Poste interne » = voyant BLF), Place de parking ou Fonction (code \*). Toucher : appeler, intercepter si ça sonne, en appel transférer (maintenant ou en parlant d'abord). Programmer : crayon, touche vide, clic droit ou appui long. Ordinateur : bouton Masquer (une bande garde les voyants). Mobile : sélecteur Clavier | Touches. Touches propres à chaque compte.
- **Nouveau nom : BZ Connect** (anciennement Bz Direct). Restent inchangés pour ne rien casser chez les utilisateurs : l'identifiant `ca.bztelecom.phone`, le dossier de données `%APPDATA%\Bz Direct` (comptes, historique), l'adresse des mises à jour `…/bzdirect/mises-a-jour/`, le lien `bzdirect:` et l'inscription Windows comme app d'appel.
- **Découpage en modules** : registre `src/modules/`, droits par fonction alignés sur le serveur BZ Connect, tout activé par défaut (aucun changement visible).
- Rapport de diagnostic : liste des modules coupés.
- Nettoyage : anciennes copies de fichiers à la racine de `src/` (d'avant le rangement en dossiers) et `src/sip/codecs/g711.ts` (remplacé par `rtp-codecs.ts`) retirés.

### 1.3.0 — 25 novembre 2026
**Nouveautés**
- **Audio HD G.722** en SIP classique (Windows et Android), proposé en premier, puis G.711. Chaîne audio passée en 16 kHz.
- **Nouvelle barre latérale** : Statut, compte (clic = changer de compte), Thème, Réglages, **Aide**, Déconnexion.
- **Onglet Parking** dédié (places 71-78, pastille du nombre d'appels en attente) et onglet **SMS** (« À venir »).
- **Fenêtre Aide** : courriel telecom@bzinc.ca ou appel direct au 418 666-6663.
- **Nouveaux réglages** :
  - Envoyer un rapport au support (diagnostic téléchargé + courriel prêt)
  - Lancer au démarrage de l'ordinateur
  - Indicatif régional pour les numéros à 7 chiffres (appels et transferts)
  - Sonner aussi sur une 2ᵉ sortie audio
  - Historique effacé automatiquement après 7, 14 ou 30 jours (30 par défaut)
- **Clic pour appeler sur Windows** : BZ Connect se déclare comme app d'appel et Windows le propose pour les liens `tel:`, `callto:` et `sip:`.
- **Nouveau design** : clavier épuré (touches rondes avec lettres), écran d'appel en grille ronde, coins moins arrondis, icône demi-soleil pour le thème, lune pour « Ne pas déranger », champ « Numéro ou poste ».
- Réglages allégés sur ordinateur (ce qui est dans la barre latérale n'y est plus répété).

**Retiré**
- Bouton « Enregistrer » de l'écran d'appel (les anciens enregistrements restent dans Récents).
- « Intercepter un appel » de la page Parking.

**Corrections**
- Déconnexion qui ne ramenait pas à l'écran de connexion (et reconnexion automatique bloquée).
- Case « Lancer au démarrage » du menu de l'icône qui n'indiquait pas toujours l'état réel.

### 1.2.0 — 24 novembre 2026
- **G.729 retiré** (licence GPLv3 de bcg729) ; G.711 seulement en SIP classique.
- **SIP classique sur Android** (plugin natif `BzUdp`), à valider sur un vrai téléphone.
- Correction : « Connexion… » bloqué sur les serveurs sans SBC (sip04, sip44).
- Correction : les chiffres tapés pendant un appel réapparaissaient dans les appels suivants.

### 1.1.0 — 23 novembre 2026
- **Appels entrants en SIP classique derrière le SBC de BZ** (sip295) : contact au nom du poste, adresse privée, correction du port ajouté par le SBC dans les réponses (BLF / messagerie).
- Journal SIP sur Windows (`%APPDATA%\Bz Direct\sip-trace.log`).
- Thèmes « Verre » (sombre) et « Blanc pur » (clair).

### 1.0.0 et versions antérieures (0.4 à 0.6)
- Prototype puis première version : WebRTC, provisioning, push, contacts BLF, messagerie, double appel, conférence, parcage, app de bureau Windows. Détails non documentés ici.

---

## Limites connues

- **SMS** : onglet présent, fonction à venir.
- **Réveil par push** : le code natif iOS / Android n'a pas encore été testé sur un vrai téléphone (risques dans [docs/PUSH.md](docs/PUSH.md)).
- **SIP classique sur Android** : l'app doit rester ouverte pour recevoir les appels (pas encore de réveil par push dans ce mode).
- **Mot de passe sur mobile** : stocké dans le stockage local ; à passer au trousseau iOS / Keystore Android avant la diffusion (sur Windows et Mac, il est chiffré par le coffre du système).
- **Pas de G.729** (licence) : si un trunk l'exige, la conversion se fait sur le PBX.
