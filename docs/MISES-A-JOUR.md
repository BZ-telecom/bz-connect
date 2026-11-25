# Mises à jour de Bz Direct

Réglages → Application → **Mises à jour → Rechercher**.

## App de bureau (Windows / Mac)

L'app utilise `electron-updater`. Elle compare sa version avec le fichier `latest.yml` publié à l'adresse
`build.publish.url` de `package.json` (actuellement `https://bztelecom.ca/bzdirect/mises-a-jour/` — à changer
pour ton serveur).

Publier une nouvelle version :
1. Augmenter `version` dans `package.json` (ex. 1.0.0 → 1.0.1) et `APP_VERSION` dans `src/config/version.ts`.
2. `npm install` (une fois, pour `electron-updater`), puis `npm run desktop:win`.
3. Déposer **les deux fichiers** de `release\` à l'adresse de publication :
   `Bz-Direct-Setup-0.6.1.exe` et `latest.yml` (sur Mac : le `.dmg`, le `.zip` et `latest-mac.yml`).
4. Dans l'app installée : **Rechercher** → « Mise à jour disponible » → **Installer** : téléchargement,
   installation, redémarrage.

Notes :
- La vérification ne fonctionne que dans l'app **installée** (pas avec `npm run desktop`).
- Mac : la mise à jour automatique exige une app signée et notarisée par Apple.
- Windows : sans signature de code, SmartScreen peut afficher un avertissement à l'installation.

## Web / PWA

L'app compare le fichier principal publié sur le serveur (`assets/index-….js`) avec celui chargé.
S'il a changé : **Installer** recharge l'app. Pour publier : `npm run build`, puis copier `dist/` sur le serveur.

## iPhone / Android

Les mises à jour passent par l'App Store et Google Play.
