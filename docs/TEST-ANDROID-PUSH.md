# Tester les appels entrants app fermée — Android (serveur de test 192.168.2.160)

Résultat attendu : l'app Android sonne même quand elle est en arrière-plan, fermée ou le
téléphone verrouillé. Téléphone verrouillé → écran d'appel plein écran (Répondre / Raccrocher).
Téléphone déverrouillé → notification d'appel en haut de l'écran (Répondre / Refuser).

Deux cas sont gérés :
- **app en arrière-plan, encore connectée** : notification d'appel immédiate, rien à configurer ;
- **app fermée ou téléphone en veille** : réveil par **notification push** (Firebase), à configurer
  une fois ci-dessous.

## 1. Firebase (Tu peux ignorer, c'était pour me rappeler de le faire)

1. <https://console.firebase.google.com> → **Créer un projet** (ex. « BZ Phone ») ; Google Analytics : facultatif.
2. Dans le projet : **Ajouter une application → Android**
   - Nom du package : `ca.bztelecom.phone`
   - Télécharge **`google-services.json`** et place-le dans **`android/app/`** du projet.
3. **⚙ Paramètres du projet → Comptes de service → Générer une nouvelle clé privée** :
   un fichier JSON se télécharge. C'est la clé que le **serveur** utilisera pour envoyer les push.
   Ne la mets pas dans l'app ni dans Git.

## 2. App Android

1. Sur le PC, dans le dossier du projet :
   ```bash
   npm run build
   npx cap sync android
   ```
2. Android Studio : **File → Sync Project with Gradle Files**, puis ▶ **Run** sur ton téléphone.
3. Dans l'app : **Réglages → 2. Scanner un code QR** : scanne le QR, ou colle la ligne JSON dans
   « lien de configuration » → **Charger** → **Configurer**.
4. Accepte les **notifications**. Sur Android 14+, l'app ouvre une fois le réglage
   « **Notifications en plein écran** » : active-le (c'est ce qui affiche l'appel sur l'écran verrouillé).

## 3. Tester

| Situation | Ce qui doit se passer |
|---|---|
| App ouverte | L'app sonne, écran d'appel normal |
| App en arrière-plan | Notification d'appel avec Répondre / Refuser |
| App fermée (balayée des apps récentes) | Push → notification d'appel ; Répondre ouvre l'app et décroche |
| Téléphone verrouillé | Écran d'appel plein écran par-dessus l'écran verrouillé |
| L'appelant raccroche avant | La sonnerie s'arrête |
| « Refuser » | L'appelant entend occupé |

Suivi côté serveur :
```bash
journalctl -u bz-push-gateway -f        # « [wake] 7001@… (1 appareil(s)) »
sudo asterisk -rvvv                      # lignes « BZ push : … »
```