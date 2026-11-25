#!/usr/bin/env bash
# =============================================================================================
#  Bz Direct — durcissement d'un Asterisk configuré à la main (pas FreePBX)
#
#  Ce que fait ce script (une copie de sauvegarde de chaque fichier modifié est gardée) :
#    1. Port 8088 (HTTP NON chiffré) : limité à la machine elle-même (127.0.0.1).
#       Le port 8089 (HTTPS / WSS) utilisé par l'app reste ouvert.
#    2. Désactive ce qui n'est pas utilisé par Bz Direct et était visible sur le réseau :
#       ARI (/ari), provisioning de téléphones (/phoneprov), métriques Prometheus (/metrics).
#    3. Journal de sécurité d'Asterisk + fail2ban : une adresse qui se trompe de mot de passe
#       SIP 5 fois en 10 min est bloquée 1 h (les robots qui scannent Internet le font en continu).
#    4. Vérifie la force des mots de passe des extensions (sans les afficher).
#    5. Affiche les règles de pare-feu recommandées (rien n'est bloqué automatiquement,
#       pour ne pas te couper l'accès SSH).
#
#  Utilisation :  sudo bash harden-asterisk.sh
#  Options :      KEEP_ARI=1 (garder ARI) · NO_FAIL2BAN=1 (ne pas installer fail2ban)
#  FreePBX : n'utilise PAS ce script ; active plutôt le module Pare-feu (Firewall) et
#            « Responsive Firewall » dans l'interface FreePBX.
# =============================================================================================
set -euo pipefail

ETC="${ASTERISK_ETC:-/etc/asterisk}"
AST="${AST:-asterisk}"
F2B="${FAIL2BAN_DIR:-/etc/fail2ban}"
STAMP="$(date +%Y%m%d-%H%M%S)"

ok() { echo "  ✔ $*"; }
warn() { echo "  ⚠ $*"; }
say() { echo; echo "== $*"; }
backup() { [[ -f "$1" ]] && cp -a "$1" "$1.bak-$STAMP" || true; }

[[ ${EUID:-$(id -u)} -eq 0 || -n "${ASTERISK_ETC:-}" ]] || { echo "Lance-le avec sudo : sudo bash $0"; exit 1; }
if [[ -d /etc/freepbx.conf || -f /etc/freepbx.conf ]]; then
  echo "FreePBX détecté : utilise son module Pare-feu au lieu de ce script."; exit 1
fi
"$AST" -rx "core show version" >/dev/null 2>&1 || { echo "Asterisk ne répond pas (est-il démarré ?)"; exit 1; }

# Met « cle=valeur » dans la section [section] d'un fichier .conf (remplace ou ajoute).
set_conf() {
  local file="$1" section="$2" key="$3" value="$4"
  [[ -f "$file" ]] || printf '[%s]\n' "$section" >"$file"
  grep -q "^\[$section\]" "$file" || printf '\n[%s]\n' "$section" >>"$file"
  awk -v sec="[$section]" -v key="$key" -v val="$value" '
    BEGIN { insec = 0; done = 0 }
    /^\[/ { if (insec && !done) { print key "=" val; done = 1 } insec = ($0 == sec) }
    insec && $0 ~ "^[ \t;]*" key "[ \t]*=" { if (!done) { print key "=" val; done = 1 } next }
    { print }
    END { if (insec && !done) print key "=" val }
  ' "$file" >"$file.tmp" && mv "$file.tmp" "$file"
}

# ---------------------------------------------------------------------------------- 1. HTTP
say "1. Port 8088 (HTTP non chiffré) limité à la machine"
backup "$ETC/http.conf"
set_conf "$ETC/http.conf" general bindaddr 127.0.0.1
ok "http.conf : bindaddr=127.0.0.1 (le 8089 HTTPS/WSS de l'app ne change pas)"

# --------------------------------------------------------------------- 2. modules inutilisés
say "2. Fonctions web inutilisées désactivées"
if [[ "${KEEP_ARI:-0}" != "1" ]]; then
  backup "$ETC/ari.conf"
  set_conf "$ETC/ari.conf" general enabled no
  ok "ARI désactivé (ari.conf : enabled=no) — KEEP_ARI=1 pour le garder"
fi
backup "$ETC/modules.conf"
[[ -f "$ETC/modules.conf" ]] || printf '[modules]\nautoload=yes\n' >"$ETC/modules.conf"
for m in res_phoneprov.so res_prometheus.so; do
  if ! grep -q "^noload *=> *$m" "$ETC/modules.conf"; then
    printf 'noload => %s ; désactivé par harden-asterisk.sh (Bz Direct)\n' "$m" >>"$ETC/modules.conf"
  fi
  "$AST" -rx "module unload $m" >/dev/null 2>&1 || true
done
ok "/phoneprov et /metrics désactivés"

# -------------------------------------------------------------------- 3. journal + fail2ban
say "3. Journal de sécurité et fail2ban"
backup "$ETC/logger.conf"
[[ -f "$ETC/logger.conf" ]] || printf '[general]\n\n[logfiles]\nconsole => notice,warning,error\nmessages => notice,warning,error\n' >"$ETC/logger.conf"
grep -q "^\[logfiles\]" "$ETC/logger.conf" || printf '\n[logfiles]\n' >>"$ETC/logger.conf"
if ! grep -qE "^security *=>" "$ETC/logger.conf"; then
  sed -i '/^\[logfiles\]/a security => security' "$ETC/logger.conf"
fi
ok "logger.conf : journal /var/log/asterisk/security"

if [[ "${NO_FAIL2BAN:-0}" != "1" ]]; then
  if ! command -v fail2ban-client >/dev/null 2>&1 && [[ -z "${FAIL2BAN_DIR:-}" ]]; then
    echo "  Installation de fail2ban…"
    DEBIAN_FRONTEND=noninteractive apt-get install -y fail2ban >/dev/null
  fi
  mkdir -p "$F2B/jail.d" /var/log/asterisk 2>/dev/null || true
  touch /var/log/asterisk/security /var/log/asterisk/messages 2>/dev/null || true
  cat >"$F2B/jail.d/bz-asterisk.conf" <<'JAIL'
# Ajouté par harden-asterisk.sh (Bz Direct)
[asterisk]
enabled  = true
port     = 5060,5061,8089
logpath  = /var/log/asterisk/security
           /var/log/asterisk/messages
maxretry = 5
findtime = 10m
bantime  = 1h
JAIL
  ok "fail2ban : 5 essais ratés en 10 min → blocage 1 h (ports 5060, 5061, 8089)"
  echo "    Débloquer une adresse : sudo fail2ban-client set asterisk unbanip 192.168.2.25"
fi

# -------------------------------------------------------------------- 4. mots de passe
say "4. Force des mots de passe des extensions"
for f in "$ETC"/pjsip*.conf; do
  [[ -f "$f" ]] || continue
  awk '
    /^\[/ { sec = $0; gsub(/[\[\]]/, "", sec); sub(/\(.*$/, "", sec) }
    /^[ \t]*password[ \t]*=/ {
      v = $0; sub(/^[^=]*=[ \t]*/, "", v); sub(/[ \t;].*$/, "", v)
      if (length(v) < 12 || v ~ /^[0-9]+$/) print sec
    }
  ' "$f"
done | sort -u | while read -r sec; do
  warn "mot de passe faible pour « $sec » (moins de 12 caractères ou seulement des chiffres)"
done
echo "    Conseil : 16 caractères aléatoires, par exemple : $(head -c 12 /dev/urandom | base64 | tr -d '/+=' | head -c 16)"

# -------------------------------------------------------------------- rechargement
say "Rechargement d'Asterisk"
"$AST" -rx "module reload http" >/dev/null 2>&1 || true
"$AST" -rx "module reload res_ari.so" >/dev/null 2>&1 || true
"$AST" -rx "logger reload" >/dev/null 2>&1 || true
if command -v systemctl >/dev/null 2>&1 && [[ "${NO_FAIL2BAN:-0}" != "1" && -z "${FAIL2BAN_DIR:-}" ]]; then
  systemctl enable --now fail2ban >/dev/null 2>&1 || true
  systemctl restart fail2ban >/dev/null 2>&1 || warn "fail2ban n'a pas redémarré : sudo journalctl -u fail2ban -n 30"
fi
"$AST" -rx "http show status" | sed 's/^/    /'

# -------------------------------------------------------------------- 5. pare-feu
say "5. Pare-feu recommandé (à appliquer toi-même)"
cat <<'FW'
    Ouvrir seulement :
      22/tcp            SSH (idéalement limité à ton adresse)
      8089/tcp          WSS de l'app Bz Direct
      10000-20000/udp   voix (RTP) — plage de rtp.conf
      5060-5061         seulement si des téléphones de bureau / trunks SIP en ont besoin
    Exemple avec ufw :
      sudo ufw allow 22/tcp && sudo ufw allow 8089/tcp && sudo ufw allow 10000:20000/udp
      sudo ufw enable
FW
echo
echo "Fini. Copies de sauvegarde : *.bak-$STAMP dans $ETC"
