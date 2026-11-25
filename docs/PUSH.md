# Réveil par notification push (« wake on call »)

But : recevoir les appels même quand l'app est **fermée, en arrière-plan ou le téléphone
verrouillé**, comme Cloud Softphone, C3X ou Linphone. L'app ne garde pas de connexion SIP
ouverte (impossible sur iOS, coûteux en batterie sur Android) : c'est un **push** qui la réveille.

## Vue d'ensemble

```
 Appelant ──► FreePBX
                │ 1. Dial → Local/1001@bz-push-wake      (au lieu de PJSIP/1001)
                │ 2. CURL /v1/wake ─────────────────────► Passerelle push (Node, sur le FreePBX)
                │    (l'appelant entend sonner)                │ 3. push VoIP (APNs) / FCM haute priorité
                │                                              ▼
                │                                   Téléphone : écran d'appel natif
                │                                   (CallKit iOS / notification d'appel Android)
                │                                   + l'app se connecte en SIP (WSS)
                │◄──────────── 4. REGISTER ─────────────────────┤
                │                    5. POST /v1/calls/<id>/ready ► passerelle
                │ 6. sondage /v1/calls/<id> = ready
                │ 7. Dial(contacts de l'extension) ─── INVITE ──► app
                │                                   8. l'utilisateur décroche (ou a déjà décroché)
                ▼                                      → l'app répond à l'INVITE
           communication
```

**Refus** sur l'écran natif → la passerelle passe l'appel en `declined` → FreePBX renvoie
« occupé » (messagerie vocale *busy*), sans attendre la fin de la sonnerie.

**L'appelant raccroche** avant la réponse → le dialplan prévient la passerelle (`cancel`)
→ push d'annulation → l'écran d'appel du téléphone s'arrête.

**Tous les appareils sonnent** : poste de bureau, ordinateur (PWA) et mobiles réveillés
sonnent ensemble dès que l'app est prête.

## Composants livrés

| Dossier | Rôle | État |
|---|---|---|
| `push-gateway/` | Passerelle Node.js **sans dépendance** : appareils, réveil, état des appels, APNs (HTTP/2 + JWT ES256), FCM v1 (OAuth compte de service) | ✅ 7 tests automatisés |
| `freepbx/` | Contexte `bz-push-wake` + gestionnaire de raccrochage, variables globales | ⚠️ à valider sur ton FreePBX |
| `src/wake.ts` | Logique de l'app : enregistrement de l'appareil, réveil, rattachement de l'INVITE, réponse/refus | ✅ testé de bout en bout (4 scénarios) avec un plugin natif simulé |
| `native/ios/` | PushKit + CallKit (Swift) | ⚠️ à compiler et tester dans Xcode |
| `native/android/` | FCM + notification d'appel plein écran + service au premier plan (Java) | ⚠️ compile contre des stubs, à tester dans Android Studio |

---

## 1. Comptes Apple et Google

**Apple** (developer.apple.com) :
1. *Certificates, Identifiers & Profiles → Identifiers* : l'App ID `ca.bztelecom.phone` avec
   la capacité **Push Notifications**.
2. *Keys* → nouvelle clé avec **Apple Push Notifications service (APNs)**. Télécharge le
   `AuthKey_XXXXXXXXXX.p8` (une seule fois !) et note le **Key ID** et le **Team ID**.
   Une même clé sert pour toutes tes apps et n'expire pas.

**Google** (console.firebase.google.com) :
1. Crée un projet Firebase, ajoute une app Android `ca.bztelecom.phone`, télécharge
   `google-services.json` → `android/app/`.
2. *Paramètres du projet → Comptes de service → Générer une nouvelle clé privée* → fichier
   JSON pour la passerelle.

## 2. Installer la passerelle sur le FreePBX

```bash
# Node 20+ (FreePBX 17 / Debian 12 : apt install nodejs ; vérifier : node -v)
cp -r push-gateway /opt/bz-push-gateway
mkdir -p /etc/bz-push-gateway
cp AuthKey_XXXXXXXXXX.p8 firebase-service-account.json /etc/bz-push-gateway/
cp /opt/bz-push-gateway/bz-push-gateway.env.example /etc/bz-push-gateway.env
chmod 600 /etc/bz-push-gateway.env /etc/bz-push-gateway/*
chown -R asterisk: /etc/bz-push-gateway
# Renseigner WAKE_KEY et PUSH_SECRET (openssl rand -hex 24 / 32), les clés Apple et Google
nano /etc/bz-push-gateway.env

cp /opt/bz-push-gateway/bz-push-gateway.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now bz-push-gateway
curl http://127.0.0.1:8095/health   # → ok
```

Exposer **uniquement** les routes publiques (celles des téléphones) via Apache, en HTTPS :
copier `push-gateway/apache-bzpush.conf` dans `/etc/httpd/conf.d/` (ou équivalent) et
recharger Apache. `/v1/wake` et l'état interne restent accessibles **en local seulement**
(clé + refus de toute requête relayée par le proxy).

## 3. Configurer FreePBX

1. Ajouter `freepbx/globals_custom.conf` à `/etc/asterisk/globals_custom.conf`
   (`BZ_PUSH_KEY` = la même valeur que `WAKE_KEY`).
2. Ajouter `freepbx/extensions_custom.conf` à `/etc/asterisk/extensions_custom.conf`.
3. Pour chaque extension utilisée avec l'app mobile :
   - **Advanced → Dial** : `Local/1001@bz-push-wake/n` (avec le numéro de l'extension) ;
   - **Max Contacts** : 5 ou plus, et **Remove Existing** : Yes (les anciens contacts d'un
     mobile réveillé sont remplacés au lieu de bloquer l'enregistrement) ;
   - **Ring Time** (onglet Extension / Find Me) : 30 à 45 s, pour laisser le temps au réveil.
4. `fwconsole reload`.
5. Le module `func_curl` d'Asterisk doit être chargé : `asterisk -rx "module show like curl"`.

> **À vérifier sur ton installation** : avec un champ *Dial* en `Local/…`, l'indicateur
> BLF (voyant occupé) de cette extension peut ne plus refléter l'état réel sur les autres
> postes. Si c'est gênant, la variante propre est une **extension dédiée au mobile**
> (ex. 2001) ajoutée dans le *Follow Me* ou le groupe d'appel de l'utilisateur : le poste
> de bureau garde son BLF normal.

## 4. Donner à l'app l'adresse de la passerelle

L'app a besoin de deux valeurs, fournies par le **provisioning** (QR code, lien ou
connexion par nom d'utilisateur) :

| Clé JSON | Clé XML (`<section name="bztelecom">`) | Valeur |
|---|---|---|
| `pushUrl` | `push_url` | `https://pbx.bztelecom.ca/bzpush` |
| `pushToken` | `push_token` | `HMAC-SHA256(PUSH_SECRET, "1001@pbx.bztelecom.ca")` en hexadécimal |

Le script PHP de `PROVISIONING.md` les ajoute automatiquement. Le jeton empêche
quiconque d'inscrire son propre téléphone sur l'extension d'un autre.

Calcul manuel :
```bash
echo -n "1001@pbx.bztelecom.ca" | openssl dgst -sha256 -hmac "$PUSH_SECRET" | cut -d' ' -f2
```

## 5. Intégrer le code natif

**iOS** (après `npx cap add ios`, dans Xcode) :
1. Copier `native/ios/*.swift` dans `ios/App/App/` (cible *App*).
2. `AppDelegate.swift`, dans `didFinishLaunchingWithOptions` : `BzCallManager.shared.start()`.
3. `Main.storyboard` : classe du contrôleur → `MainViewController`.
4. *Signing & Capabilities* : **Push Notifications** + **Background Modes** (Voice over IP,
   Audio, Remote notifications).
5. Facultatif : un asset `CallKitIcon` (icône monochrome) pour l'écran d'appel.

**Android** (après `npx cap add android`) :
1. Copier `native/android/ca/bztelecom/phone/*.java` dans
   `android/app/src/main/java/ca/bztelecom/phone/` (remplace `MainActivity.java`).
2. Fusionner `native/android/AndroidManifest-ajouts.xml` dans le manifeste.
3. Ajouter les dépendances de `native/android/build.gradle-ajouts.txt` et `google-services.json`.

## 6. Tester

1. Installer l'app sur un vrai téléphone (pas de push VoIP sur le simulateur iOS).
   Build Xcode de développement → `APNS_SANDBOX=1` ; TestFlight / App Store → `APNS_SANDBOX=0`.
2. Se connecter : la passerelle doit montrer l'appareil (`/var/lib/bz-push-gateway/devices.json`).
3. Fermer complètement l'app, verrouiller le téléphone, appeler l'extension.
4. Suivre côté serveur :
   ```bash
   journalctl -u bz-push-gateway -f
   asterisk -rvvv   # lignes « BZ push : … »
   ```

## Points à valider en priorité (risques connus)

1. **Audio WebRTC + CallKit sur iOS.** La WebView (WKWebView) gère elle-même sa session audio ;
   son interaction avec CallKit varie selon les versions d'iOS. Si l'appel se connecte **sans
   son** après une réponse depuis l'écran verrouillé, il faudra passer la partie média iOS en
   natif (WebRTC natif ou Linphone SDK). C'est le **premier test à faire** sur un iPhone réel.
2. **JavaScript au réveil sur iOS.** Lancée par un push, l'app démarre en arrière-plan. Le
   prototype suppose que la WebView se charge alors et s'enregistre en SIP. Sinon, l'app ne
   s'enregistre qu'à la réponse et l'appelant attend 2 à 4 s de plus : c'est encore acceptable.
3. **Android : JavaScript arrêté.** Si l'app est fermée, le JS ne démarre qu'au moment où
   l'utilisateur touche **Répondre**. FreePBX attend (jusqu'à `BZ_WAKE_MAX` s), puis l'app
   s'enregistre et répond automatiquement : on perd 2 à 3 s de connexion après le décroché.
   Une évolution consisterait à démarrer le moteur SIP dans un service natif.
4. **Restrictions des fabricants Android** (Xiaomi, Huawei, Samsung…) : l'optimisation de
   batterie peut retarder les messages FCM. Il faudra expliquer comment exclure l'app.
5. **Android 14+ : notifications plein écran.** Google Play réserve `USE_FULL_SCREEN_INTENT` aux
   apps d'appel et d'alarme : à déclarer dans la Play Console (c'est notre cas).
