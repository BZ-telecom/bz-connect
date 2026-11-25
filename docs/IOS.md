# App iPhone — ce qu'il faut pour la construire

Le code de l'interface est le même que sur Android : tout ce qui marche sur Android et dans le
navigateur marche sur iPhone. Le réveil des appels app fermée passe par **PushKit + CallKit**
(écran d'appel natif d'iOS) : le code est prêt dans `native/ios/`.

## Prérequis (impossible pour moi - Pas de Mac + Flemme de chercher)


## Étapes sur le Mac

1. Copier le projet sur le Mac (sans `node_modules`, `android/`), puis :
   ```bash
   npm install
   npm run build
   npx cap add ios
   npx cap sync ios
   npx cap open ios
   ```
   * à partir de là, c'est Claude qui parle. Moi j'y connais rien en iOS. Parlons Android/Windows.
2. Dans Xcode, glisser `native/ios/BzCallManager.swift`, `BzCallPlugin.swift` et
   `MainViewController.swift` dans le dossier **App** (cocher « Copy items if needed », cible App).
3. `AppDelegate.swift`, dans `didFinishLaunchingWithOptions` : ajouter `BzCallManager.shared.start()`.
4. `Main.storyboard` : sélectionner le contrôleur → classe **MainViewController** (module App).
5. **Signing & Capabilities** : ton équipe, puis **+ Capability** : *Push Notifications* et
   *Background Modes* (cocher *Voice over IP*, *Audio*, *Remote notifications*).
6. `Info.plist` : ajouter `NSMicrophoneUsageDescription` et `NSCameraUsageDescription`, et pour le
   **clic pour appeler** les schémas d'URL `sip`, `sips` et `bzdirect` (Apple réserve `tel:` à son app
   Téléphone) :
   ```xml
   <key>CFBundleURLTypes</key>
   <array><dict>
     <key>CFBundleURLName</key><string>ca.bztelecom.phone.call</string>
     <key>CFBundleURLSchemes</key><array><string>sip</string><string>sips</string><string>bzdirect</string></array>
   </dict></array>
   ```
   Langues : ajouter `fr` et `en` dans *Project → Info → Localizations* (CallKit affiche alors
   « Answer / Decline » ou « Répondre / Refuser » selon la langue du téléphone).
   (textes dans `docs/STORES.md`).
7. ▶ Run sur l'iPhone branché.


## Certificat du serveur de test sur iPhone

L'app iPhone refuse les certificats auto-signés. Pour le serveur de test : envoyer `bz-test.pem`
sur l'iPhone (AirDrop / courriel), l'installer (Réglages → Profil téléchargé), puis l'activer dans
**Réglages → Général → Informations → Réglages des certificats** (confiance totale).
Pour la production : un vrai nom de domaine avec certificat Let's Encrypt.

## Premier test à faire

Répondre depuis l'écran verrouillé et vérifier qu'**il y a du son** : l'audio WebRTC de la
WebView et CallKit cohabitent mal selon les versions d'iOS (voir `docs/PUSH.md`, risques connus).
