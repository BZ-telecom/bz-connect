# Préparer FreePBX pour le WebRTC

Testé en principe sur FreePBX 16/17 (Asterisk 18 à 22, chan_pjsip). Les noms de menus
peuvent varier légèrement selon la version : l'idée reste la même.

Le softphone parle SIP **dans un WebSocket sécurisé (WSS)** sur le port **8089**, et le
média passe en **DTLS-SRTP**. Il faut donc quatre choses : un certificat valide, le
serveur HTTPS intégré d'Asterisk, une extension configurée en WebRTC, et un pare-feu ouvert.

---

## 1. Un nom de domaine et un certificat valide

Le navigateur (et la WebView iOS/Android) **refuse** un WSS avec certificat auto-signé
sans le signaler clairement : la connexion échoue, c'est tout. Il faut un vrai certificat.

1. Crée un enregistrement DNS, par ex. `pbx.mondomaine.com` → IP publique du PBX.
2. **Admin → Certificate Management → New Certificate → Generate Let's Encrypt Certificate**
   (le port 80 doit être joignable depuis Internet pendant la validation).
3. Coche ce certificat comme **Default** (icône ✓ dans la liste).

Les fichiers se retrouvent dans `/etc/asterisk/keys/` (`pbx.mondomaine.com.pem`, `.key`, `.crt`).

## 2. Activer le serveur HTTPS / WebSocket d'Asterisk

**Settings → Advanced Settings**, section *Asterisk Builtin mini-HTTP server* :

| Réglage | Valeur |
|---|---|
| Enable the mini-HTTP Server | Yes |
| Enable TLS for the mini-HTTP Server | Yes |
| HTTPS Bind Address | `0.0.0.0` (ou `::`) |
| HTTPS Bind Port | `8089` |
| HTTPS TLS Certificate Location | `/etc/asterisk/keys/pbx.mondomaine.com.pem` |
| HTTPS TLS Private Key Location | `/etc/asterisk/keys/pbx.mondomaine.com.key` |

Sur certaines versions, ces champs se remplissent automatiquement à partir du certificat
par défaut. **Submit**, puis **Apply Config**.

## 3. Activer le transport WSS dans PJSIP

**Settings → Asterisk SIP Settings → onglet SIP Settings [chan_pjsip]** :

- Transports : `0.0.0.0 - wss` → **Yes** (et `ws` → No).
- **Settings → Asterisk SIP Settings → General** :
  - *External Address* : ton IP publique (bouton *Detect Network Settings*).
  - *Local Networks* : tes sous-réseaux internes (ex. `192.168.1.0/24`).
  - *STUN Server Address* : `stun.l.google.com:19302` (facultatif, aide pour le NAT).
  - *ICE Support* : Yes.

**Submit → Apply Config**, puis redémarre Asterisk (`fwconsole restart`) : les transports
ne se rechargent pas à chaud.

## 4. Créer (ou adapter) l'extension

**Applications → Extensions → Add Extension → PJSIP**.

- Onglet *General* : numéro (ex. `1001`), nom affiché, **Secret** (= mot de passe dans l'app).
- Onglet *Advanced* :
  - **Enable WebRTC defaults : Yes** (règle d'un coup `webrtc=yes` : ICE, AVPF, DTLS-SRTP,
    rtcp-mux, certificat DTLS…).
  - *Max Contacts* : `5` (ou plus) pour que la même extension puisse être connectée sur
    le téléphone de bureau, le mobile et l'ordinateur en même temps.
  - *Media Encryption* : `DTLS-SRTP` (déjà réglé par les défauts WebRTC).
  - *Transport* : laisser automatique (ou `0.0.0.0-wss`).
  - *Allowed Codecs* : `opus, ulaw, alaw` (Opus est le meilleur choix en mobilité).

**Submit → Apply Config.**

> Si ta version n'a pas l'option *Enable WebRTC defaults*, règle à la main :
> *ICE Support* Yes, *AVPF* Yes, *Media Encryption* DTLS-SRTP, *Enable DTLS* Yes,
> *DTLS Certificate* = ton certificat Let's Encrypt, *DTLS Setup* actpass, *RTCP Mux* Yes.

## 5. Pare-feu

- Ouvre **TCP 8089** (WSS) et **UDP 10000–20000** (RTP, voir *Settings → Asterisk SIP Settings → RTP Port Ranges*).
- Dans **Connectivity → Firewall**, vérifie que ces ports sont autorisés dans la zone
  *Internet* (ou ajoute un service personnalisé TCP 8089). Pense aussi au pare-feu / NAT
  de ton routeur ou de ton fournisseur cloud.
- Le module *Responsive Firewall* peut bloquer une IP après plusieurs échecs
  d'authentification : en cas de blocage soudain, regarde `fwconsole firewall list blacklist`.

## 6. Vérifier

Dans la console du serveur :

```bash
asterisk -rx "http show status"          # doit lister HTTPS sur 0.0.0.0:8089 et /ws
asterisk -rx "pjsip show transports"     # un transport wss doit apparaître
asterisk -rx "pjsip show endpoint 1001"  # webrtc=yes, media_encryption=dtls…
asterisk -rx "pjsip show contacts"       # après connexion de l'app : un contact transport=ws(s)
```

Depuis un navigateur : ouvre `https://pbx.mondomaine.com:8089/ws`. Un message du type
*Upgrade Required* / *400 Bad Request* est **normal** — il prouve que le certificat est
valide et que le port répond. Un avertissement de certificat = le WSS ne marchera pas.

## Dépannage rapide

| Symptôme | Cause probable |
|---|---|
| L'app reste sur « Connexion… » puis « Erreur » | Port 8089 fermé, certificat invalide/auto-signé, mauvaise URL (`/ws` à la fin). |
| `Refus 401 / 403` | Mauvais Secret, ou ACL *Permit/Deny* de l'extension trop restrictive. |
| `Refus 404` | Extension inexistante ou pas en PJSIP. |
| Appel établi mais **aucun son** | RTP bloqué (ports UDP), External Address / Local Networks mal réglés. |
| Son coupé après ~30 s | Échec ICE / DTLS : vérifie *ICE Support*, le STUN et le certificat DTLS. |
| Ça sonne sur le poste de bureau mais pas dans l'app | *Max Contacts* = 1 : le dernier appareil enregistré remplace l'autre. |

Pour voir les échanges SIP : coche **Journal SIP dans la console** dans les réglages de
l'app (console développeur du navigateur), et côté serveur `asterisk -rvvv` puis
`pjsip set logger on`.
