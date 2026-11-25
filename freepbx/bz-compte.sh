#!/usr/bin/env bash
# ------------------------------------------------------------------------------------------
# BZ Télécom — récupère depuis Asterisk tout ce qu'il faut pour configurer l'app
# (« Configuration manuelle (SIP) »), sans passer par l'interface web FreePBX.
#
#   Usage (sur le serveur, en root) :   ./bz-compte.sh 6004
#
# Affiche : nom affiché, extension, mot de passe (Secret), domaine, URL WSS, vérifie que
# l'extension est prête pour le WebRTC, et dessine un code QR à scanner avec l'app
# (Réglages → 2. Scanner un code QR). Lecture seule : ne modifie rien.
# ------------------------------------------------------------------------------------------
set -uo pipefail

EXT="${1:-}"
if [[ -z "$EXT" ]]; then
  echo "Usage : $0 <extension>   (ex. $0 6004)" >&2
  exit 1
fi
AST="${AST:-asterisk}"                  # commande Asterisk (modifiable pour les tests)
ETC="${ASTERISK_ETC:-/etc/asterisk}"    # dossier de configuration d'Asterisk

ENDPOINT="$($AST -rx "pjsip show endpoint $EXT" 2>/dev/null || true)"
if [[ -z "$ENDPOINT" ]] || grep -q "Unable to find object" <<<"$ENDPOINT"; then
  echo "❌ L'extension $EXT n'existe pas en PJSIP sur ce serveur." >&2
  exit 1
fi

# --- 1. Mot de passe (Secret) : section [EXT-auth] générée par FreePBX ---------------------
read_password() {   # $1 = nom de section, $2… = fichiers
  local section="$1"; shift
  awk -v s="[$section]" '
    $0 == s { f = 1; next }
    /^\[/   { f = 0 }
    f && /^[ \t]*password[ \t]*=/ { sub(/^[ \t]*password[ \t]*=[ \t]*/, ""); print; exit }
  ' "$@" 2>/dev/null
}
AUTH_NAME="$(sed -n 's/^ *auth *: *\([^ ]*\).*/\1/p' <<<"$ENDPOINT" | head -1)"   # ex. 6004-auth
AUTH_NAME="${AUTH_NAME:-$EXT-auth}"
SECRET="$(read_password "$AUTH_NAME" "$ETC"/pjsip*.conf)"

# --- 2. Nom affiché : callerid de l'endpoint (« "Hocine" <6004> ») ---------------------------
NAME="$(sed -n 's/^ *callerid *: *"\{0,1\}\([^"<]*\)"\{0,1\} *<.*/\1/p' <<<"$ENDPOINT" | head -1 | sed 's/ *$//')"

# --- 3. Domaine et port WSS : serveur HTTPS intégré d'Asterisk ------------------------------
CERT="$(grep -h '^ *tlscertfile' "$ETC"/http*.conf 2>/dev/null | head -1 | sed 's/.*= *//')"
DOMAIN=""
if [[ -n "$CERT" && -r "$CERT" ]] && command -v openssl >/dev/null; then
  # Nom réel du certificat (Let's Encrypt) : c'est le domaine que l'app doit utiliser
  DOMAIN="$(openssl x509 -in "$CERT" -noout -subject 2>/dev/null | sed -n 's/.*CN *= *\([^,/]*\).*/\1/p')"
fi
[[ -z "$DOMAIN" && -n "$CERT" ]] && DOMAIN="$(basename "$CERT" | sed 's/\.\(pem\|crt\)$//')"
[[ -z "$DOMAIN" ]] && DOMAIN="$(hostname -f 2>/dev/null || hostname)"
PORT="$(grep -h '^ *tlsbindaddr' "$ETC"/http*.conf 2>/dev/null | head -1 | sed 's/.*://;s/[^0-9]//g')"
PORT="${PORT:-8089}"
WSS="wss://$DOMAIN:$PORT/ws"

# --- 4. Vérifications WebRTC ----------------------------------------------------------------
val() { sed -n "s/^ *$1 *: *\([^ ]*\).*/\1/p" <<<"$ENDPOINT" | head -1; }
WEBRTC="$(val webrtc)"; MEDIA="$(val media_encryption)"; ICE="$(val ice_support)"
HTTPS_OK="$($AST -rx "http show status" 2>/dev/null | grep -ci 'HTTPS.*Enabled\|Enabled.*HTTPS')"
CONTACTS="$($AST -rx "pjsip show aor $EXT" 2>/dev/null | sed -n 's/^ *max_contacts *: *\([0-9]*\).*/\1/p' | head -1)"

ok()   { printf '  ✅ %s\n' "$1"; }
warn() { printf '  ⚠️  %s\n' "$1"; }

echo
echo "════════ Compte pour l'app BZ Télécom ════════"
printf '  %-22s %s\n' "Nom affiché"          "${NAME:-(vide)}"
printf '  %-22s %s\n' "Extension"            "$EXT"
printf '  %-22s %s\n' "Mot de passe (Secret)" "${SECRET:-(introuvable)}"
printf '  %-22s %s\n' "Domaine du PBX"       "$DOMAIN"
printf '  %-22s %s\n' "URL WebSocket (WSS)"  "$WSS"
echo
echo "════════ Vérifications ════════"
[[ -n "$SECRET" ]] && ok "Secret trouvé (section [$AUTH_NAME])" || warn "Secret introuvable dans $ETC/pjsip*.conf (section [$AUTH_NAME])"
[[ "$WEBRTC" == "yes" || ( "$MEDIA" == "dtls" && "$ICE" == "true" ) ]] \
  && ok "Extension configurée en WebRTC" \
  || warn "WebRTC non activé (webrtc=$WEBRTC, media_encryption=$MEDIA, ice_support=$ICE) → Advanced → Enable WebRTC defaults = Yes"
[[ "$HTTPS_OK" -gt 0 ]] && ok "Serveur HTTPS d'Asterisk actif (port $PORT)" || warn "Serveur HTTPS d'Asterisk inactif → voir docs/FREEPBX.md, étape 2"
[[ -n "$CONTACTS" && "$CONTACTS" -lt 2 ]] && warn "max_contacts=$CONTACTS : le téléphone de bureau et l'app se remplaceront → mettre 5"
[[ "$DOMAIN" =~ ^[0-9.]+$ ]] && warn "Le domaine est une adresse IP : le WSS exige un nom de domaine avec certificat valide"

# --- 5. Configuration prête à scanner -------------------------------------------------------
json_escape() { sed 's/\\/\\\\/g; s/"/\\"/g'; }
JSON="{\"displayName\":\"$(json_escape <<<"$NAME")\",\"username\":\"$EXT\",\"password\":\"$(json_escape <<<"$SECRET")\",\"domain\":\"$DOMAIN\",\"wssUrl\":\"$WSS\"}"
echo
echo "════════ Configuration (JSON) ════════"
echo "$JSON"
if command -v qrencode >/dev/null; then
  echo
  echo "Scanne ce code avec l'app : Réglages → 2. Scanner un code QR"
  echo "⚠️  Il contient le mot de passe : ne le montre qu'à la bonne personne."
  qrencode -t ANSIUTF8 -m 2 "$JSON"
else
  echo
  echo "(Pour afficher un code QR à scanner : dnf install qrencode  ou  apt install qrencode)"
fi
