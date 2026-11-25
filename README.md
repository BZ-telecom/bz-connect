# Bz ~~Direct~~ Connect

**Softphone de BZ Télécom pour FreePBX.** Il remplace le téléphone de bureau sur Windows, Mac, Android, iPhone et dans le navigateur : même poste, mêmes fonctions, partout.

> Version actuelle : **1.3.0** · Une seule base de code en TypeScript pour toutes les plateformes.

---

## Sommaire

- [En bref](#en-bref)
- [Fonctions](#fonctions)
- [Démarrer en développement](#démarrer-en-développement)
- [Construire les applications](#construire-les-applications)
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
| **Configuration** | Identifiant + mot de passe, **code QR**, lien ou réglage manuel |
| **Technologies** | TypeScript, SIP.js 0.21, Vite, Electron, Capacitor, Java (Android natif) |

---

## Fonctions

### Appels
- Appels sortants et entrants, sonnerie, répondre / refuser (refus = messagerie vocale)
- En appel : **muet, attente, clavier DTMF, sortie audio**, chronomètre
- **Double appel** : 2ᵉ appel entrant, permutation, « Ajouter » un appel
- **Conférence à 3** (mixage dans l'app, fonctionne avec n'importe quel PBX)
- **Transfert** direct ou avec annonce (« Parler d'abord »)
- **Parcage** : onglet Parking avec les places 71-78 ; toucher une place occupée pour reprendre l'appel
- **Interception** d'appel (*8 groupe, \*\*poste)
- Appel maintenu en changeant de réseau (Wi-Fi ↔ 4G), reconnexion automatique

### Poste et présence
- **Statut** : Disponible / Absent / Ne pas déranger, visible dans les voyants des collègues
- **Ne pas déranger** et **renvoi d'appel** (toujours / si occupé / si pas de réponse), par les codes FreePBX
- **Messagerie vocale** : voyant de nouveaux messages, accès direct (\*97), messagerie visuelle
- **Plusieurs comptes**, changement de compte en un clic

### Contacts et historique
- Contacts avec **voyants BLF** (vert disponible, orange ça sonne, rouge occupé, gris déconnecté)
- Annuaire d'entreprise par provisioning, import vCard / CSV, contacts du téléphone (Android)
- **Récents** : manqués, refusés, durée, rappel en un geste ; effacés automatiquement après **7, 14 ou 30 jours**

### Ordinateur
- **Clic pour appeler** : liens `tel:`, `sip:`, `callto:` (Bz Direct proposé par Windows comme app d'appel)
- **Lancer au démarrage** de l'ordinateur, icône près de l'horloge
- **Sonner aussi sur** une 2ᵉ sortie audio (ex. haut-parleurs quand on porte un casque)
- **Indicatif régional** ajouté aux numéros à 7 chiffres
- Mises à jour intégrées

### Interface
- Thème **clair / sombre**, français / anglais (automatique)
- Barre latérale : Téléphone, Contacts, Récents, SMS *(à venir)*, Parking · Statut, compte, Thème, Réglages, **Aide**, Déconnexion
- **Envoyer un rapport au support** : diagnostic téléchargé et courriel prêt pour telecom@bzinc.ca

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
| **Windows** | `scripts\build-windows.cmd` | `release\Bz-Direct-Setup-<version>.exe` |
| **Android** | `scripts\build-android.cmd` | `release\Bz-Direct-Android.apk` |
| **Web / PWA** | `npm run build` | `dist/` |
| **iPhone** | `npm run build` puis `npm run ios` (Xcode, sur Mac) | voir [docs/IOS.md](docs/IOS.md) |

- Version : `package.json`, `src/config/version.ts` et `android/app/build.gradle` (numérotation [SemVer](https://semver.org/lang/fr/) : nouvelles fonctions = 2ᵉ chiffre, corrections = 3ᵉ).
- Publication sur les stores : [docs/STORES.md](docs/STORES.md).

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

En développement, Réglages affiche une carte « Serveur Asterisk de test » (adresse dans `src/test-env.ts`) pour accepter le certificat et préremplir le compte.

**Tester :** appeler **\*43** (tu dois t'entendre), puis appeler 7002 depuis 7001 sur un autre appareil.

- Appels entrants app fermée sur Android : [docs/TEST-ANDROID-PUSH.md](docs/TEST-ANDROID-PUSH.md)
- iPhone : [docs/IOS.md](docs/IOS.md) (nécessite un Mac)

---

## Structure du projet

```
src/
  app/            État, connexion, comptes
  sip/            Couche SIP (SIP.js) : appels, transport UDP, média RTP
    codecs/       G.722 et G.711 (commun bureau et Android)
  ui/             Écrans : clavier, appel, contacts, récents, parking, réglages, aide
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
scripts/          Builds Windows / Android, envoi sur GitHub
docs/             Guides (voir ci-dessous)
```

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
- **Clic pour appeler sur Windows** : Bz Direct se déclare comme app d'appel et Windows le propose pour les liens `tel:`, `callto:` et `sip:`.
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
- Journal SIP sur Windows (`%APPDATA%\pbx-softphone\sip-trace.log`).
- Thèmes « Verre » (sombre) et « Blanc pur » (clair).

### 1.0.0 et versions antérieures (0.4 à 0.6)
- Prototype puis première version : WebRTC, provisioning, push, contacts BLF, messagerie, double appel, conférence, parcage, app de bureau Windows. Détails non documentés ici.

---

## Limites connues

- **SMS** : onglet présent, fonction à venir de la part de Marc-Antoine.
- ** Provisioning** : Martin s'en charge.
- **Réveil par push** : le code natif iOS / Android n'a pas encore été testé sur un vrai téléphone (risques dans [docs/PUSH.md](docs/PUSH.md)).
- **SIP classique sur Android** : l'app doit rester ouverte pour recevoir les appels (pas encore de réveil par push dans ce mode).
- **Mot de passe sur mobile** : stocké dans le stockage local ; à passer au trousseau iOS / Keystore Android avant la diffusion (sur Windows et Mac, il est chiffré par le coffre du système).
- **Pas de G.729** (licence) : si un trunk l'exige, la conversion se fait sur le PBX.
