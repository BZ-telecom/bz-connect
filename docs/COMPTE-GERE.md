# Compte géré (serveur de provisioning BZ Connect)

Méthode 1 de l'écran de connexion. BZ Connect se connecte au serveur de provisioning de Martin (`prov_bzconnect`), qui lui envoie le compte SIP, les droits, les touches et l'annuaire.

**État (30 novembre 2026) : le serveur de Martin est en ligne à `https://bzconnect01.bztelecom.ca` (`/api/v1/health` répond `draft`, contrat `1.0-draft`). L'app sait s'activer avec le QR d'activation du portail. Pas encore testé de bout en bout avec un vrai compte.**

## Deux façons de se connecter

### 1. QR d'activation (fonctionne avec le serveur actuel)

Le portail de Martin génère un QR qui contient :

```json
{
  "type": "bzconnect-managed-activation",
  "version": 1,
  "email": "prenom.nom@entreprise.ca",
  "server": "https://bzconnect01.bztelecom.ca",
  "code": "…43 caractères, usage unique…"
}
```

On le scanne avec **Scanner un code QR** (caméra ou image). L'app affiche le courriel et le serveur, demande confirmation, puis :

1. `POST /api/v1/auth/activate` avec `{code, deviceId}` → jetons. Le code est à usage unique.
2. Récupère la configuration (voir le tableau plus bas) et connecte le compte.

Règles :
- Le serveur doit être en **HTTPS**, sinon le QR est refusé.
- Si cet appareil a déjà été activé sur ce serveur (réponse `REVISION_CONFLICT`), l'app réessaie une fois avec un nouvel identifiant d'appareil. Le serveur ne consomme pas le code dans ce cas.
- Messages clairs pour : code déjà utilisé (`ACTIVATION_CONSUMED`), code invalide ou expiré (401), quota d'appareils ou licence (403).
- L'identifiant d'appareil activé est gardé avec le compte (`managedDevice`).

### 2. Identifiants (pas encore côté serveur)

Écran **Compte géré** : courriel ou nom d'utilisateur, mot de passe, entreprise. Utilise `POST /auth/login`, qui n'existe pas encore sur le serveur de Martin.

### Toujours disponible : SIP direct

Taper `extension@serveur[:port]` (ex. `211@sip04.bztelecom.ca:5071`) garde l'ancienne connexion SIP directe. Sur ordinateur, c'est du SIP classique UDP vers `serveur:port`. Le champ Entreprise disparaît.

## Ce que fait l'app après la connexion

| Étape | Requête | Détail |
|---|---|---|
| Révision | `POST /devices/{deviceId}/force-sync` | `{knownRevision}`. Une révision plus ancienne que celle déjà appliquée est refusée. |
| Configuration | `GET /provisioning/{config,features,blf,contacts}.xml?revision=N` | Chaque fichier doit porter le bon `tenantId`, `userId`, `deviceId`, `revision` et `schemaVersion="1.0"`, sinon il est refusé. DTD interdite, 256 Ko maximum. |
| Mot de passe SIP | `POST /provisioning/sip-credentials` | `{revision}`. Le mot de passe n'est jamais lu dans le XML. Si la route manque (404), message explicite. |
| Rafraîchissement | `POST /auth/refresh` | Le jeton de rafraîchissement change à chaque fois. Il est enregistré aussitôt et chiffré sur ordinateur. |
| Déconnexion | `POST /auth/logout` | Quand l'utilisateur retire le compte, au mieux si le réseau le permet. |

- **App de bureau** : les requêtes passent par le processus principal d'Electron (`bz:managed-fetch`), parce que le serveur ne renvoie pas d'en-têtes CORS. HTTPS et chemins `/api/v1/` seulement.
- **Droits** (`features.xml`) : appliqués aux modules. Un droit absent ou invalide compte comme refusé. Gardés pour s'appliquer dès le démarrage suivant.
- **Touches** (`blf.xml`) : `blf` → poste interne avec voyant, `speedDial` → numéro abrégé, `parking` → place de parking ; `voicemail`, `queueLogin`, `queueLogout` → touches Fonction ; `pickup` ignoré (réservé à BZ Queue). Position N = touche N, 16 au maximum. Un `blf.xml` vide laisse les touches de l'utilisateur intactes.
- **Annuaire** (`contacts.xml`) : remplace l'annuaire de l'entreprise dans Contacts.
- **Transport** : seul le WSS est accepté. Un poste en SIP classique donne le message « Ce poste est en SIP classique : connecte-toi avec extension@serveur:port ».
- **Session perdue** (401 ou 403 au rafraîchissement) : l'app efface le mot de passe SIP et le jeton, se déconnecte du PBX et demande de se reconnecter.

## Adresse du serveur

Pour le QR, l'adresse vient du QR lui-même. Pour la connexion par identifiants : `managedApiUrl` dans `src/config/brand.ts`, à régler sur `https://bzconnect01.bztelecom.ca/api/v1` quand `/auth/login` existera.

Pour essayer sans recompiler, dans la console de l'app (F12) :

```js
localStorage.setItem("pbxphone.managedApi", "https://bzconnect01.bztelecom.ca/api/v1")
```

## À demander à Martin

1. **SIP classique (UDP).** Le XML v1 n'accepte que le WSS. D'après son propre relevé, `asterisk04` écoute en PJSIP UDP 5071 et n'a pas de WebRTC (8089 fermé). Il faudrait `<transport>UDP</transport>` et un `<server>hôte:port</server>`.
2. **`/provisioning/sip-credentials`** : présente dans sa documentation, absente du code examiné.
3. **CORS** sur `/api/v1` pour la PWA et l'app mobile (l'app de bureau le contourne déjà).
4. **Connexion par identifiants** : `/auth/login` (courriel ou nom d'utilisateur), `/auth/mfa`, et enregistrement d'un nouvel appareil au login dans la limite de la licence.
