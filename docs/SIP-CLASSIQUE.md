# SIP classique (app de bureau et Android)

Les apps de bureau et Android peuvent se connecter comme Acrobits ou un téléphone de bureau :
SIP en UDP directement sur le port du PBX (ex. `sip111.bztelecom.ca:5174`), sans WebRTC. Les
versions web, PWA et iOS restent en WebRTC.

## Utilisation

- Écran de connexion : `111@sip111.bztelecom.ca:5174` + mot de passe. Sans port : 5060.
- Configuration manuelle : « Connexion » = SIP classique (UDP), puis « Serveur SIP ».
- Provisioning / QR : champ `sip` (ou `sipServer`) = `serveur:port`.

## Fonctionnement

| Partie | Fichier |
| --- | --- |
| Bureau : sockets SIP et RTP, G.722 / G.711, DTMF RFC 4733 (processus principal) | `electron/sip-udp.cjs`, `electron/rtp-codecs.cjs` (généré) |
| Bureau : pont vers l'interface (IPC) | `electron/main.cjs`, `electron/preload.cjs` |
| Android : sockets UDP (plugin natif BzUdp) | `android/app/bzcall/BzUdpPlugin.java` |
| Android : SIP, RTP, DTMF au-dessus du plugin | `src/platform/sip-android.ts` |
| Codecs communs (bureau et Android) | `src/sip/codecs/rtp-codecs.ts` |
| Choix du pont selon la plateforme | `src/platform/sip-bridge.ts` |
| Transport SIP.js sur UDP | `src/sip/udp-transport.ts` |
| Média RTP (SDP RTP/AVP, micro, lecture) | `src/sip/rtp-media.ts`, `public/worklets/bz-audio.js` |
| Choix WebRTC / UDP | `src/sip/phone.ts` (`usesUdp`) |

- Codecs, dans cet ordre de préférence : **G.722** (audio HD 50-7000 Hz, 64 kbit/s, libre de droits), G.711 u-law (PCMU) et A-law (PCMA). Trames de 20 ms. DTMF en RFC 4733.
  - La voix circule en 16 kHz ; pour G.711 elle est rééchantillonnée en 8 kHz (filtre plat jusqu'à 3,4 kHz).
  - Horloge RTP à 8000 Hz pour les trois (pour G.722 : particularité de la RFC 3551, `a=rtpmap:9 G722/8000`).
  - Le G.722 est identique octet par octet à celui de ffmpeg (encodage et décodage).
  - Pour l'utiliser, autoriser `g722` dans les codecs du poste FreePBX. Sinon l'appel se fait en G.711.
  - `electron/rtp-codecs.cjs` est généré depuis `src/sip/codecs/rtp-codecs.ts` : `tsc --target es2020 --module commonjs src/sip/codecs/rtp-codecs.ts`, puis renommer en `.cjs`.
  Pas de G.729 : la seule implémentation libre (bcg729) est sous GPLv3. Si un trunk n'accepte que
  le G.729, la conversion doit se faire sur le PBX.
- NAT : `rport` dans le Via, Contact = `poste@adresse locale:port` (le SBC de BZ retrouve le
  destinataire des appels entrants par le nom du poste), maintien toutes les 25 s.
  Côté FreePBX, les réglages par défaut (rewrite_contact, force_rport, rtp_symmetric) suffisent.
- Sécurité : la signalisation et la voix ne sont pas chiffrées (comme Acrobits en UDP).

## Tests

- `scripts\test-sip.cmd` : l'app réelle (Electron) contre un PBX simulé (`tests/sim-pbx.cjs`),
  avec un profil temporaire. Rapport dans `release-test\sip-selftest.txt`.
- `scripts\build-android.cmd` : APK de test (`release\Bz-Direct-Android.apk`).
- Android : l'app doit rester ouverte (au premier plan) pour recevoir les appels en SIP classique ;
  le réveil par notification push n'est pas encore branché sur ce mode.
