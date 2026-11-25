# Du prototype aux stores (App Store, Play Store, Windows, Mac)

## Où en est le prototype

| Fonction | PWA (navigateur) | App Capacitor |
|---|---|---|
| Enregistrement SIP sur FreePBX (WSS) | ✅ | ✅ |
| Appels sortants / entrants **app ouverte** | ✅ | ✅ |
| Muet, attente, DTMF, transfert aveugle | ✅ | ✅ |
| Historique | ✅ | ✅ |
| Provisioning URL / code QR / lien (JSON + XML Linphone), compte verrouillé | ✅ | ✅ (+ ouverture par lien `bztelecom://`) |
| Appels entrants **app fermée / écran verrouillé** | ❌ | 🟡 **phase 2 écrite** : passerelle testée, natif à tester sur appareil (voir `PUSH.md`) |
| Écran d'appel natif (CallKit / notification d'appel Android) | ❌ | 🟡 idem |

Le gros du travail restant, et la raison d'être de Cloud Softphone / C3X, c'est la
**réception des appels quand l'app ne tourne pas**. Sans ça, Apple refusera l'app et les
utilisateurs rateront des appels.

---

## 1. Générer les projets natifs

Prérequis : Node 20+, **Xcode** (sur un Mac) pour iOS, **Android Studio** pour Android,
un compte Apple Developer (99 $/an) et un compte Google Play Console (25 $ une fois).

```bash
npm install
npm run build
npx cap add ios
npx cap add android
npm run ios       # ouvre Xcode
npm run android   # ouvre Android Studio
```

Avant ça, remplace `appId` dans `capacitor.config.ts` (ex. `ca.monentreprise.phone`).

### iOS — `ios/App/App/Info.plist`

```xml
<key>NSMicrophoneUsageDescription</key>
<string>Le micro est utilisé pendant vos appels téléphoniques.</string>
<key>NSCameraUsageDescription</key>
<string>La caméra sert à scanner le code QR de configuration de votre compte.</string>
<key>UIBackgroundModes</key>
<array>
  <string>audio</string>
  <string>voip</string>
  <string>remote-notification</string>
</array>
```

Ajoute aussi les schémas d'URL `bztelecom` et `bztelecom-config` (voir `PROVISIONING.md`).
WebRTC fonctionne dans WKWebView depuis iOS 14.3. Dans Xcode, ajoute les capacités
**Push Notifications** et **Background Modes** (Audio, Voice over IP).

### Android — `android/app/src/main/AndroidManifest.xml`

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_PHONE_CALL" />
<uses-permission android:name="android.permission.MANAGE_OWN_CALLS" />
<uses-permission android:name="android.permission.WAKE_LOCK" />
```

La WebView de Capacitor relaie les demandes de micro et de caméra de `getUserMedia` vers
les permissions Android. Ajoute l'`intent-filter` des liens `bztelecom://` (voir `PROVISIONING.md`).

À ce stade, l'app s'installe et fonctionne **tant qu'elle est au premier plan**. C'est
suffisant pour tester en interne (TestFlight, test interne Play Console), pas pour publier.

---

## 2. Phase 2 — Appels entrants app fermée (le cœur du sujet)

> **Mise à jour** : cette phase est maintenant écrite. Le guide d'installation et de test
> est dans **`docs/PUSH.md`** : passerelle `push-gateway/`, dialplan `freepbx/`, plugins
> `native/ios` et `native/android`. Le texte ci-dessous reste comme explication du principe.

### Le principe (celui de Cloud Softphone)

Un téléphone ne peut pas garder une connexion SIP ouverte en permanence en arrière-plan :
iOS la coupe en quelques secondes, Android la limite fortement. La solution standard :

```
Appelant ──► FreePBX ──(1) « appel pour 1001 »──► Passerelle push (petit serveur)
                │                                      │
                │                                 (2) push VoIP (APNs PushKit / FCM prioritaire)
                │                                      ▼
                │                               Téléphone : l'app se réveille,
                │                               affiche l'écran d'appel natif (CallKit / ConnectionService)
                │                               et se ré-enregistre en SIP (WSS)
                │◄────────────(3) REGISTER─────────────┘
                └──(4) INVITE vers le contact fraîchement enregistré ──► l'utilisateur décroche
```

### Ce qu'il faut construire

1. **Plugin natif Capacitor** (Swift + Kotlin, quelques centaines de lignes chacun) :
   - iOS : **PushKit** (token VoIP) + **CallKit** (`CXProvider.reportNewIncomingCall`).
     Depuis iOS 13, *chaque* push VoIP doit être signalé à CallKit **immédiatement**, sinon
     iOS tue l'app et finit par bloquer ses push. Le natif doit donc afficher l'appel avant
     même que le JavaScript ait démarré.
   - Android : **FCM** message de haute priorité → **ConnectionService** (self-managed) ou
     notification plein écran + service au premier plan de type `phoneCall`.
   - Côté JS : quand l'utilisateur décroche dans l'écran natif, le plugin prévient le JS
     qui appelle `phone.answer()` sur l'INVITE reçu ; quand il raccroche, `phone.hangup()`.
   - Gestion de la session audio (`AVAudioSession` en mode `voiceChat` activée par CallKit).
   Il existe des plugins communautaires pour CallKit / ConnectionService à évaluer, mais
   pour un produit commercial, un plugin maison maîtrisé est souvent plus sûr.

2. **Passerelle push** (Node.js ou Go, hébergeable sur le même serveur que FreePBX) :
   - `POST /devices` : l'app enregistre `{extension, plateforme, token}` (authentifié).
   - `POST /notify` : appelé par FreePBX ; envoie le push APNs (certificat ou clé `.p8`)
     ou FCM (compte de service, API HTTP v1).

3. **Hook dans le dialplan FreePBX** (`/etc/asterisk/extensions_custom.conf`) : avant de
   faire sonner l'extension, appeler la passerelle, attendre 2–4 s que l'app se
   ré-enregistre, puis composer. Approche simple : une extension personnalisée ou un
   *Custom Destination* qui exécute `CURL()` / `System()` vers la passerelle, `Wait()`,
   puis `Dial(PJSIP/1001)`. Une version plus propre écoute les événements via **ARI/AMI**.

4. **Désactiver le maintien de connexion** en arrière-plan côté app (désenregistrement à
   la mise en veille, ré-enregistrement sur push) pour ne pas vider la batterie.

---

## 3. Publication

### App Store (Apple)

- Une app VoIP **doit** utiliser CallKit pour les appels entrants (règles PushKit).
- Fournir à l'équipe de revue un **compte de démonstration** fonctionnel : une extension
  de test joignable depuis Internet + un numéro à appeler pour tester.
- Fiche de confidentialité : micro, identifiants de l'appareil (token push), journal d'appels.
- Si l'app sert à tes clients (B2B), mentionne-le et précise qu'il faut un compte FreePBX.
- Distribution possible aussi en **privé** (Apple Business Manager / Custom Apps) si
  l'app n'est destinée qu'à tes clients.

### Play Store (Google)

- Déclarer l'usage du **service au premier plan de type `phoneCall`** (formulaire dans la
  Play Console, avec une courte vidéo).
- Déclarer l'accès au micro et aux notifications plein écran (Android 14+).
- Politique de confidentialité en ligne obligatoire.

### Windows et Mac

- **Tout de suite** : la PWA s'installe depuis Chrome ou Edge (icône « Installer » dans la
  barre d'adresse) et fonctionne comme une app de bureau, avec notifications d'appel
  quand la fenêtre est ouverte.
- **Ensuite** : emballer le même code avec **Tauri** (léger) ou **Electron** pour avoir
  une vraie app (démarrage avec la session, icône de barre des tâches, raccourcis
  clavier, Microsoft Store / Mac App Store). Sur ordinateur, l'app peut rester
  enregistrée en permanence : pas besoin de push.

---

## 4. Feuille de route proposée

| Phase | Contenu | Résultat |
|---|---|---|
| **1 — fait** | Cœur SIP.js, interface aux couleurs BZ, PWA, config FreePBX, provisioning URL/QR (compatible Linphone) | Appels depuis le navigateur et l'app ouverte, déploiement en un scan |
| **2 — écrite, à tester sur appareils** | Plugin natif CallKit/PushKit + FCM/notification d'appel, passerelle push, dialplan FreePBX | Appels entrants app fermée |
| **3** | Stockage sécurisé du mot de passe, page d'admin des jetons de provisioning, BLF/présence (SUBSCRIBE), messagerie vocale (MWI + `*97`), contacts / annuaire FreePBX | Parité avec Cloud Softphone / C3X |
| **4** | Tauri/Electron pour Windows/Mac, transfert assisté, 2e ligne, conférence, enregistrement | Produit complet |
| **5** | Publication App Store / Play Store / Microsoft Store | 🚀 |
