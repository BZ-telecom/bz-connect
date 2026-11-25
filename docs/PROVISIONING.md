# Provisioning : configurer l'app par URL, code QR ou lien

L'écran **Réglages** propose trois méthodes, dans cet ordre :

1. **Nom d'utilisateur et mot de passe** : l'utilisateur saisit `1001@pbx.monentreprise.ca`
   et son mot de passe. Si `BRAND.loginUrl` est défini (`src/brand.ts`), l'app interroge ce
   serveur avec ces identifiants (HTTP Basic) et reçoit le reste de la configuration au même
   format que ci-dessous. Elle obtient ainsi le nom affiché, le WSS, le réveil push et le
   verrouillage. Sinon, elle configure directement le compte SIP avec les valeurs par défaut.
2. **Scanner un code QR** : caméra, image, ou lien collé (détails ci-dessous).
3. **Configuration manuelle (SIP)** : tous les champs, pour les techniciens.

Pour le QR code et les liens, c'est le même principe que Linphone : l'utilisateur ne tape
rien. Il scanne ou touche un lien, l'app affiche un récapitulatif (« Configurer ce compte ? »)
et se connecte.

Le provisioning est **ouvert** :
- **formats** : JSON simple *ou* **XML Linphone** (`lpconfig.xsd`). Un serveur de
  provisioning déjà fait pour Linphone fonctionne donc tel quel ;
- **entrées** : URL, code QR (caméra ou image), lien profond, contenu brut collé ;
- aucune dépendance à un service BZ : n'importe quel serveur HTTPS peut servir la configuration.

---

## 1. Ce que l'app accepte

| Contenu du QR / du lien | Effet |
|---|---|
| `https://serveur/prov/abc123.xml` | Télécharge la config (XML Linphone ou JSON) |
| `bztelecom-config:https://serveur/prov/abc123` | Idem, et **ouvre l'app** si le QR est scanné avec l'appareil photo du téléphone |
| `linphone-config:https://serveur/...` | Idem (QR codes déjà générés pour Linphone) |
| `bztelecom://provision?url=<URL encodée>` | Idem, sous forme de lien profond |
| `https://app.bztelecom.ca/?config=<URL encodée>` | Idem, pour la version PWA |
| `https://app.bztelecom.ca/#prov=<base64url>` | Configuration **intégrée** au lien (pas de serveur) |
| `bztelecom://provision#prov=<base64url>` | Idem, dans l'app native |
| `{ "username": "1001", … }` | JSON brut collé ou encodé dans le QR |
| `<config xmlns="http://www.linphone.org/xsds/lpconfig.xsd">…` | XML Linphone brut |

Où l'utilisateur peut les utiliser :
- **Réglages → Scanner un code QR** (caméra) ;
- **Réglages → Depuis une image** : capture d'écran, photo, courriel… Pratique sur ordinateur sans caméra ;
- **Réglages → Lien de configuration** : coller une URL ;
- **lien cliqué** dans un courriel ou un SMS, ou QR scanné avec l'appareil photo :
  l'app s'ouvre directement grâce aux schémas `bztelecom://` et `bztelecom-config:`.

### Configuration distante = mise à jour continue

Quand le compte vient d'une **URL**, l'app la garde et **la recharge à chaque démarrage**,
comme Linphone. Si tu changes un mot de passe, un domaine ou le WSS côté serveur, les
téléphones se mettent à jour seuls. Hors ligne, l'app garde la dernière config connue.
Le bouton **Actualiser la configuration** force la mise à jour.

### Compte verrouillé (géré par le fournisseur)

Avec `"lock": true` (JSON) ou `<entry name="lock">1</entry>` (XML, section `bztelecom`) :
- les champs du compte ne sont plus modifiables et le mot de passe reste masqué ;
- le partage du compte vers un autre appareil est masqué ;
- un bandeau « Compte géré par votre fournisseur » s'affiche.

L'utilisateur peut toujours **retirer** le compte de son appareil.

---

## 2. Formats de configuration

### JSON (le plus simple)

```json
{
  "displayName": "Marie Tremblay",
  "username": "1001",
  "password": "MotDePasseSIP",
  "domain": "pbx.bztelecom.ca",
  "wssUrl": "wss://pbx.bztelecom.ca:8089/ws",
  "stunServer": "stun:stun.l.google.com:19302",
  "pushUrl": "https://pbx.bztelecom.ca/bzpush",
  "pushToken": "9c1f…(HMAC, voir PUSH.md)",
  "lock": true
}
```

- **Obligatoires** : `username` et `domain`.
- **Réveil par push** : `pushUrl` et `pushToken` l'activent (voir `PUSH.md`).
- **Défaut** : `wssUrl` vaut `wss://<domain>:8089/ws`.
- **Alias acceptés** : `user`, `extension` ; `pass`, `passwd`, `secret` ; `auth`, `userid` ;
  `wss`, `wss_url` ; `stun`. Ils peuvent aussi être regroupés sous une clé `"account": { … }`.
- **`ha1`** peut remplacer `password` : c'est `MD5(user:realm:password)`, ce qui évite de
  transmettre le mot de passe en clair. Le realm d'Asterisk vaut `asterisk` par défaut.
- **Sans mot de passe** : l'app importe le compte puis demande de le saisir.

### XML Linphone (compatible avec les serveurs existants)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<config xmlns="http://www.linphone.org/xsds/lpconfig.xsd">
  <section name="proxy_0">
    <entry name="reg_identity">"Marie Tremblay" &lt;sip:1001@pbx.bztelecom.ca&gt;</entry>
    <entry name="reg_proxy">&lt;sip:pbx.bztelecom.ca:5061;transport=tls&gt;</entry>
  </section>
  <section name="auth_info_0">
    <entry name="username">1001</entry>
    <entry name="passwd">MotDePasseSIP</entry>      <!-- ou <entry name="ha1">…</entry> -->
    <entry name="domain">pbx.bztelecom.ca</entry>
  </section>
  <section name="nat_policy_0">
    <entry name="stun_server">stun.l.google.com:19302</entry>
  </section>
  <!-- Section propre à l'app BZ Télécom (ignorée par Linphone) -->
  <section name="bztelecom">
    <entry name="wss_url">wss://pbx.bztelecom.ca:8089/ws</entry>
    <entry name="push_url">https://pbx.bztelecom.ca/bzpush</entry>
    <entry name="push_token">9c1f…</entry>
    <entry name="lock">1</entry>
  </section>
</config>
```

Le même fichier sert donc **à la fois Linphone et l'app BZ Télécom**. Linphone passe en
SIP/TLS, l'app en WebRTC/WSS. L'app lit le premier compte (`proxy_0` / `auth_info_0`).

---

## 3. Côté serveur : exemple sur le FreePBX

Un petit script PHP sur le FreePBX lui-même génère la configuration à partir de
l'extension, à partir d'un **jeton secret à usage limité** :
- pas de mot de passe dans le QR code ;
- un jeton est révocable à tout moment.

> ⚠️ Exemple de départ, à valider sur ta version de FreePBX. Les appels `FreePBX::Core()`
> peuvent varier selon la version, et il faut une revue de sécurité avant la production.

`/var/www/html/bzprov/index.php` → `https://pbx.bztelecom.ca/bzprov/?t=<jeton>`

```php
<?php
// Jetons stockés HORS du webroot : /etc/bzprov/tokens.json
// { "f3a9…": { "ext": "1001", "lock": true, "expires": "2026-12-31" } }
header('Cache-Control: no-store');
header('Access-Control-Allow-Origin: https://app.bztelecom.ca'); // seulement pour la PWA

$t = $_GET['t'] ?? '';
$tokens = json_decode(@file_get_contents('/etc/bzprov/tokens.json'), true) ?: [];
if (!preg_match('/^[a-f0-9]{48}$/', $t) || !isset($tokens[$t])) { http_response_code(404); exit; }
$tok = $tokens[$t];
if (!empty($tok['expires']) && strtotime($tok['expires']) < time()) { http_response_code(404); exit; }

$bootstrap_settings['freepbx_auth'] = false;
include '/etc/freepbx.conf';
$ext    = $tok['ext'];
$device = \FreePBX::Core()->getDevice($ext);   // contient 'secret'
$user   = \FreePBX::Core()->getUser($ext);     // contient 'name'
if (!$device) { http_response_code(404); exit; }

$domain = 'pbx.bztelecom.ca';
// Réveil par push (voir PUSH.md) : même PUSH_SECRET que dans /etc/bz-push-gateway.env
$pushSecret = trim(@file_get_contents('/etc/bzprov/push_secret'));
$pushToken  = hash_hmac('sha256', strtolower("$ext@$domain"), $pushSecret);
$name   = htmlspecialchars($user['name'] ?? $ext, ENT_XML1);
$secret = htmlspecialchars($device['secret'], ENT_XML1);
$lock   = !empty($tok['lock']) ? '1' : '0';

header('Content-Type: application/xml; charset=utf-8');
echo <<<XML
<?xml version="1.0" encoding="UTF-8"?>
<config xmlns="http://www.linphone.org/xsds/lpconfig.xsd">
  <section name="proxy_0">
    <entry name="reg_identity">"$name" &lt;sip:$ext@$domain&gt;</entry>
    <entry name="reg_proxy">&lt;sip:$domain:5061;transport=tls&gt;</entry>
  </section>
  <section name="auth_info_0">
    <entry name="username">$ext</entry>
    <entry name="passwd">$secret</entry>
    <entry name="domain">$domain</entry>
  </section>
  <section name="bztelecom">
    <entry name="wss_url">wss://$domain:8089/ws</entry>
    <entry name="push_url">https://$domain/bzpush</entry>
    <entry name="push_token">$pushToken</entry>
    <entry name="lock">$lock</entry>
  </section>
</config>
XML;
```

Créer un jeton et son code QR (sur le serveur, `dnf install qrencode` ou `apt install qrencode`) :

```bash
TOKEN=$(php -r 'echo bin2hex(random_bytes(24));')
# … ajouter "$TOKEN": {"ext":"1001","lock":true,"expires":"2026-12-31"} dans /etc/bzprov/tokens.json
qrencode -s 8 -o 1001.png "bztelecom-config:https://pbx.bztelecom.ca/bzprov/?t=$TOKEN"
```

Le préfixe `bztelecom-config:` fait ouvrir directement l'app quand le client scanne avec
l'appareil photo de son téléphone. Sans préfixe (URL https simple), le QR marche aussi
depuis le bouton « Scanner » de l'app, et dans Linphone.

Évolutions naturelles :
- une page d'admin (module FreePBX ou petite interface web) qui génère les jetons et
  affiche le QR à côté de chaque extension ;
- l'envoi automatique du QR par courriel à la création de l'extension.

### Plus simple encore : fichier statique

Pour tester, un fichier `1001.json` ou `1001.xml` posé sur n'importe quel serveur HTTPS
suffit. Mets un nom imprévisible (ex. `/prov/9f2c7e…json`), car l'URL fait office de secret.

### Authentification HTTP

Comme Linphone, l'app accepte `https://utilisateur:motdepasse@serveur/prov/1001.xml`.
Les identifiants sont envoyés en en-tête `Authorization: Basic`.

---

## 4. Sécurité

- **Confirmation systématique** : l'app montre toujours l'extension, le serveur et la
  source avant d'appliquer une config. Un QR code piégé ne peut donc pas rediriger
  discrètement les appels vers un autre serveur.
- **HTTPS obligatoire** pour les URL de configuration. HTTP est refusé, sauf `localhost` pour les tests.
- **Préférer les jetons au mot de passe dans le QR.** Un QR « intégré » (`#prov=`) avec
  mot de passe donne l'accès à qui le photographie : l'app l'indique en avertissement.
- **Liens nettoyés** : en PWA, le `#prov=…` est retiré de la barre d'adresse dès la lecture,
  pour ne pas rester dans l'historique.
- **Stockage du mot de passe** : il est encore dans `localStorage`. Il faudra le passer au
  trousseau iOS / Keystore Android avant la mise en production (voir `STORES.md`).

---

## 5. Réglages natifs à prévoir (iOS / Android)

**iOS** (`ios/App/App/Info.plist`) : autorisation caméra et schémas d'URL.

```xml
<key>NSCameraUsageDescription</key>
<string>La caméra sert à scanner le code QR de configuration de votre compte.</string>
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleURLName</key><string>ca.bztelecom.phone</string>
    <key>CFBundleURLSchemes</key>
    <array><string>bztelecom</string><string>bztelecom-config</string></array>
  </dict>
</array>
```

**Android** (`android/app/src/main/AndroidManifest.xml`) :

```xml
<uses-permission android:name="android.permission.CAMERA" />

<!-- dans <activity android:name=".MainActivity" …> -->
<intent-filter>
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />
  <data android:scheme="bztelecom" />
  <data android:scheme="bztelecom-config" />
</intent-filter>
```

- **Téléchargement des configs** : dans l'app native, `CapacitorHttp` (activé dans
  `capacitor.config.ts`) les fait passer par la pile HTTP du système. Pas besoin de CORS.
  La **PWA**, elle, a besoin de l'en-tête `Access-Control-Allow-Origin` (voir le script).
- **Plus tard** : des *Universal Links* / *App Links* (`https://app.bztelecom.ca/...`)
  ouvriraient l'app depuis un lien https classique, sans schéma personnalisé.
