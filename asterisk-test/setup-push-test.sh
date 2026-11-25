#!/usr/bin/env bash
# ==========================================================================================
#  BZ Télécom — installe le RÉVEIL PAR PUSH sur le serveur Asterisk de TEST
#  (appels entrants quand l'app Android est fermée ou en arrière-plan)
#
#  Prérequis :
#    - setup-webrtc-test.sh déjà lancé sur ce serveur
#    - Node.js 20 ou plus (node -v)
#    - le fichier du compte de service Firebase (console Firebase → Paramètres du projet →
#      Comptes de service → Générer une nouvelle clé privée), copié sur le serveur
#    - le dossier push-gateway/ du projet, copié à côté du dossier asterisk-test/
#
#  Usage :  sudo ./setup-push-test.sh /chemin/firebase-service-account.json [IP]
#
#  Ce que fait le script (relançable) :
#    1. installe la passerelle dans /opt/bz-push-gateway (service systemd « bz-push-gateway »)
#       - port 8095 local (pour Asterisk), port 8443 HTTPS public (pour les téléphones)
#    2. ajoute au plan de numérotation le contexte bz-push-wake : avant de faire sonner une
#       extension, Asterisk réveille ses mobiles et attend qu'ils soient connectés
#    3. affiche pour 7001 et 7002 la configuration à scanner dans l'app (avec le jeton push)
# ==========================================================================================
set -euo pipefail

FIREBASE_JSON="${1:-}"
IP="${2:-192.168.2.160}"
ETC="${ASTERISK_ETC:-/etc/asterisk}"
AST="${AST:-asterisk}"
INSTALL_DIR="${INSTALL_DIR:-/opt/bz-push-gateway}"
CONF_DIR="${CONF_DIR:-/etc/bz-push-gateway}"
DATA_DIR="${DATA_DIR:-/var/lib/bz-push-gateway}"
NO_SYSTEMD="${NO_SYSTEMD:-0}"           # 1 = ne pas installer/démarrer le service (tests)
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
GATEWAY_SRC="${GATEWAY_SRC:-$SCRIPT_DIR/../push-gateway}"
TEST_EXTS=(7001 7002)
PUBLIC_PORT=8443
LOCAL_PORT=8095

say()  { printf '\n\033[1;33m▶ %s\033[0m\n' "$1"; }
ok()   { printf '  ✅ %s\n' "$1"; }
warn() { printf '  ⚠️  %s\n' "$1"; }
die()  { printf '\n❌ %s\n' "$1" >&2; exit 1; }

[[ $EUID -eq 0 || -n "${ASTERISK_ETC:-}" ]] || die "Lance-le en root : sudo $0 $*"
[[ -n "$FIREBASE_JSON" ]] || die "Usage : sudo $0 /chemin/firebase-service-account.json [IP]"
[[ -r "$FIREBASE_JSON" ]] || die "Fichier Firebase introuvable : $FIREBASE_JSON"
grep -q '"private_key"' "$FIREBASE_JSON" && grep -q '"client_email"' "$FIREBASE_JSON" \
  || die "$FIREBASE_JSON n'est pas un compte de service Firebase (il manque private_key / client_email)"
[[ -f "$GATEWAY_SRC/src/server.js" ]] || die "Dossier push-gateway introuvable ($GATEWAY_SRC) : copie-le à côté de asterisk-test/"
[[ -f "$ETC/keys/bz-test.pem" ]] || die "Certificat de test absent : lance d'abord setup-webrtc-test.sh"

say "1. Vérifications"
command -v node >/dev/null || die "Node.js n'est pas installé. Debian/Ubuntu :
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" -ge 20 ]] || die "Node.js $NODE_MAJOR trop ancien : il faut la version 20 ou plus"
ok "Node.js $(node -v)"
if $AST -rx "core show version" >/dev/null 2>&1; then
  $AST -rx "module show like func_curl" | grep -q func_curl \
    && ok "module func_curl d'Asterisk présent" \
    || die "Le module func_curl d'Asterisk n'est pas chargé (paquet asterisk-modules / libcurl) : asterisk -rx \"module load func_curl.so\""
else
  warn "Asterisk ne répond pas : vérifications du module func_curl ignorées"
fi

say "2. Passerelle push"
mkdir -p "$INSTALL_DIR" "$CONF_DIR" "$DATA_DIR"
cp -r "$GATEWAY_SRC/src" "$GATEWAY_SRC/package.json" "$INSTALL_DIR/"
cp "$FIREBASE_JSON" "$CONF_DIR/firebase-service-account.json"
cp "$ETC/keys/bz-test.pem" "$CONF_DIR/tls.pem"
cp "$ETC/keys/bz-test.key" "$CONF_DIR/tls.key"

ENV_FILE="$CONF_DIR/gateway.env"
# Secrets conservés d'un passage à l'autre (sinon les jetons des téléphones changeraient)
old() { [[ -f "$ENV_FILE" ]] && sed -n "s/^$1=//p" "$ENV_FILE" | head -1 || true; }
WAKE_KEY="$(old WAKE_KEY)";       WAKE_KEY="${WAKE_KEY:-$(openssl rand -hex 24)}"
PUSH_SECRET="$(old PUSH_SECRET)"; PUSH_SECRET="${PUSH_SECRET:-$(openssl rand -hex 32)}"
cat > "$ENV_FILE" <<EOF
# Généré par setup-push-test.sh (BZ Télécom)
PUBLIC_URL=https://$IP:$PUBLIC_PORT
SIP_DOMAIN=$IP
WAKE_KEY=$WAKE_KEY
PUSH_SECRET=$PUSH_SECRET
HOST=127.0.0.1
PORT=$LOCAL_PORT
PUBLIC_TLS_PORT=$PUBLIC_PORT
PUBLIC_HOST=0.0.0.0
TLS_CERT_FILE=$CONF_DIR/tls.pem
TLS_KEY_FILE=$CONF_DIR/tls.key
DATA_FILE=$DATA_DIR/devices.json
FCM_SERVICE_ACCOUNT_FILE=$CONF_DIR/firebase-service-account.json
EOF
SERVICE_USER=root
id asterisk >/dev/null 2>&1 && SERVICE_USER=asterisk
chown -R "$SERVICE_USER": "$CONF_DIR" "$DATA_DIR" 2>/dev/null || true
chmod 700 "$CONF_DIR"; chmod 600 "$CONF_DIR"/*
ok "installée dans $INSTALL_DIR (configuration : $ENV_FILE)"

if [[ "$NO_SYSTEMD" != "1" ]]; then
  cat > /etc/systemd/system/bz-push-gateway.service <<EOF
[Unit]
Description=BZ Télécom - passerelle de notifications push (test)
After=network-online.target
Wants=network-online.target

[Service]
User=$SERVICE_USER
EnvironmentFile=$ENV_FILE
WorkingDirectory=$INSTALL_DIR
ExecStart=$(command -v node) src/server.js
Restart=always
RestartSec=2
AmbientCapabilities=CAP_NET_BIND_SERVICE

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable bz-push-gateway >/dev/null 2>&1
  systemctl restart bz-push-gateway
  sleep 2
  if curl -fsS "http://127.0.0.1:$LOCAL_PORT/health" >/dev/null 2>&1; then ok "service bz-push-gateway démarré"
  else warn "le service ne répond pas : journalctl -u bz-push-gateway -n 30"; fi
  curl -fsSk "https://127.0.0.1:$PUBLIC_PORT/health" >/dev/null 2>&1 && ok "HTTPS public actif sur le port $PUBLIC_PORT" \
    || warn "HTTPS public inactif sur $PUBLIC_PORT : journalctl -u bz-push-gateway -n 30"
fi

say "3. Plan de numérotation : réveil avant de faire sonner"
cat > "$ETC/extensions_bz_push.conf" <<'EOF'
; ==== Généré par setup-push-test.sh (BZ Télécom) ====
; Appelé par le contexte bz-test : réveille les mobiles de l'extension par push, attend qu'ils
; soient connectés (ou BZ_WAKE_MAX s), puis fait sonner tous les appareils de l'extension.
[bz-push-wake]
exten => _X.,1,NoOp(BZ push : appel pour ${EXTEN} de ${CALLERID(num)})
 same => n,Set(BZ_URL=@@URL@@)
 same => n,Set(BZ_KEY=@@KEY@@)
 same => n,Set(BZ_WAKE_MAX=25)
 same => n,Ringing()
 same => n,Set(BZ_EXT=${EXTEN})
 same => n,Set(BZ_BEFORE=${PJSIP_DIAL_CONTACTS(${BZ_EXT})})
 same => n,Set(BZ_ID=${CURL(${BZ_URL}/v1/wake,key=${BZ_KEY}&ext=${BZ_EXT}&from=${URIENCODE(${CALLERID(num)})}&name=${URIENCODE(${CALLERID(name)})})})
 same => n,GotoIf($["${BZ_ID}" = "none" | "${BZ_ID}" = ""]?dial)
 same => n,Set(CHANNEL(hangup_handler_push)=bz-push-hangup,s,1(${BZ_ID}))
 same => n,Set(BZ_I=0)
 same => n(wait),Set(BZ_ST=${CURL(${BZ_URL}/v1/calls/${BZ_ID}?key=${BZ_KEY})})
 same => n,GotoIf($["${BZ_ST}" = "ready"]?settle)
 same => n,GotoIf($["${BZ_ST}" = "declined"]?busy)
 same => n,GotoIf($["${PJSIP_DIAL_CONTACTS(${BZ_EXT})}" != "${BZ_BEFORE}"]?settle)
 same => n,Wait(0.5)
 same => n,Set(BZ_I=$[${BZ_I} + 1])
 same => n,GotoIf($[${BZ_I} < $[${BZ_WAKE_MAX} * 2]]?wait)
 same => n,NoOp(BZ push : délai de réveil dépassé pour ${BZ_EXT})
 same => n(settle),Wait(0.3)
 same => n(dial),Set(BZ_DS=${PJSIP_DIAL_CONTACTS(${BZ_EXT})})
 same => n,GotoIf($["${BZ_DS}" = ""]?unavail)
 same => n,Dial(${BZ_DS},30)
 same => n,GotoIf(${DIALPLAN_EXISTS(bz-test-after,${BZ_EXT},1)}?bz-test-after,${BZ_EXT},1)
 same => n,Hangup()
 same => n(busy),NoOp(BZ push : refusé depuis le mobile)
 same => n,Set(DIALSTATUS=BUSY)
 same => n,GotoIf(${DIALPLAN_EXISTS(bz-test-after,${BZ_EXT},1)}?bz-test-after,${BZ_EXT},1)
 same => n,Busy(5)
 same => n(unavail),NoOp(BZ push : aucun appareil joignable)
 same => n,GotoIf(${DIALPLAN_EXISTS(bz-test-after,${BZ_EXT},1)}?bz-test-after,${BZ_EXT},1)
 same => n,Congestion(5)

[bz-push-hangup]
exten => s,1,GotoIf($["${DIALSTATUS}" = "ANSWER"]?done)
 same => n,Set(BZ_R=${CURL(@@URL@@/v1/calls/${ARG1}/cancel,key=@@KEY@@)})
 same => n(done),Return()
EOF
sed -i "s#@@URL@@#http://127.0.0.1:$LOCAL_PORT#g; s#@@KEY@@#$WAKE_KEY#g" "$ETC/extensions_bz_push.conf"
chmod 640 "$ETC/extensions_bz_push.conf"; id asterisk >/dev/null 2>&1 && chown asterisk: "$ETC/extensions_bz_push.conf" || true
grep -qxF "#include extensions_bz_push.conf" "$ETC/extensions.conf" \
  || printf '\n; Ajouté par setup-push-test.sh (BZ Télécom)\n#include extensions_bz_push.conf\n' >> "$ETC/extensions.conf"
# Contexte bz-test d'une version précédente du script WebRTC : ajoute le passage par le réveil
if [[ -f "$ETC/extensions_bz_test.conf" ]] && ! grep -q "bz-push-wake" "$ETC/extensions_bz_test.conf"; then
  sed -i 's#^ same => n,Dial(PJSIP/${EXTEN},30)# same => n,GotoIf(${DIALPLAN_EXISTS(bz-push-wake,${EXTEN},1)}?bz-push-wake,${EXTEN},1)\n same => n,Dial(PJSIP/${EXTEN},30)#' "$ETC/extensions_bz_test.conf"
  ok "contexte bz-test mis à jour"
fi
$AST -rx "dialplan reload" >/dev/null 2>&1 && ok "plan de numérotation rechargé" || warn "à faire : asterisk -rx \"dialplan reload\""

say "4. Pare-feu"
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow $PUBLIC_PORT/tcp >/dev/null && ok "ufw : $PUBLIC_PORT/tcp ouvert"
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port=$PUBLIC_PORT/tcp >/dev/null && firewall-cmd --reload >/dev/null && ok "firewalld : $PUBLIC_PORT/tcp ouvert"
else
  ok "aucun pare-feu actif détecté"
fi

# ------------------------------------------------------------------------------------------
PASS_FILE="$ETC/pjsip_bz_test.conf"
pass_of() { awk -v s="[$1-auth]" '$0==s{f=1;next} /^\[/{f=0} f && /^password=/{sub(/^password=/,"");print;exit}' "$PASS_FILE" 2>/dev/null || true; }
token_of() { printf '%s' "$1@$IP" | tr 'A-Z' 'a-z' | openssl dgst -sha256 -hmac "$PUSH_SECRET" | awk '{print $NF}'; }

echo
echo "════════════════════ Configuration des téléphones ════════════════════"
echo "  Dans l'app : Réglages → 2. Scanner un code QR (ou coller le texte JSON ci-dessous)."
echo "  Le jeton push autorise l'app à être réveillée pour cette extension."
for e in "${TEST_EXTS[@]}"; do
  JSON="{\"username\":\"$e\",\"password\":\"$(pass_of "$e")\",\"domain\":\"$IP\",\"wssUrl\":\"wss://$IP:8089/ws\",\"pushUrl\":\"https://$IP:$PUBLIC_PORT\",\"pushToken\":\"$(token_of "$e")\"}"
  echo
  echo "  ── Extension $e ──"
  echo "  $JSON"
  command -v qrencode >/dev/null && qrencode -t ANSIUTF8 -m 2 "$JSON"
done
echo
echo "  Test : ferme l'app Android (balaie-la des apps récentes), verrouille le téléphone,"
echo "  puis appelle l'extension depuis le PC. Suivi : journalctl -u bz-push-gateway -f"
