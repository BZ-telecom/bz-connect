#!/usr/bin/env bash
# ==========================================================================================
#  BZ Télécom — prépare un serveur Asterisk de TEST pour l'app (WebRTC / WSS)
#
#  Usage (sur le serveur, en root) :   sudo ./setup-webrtc-test.sh [IP]     (défaut 192.168.2.160)
#
#  Ce que fait le script (relançable sans risque, sauvegarde chaque fichier modifié) :
#    1. certificat auto-signé valable pour l'IP du serveur (/etc/asterisk/keys/bz-test.*)
#    2. http.conf : serveur HTTPS/WSS d'Asterisk sur le port 8089
#    3. rtp.conf  : ICE activé (nécessaire au WebRTC)
#    4. pjsip_bz_test.conf : transport WSS (si absent) + 2 extensions de test 7001 et 7002
#    5. extensions_bz_test.conf : contexte « bz-test » (appels entre extensions, écho au *43,
#       messagerie vocale au *97, voyants BLF), boîtes vocales de test (voicemail.conf)
#    6. pare-feu (ufw / firewalld) : 8089/tcp et 10000-20000/udp
#    7. redémarrage d'Asterisk (après confirmation) et vérifications
#  Les extensions existantes (ex. 6004) ne sont PAS modifiées.
#  Pour FreePBX : ne pas utiliser ce script (voir docs/FREEPBX.md).
# ==========================================================================================
set -euo pipefail

IP="${1:-192.168.2.160}"
ETC="${ASTERISK_ETC:-/etc/asterisk}"
AST="${AST:-asterisk}"
ASSUME_YES="${ASSUME_YES:-0}"   # 1 = ne pas poser de question
NO_RESTART="${NO_RESTART:-0}"   # 1 = ne pas redémarrer Asterisk (tests)
STAMP="$(date +%Y%m%d-%H%M%S)"
TEST_EXTS=(7001 7002)

say()  { printf '\n\033[1;33m▶ %s\033[0m\n' "$1"; }
ok()   { printf '  ✅ %s\n' "$1"; }
warn() { printf '  ⚠️  %s\n' "$1"; }

if [[ $EUID -ne 0 && -z "${ASTERISK_ETC:-}" ]]; then echo "Lance-le en root : sudo $0 $IP" >&2; exit 1; fi
if [[ -z "${ASTERISK_ETC:-}" ]] && { [[ -f /etc/freepbx.conf ]] || command -v fwconsole >/dev/null 2>&1; }; then
  echo "FreePBX détecté : il réécrirait ces fichiers. Configure plutôt via l'interface (docs/FREEPBX.md)." >&2
  exit 1
fi
[[ -d "$ETC" ]] || { echo "Dossier $ETC introuvable : Asterisk est-il installé ?" >&2; exit 1; }
command -v openssl >/dev/null || { echo "openssl est requis" >&2; exit 1; }

backup() { if [[ -f "$1" && ! -f "$1.bak-$STAMP" ]]; then cp -p "$1" "$1.bak-$STAMP"; fi; }
# Écrit en conservant le propriétaire et les droits du fichier existant
replace_content() { cat "$2" > "$1"; rm -f "$2"; }

# set_key FICHIER SECTION CLÉ VALEUR : fixe « CLÉ=VALEUR » dans [SECTION] (les lignes commentées sont gardées)
set_key() {
  local f="$1" sec="$2" key="$3" val="$4"
  [[ -f "$f" ]] || : > "$f"
  grep -q "^\[$sec\]" "$f" || printf '\n[%s]\n' "$sec" >> "$f"
  awk -v sec="$sec" -v key="$key" -v val="$val" '
    BEGIN { hdr = "^\\[" sec "\\]"; kre = "^[ \t]*" key "[ \t]*=" }
    $0 ~ hdr       { print; print key "=" val; insec = 1; next }
    /^\[/          { insec = 0 }
    insec && $0 ~ kre { next }          # ancienne valeur active : remplacée
    { print }
  ' "$f" > "$f.tmp"
  replace_content "$f" "$f.tmp"
}

add_include() {   # add_include FICHIER LIGNE
  grep -qxF "$2" "$1" 2>/dev/null || { backup "$1"; printf '\n; Ajouté par setup-webrtc-test.sh (BZ Télécom)\n%s\n' "$2" >> "$1"; }
}

# ------------------------------------------------------------------------------------------
say "1. Certificat pour $IP"
mkdir -p "$ETC/keys"
KEY="$ETC/keys/bz-test.key"; CRT="$ETC/keys/bz-test.pem"
if [[ -f "$CRT" ]] && openssl x509 -in "$CRT" -noout -ext subjectAltName 2>/dev/null | grep -q "IP Address:$IP"; then
  ok "certificat existant conservé ($CRT)"
else
  openssl req -x509 -newkey rsa:2048 -nodes -days 825 -sha256 \
    -keyout "$KEY" -out "$CRT" -subj "/CN=$IP" \
    -addext "subjectAltName=IP:$IP" -addext "extendedKeyUsage=serverAuth" 2>/dev/null
  ok "certificat créé : $CRT (valide 825 jours)"
fi
chmod 600 "$KEY"
id asterisk >/dev/null 2>&1 && chown -R asterisk: "$ETC/keys" || true

# ------------------------------------------------------------------------------------------
say "2. http.conf : HTTPS / WSS sur le port 8089"
backup "$ETC/http.conf"
for kv in "enabled=yes" "bindaddr=0.0.0.0" "bindport=8088" "tlsenable=yes" \
          "tlsbindaddr=0.0.0.0:8089" "tlscertfile=$CRT" "tlsprivatekey=$KEY"; do
  set_key "$ETC/http.conf" general "${kv%%=*}" "${kv#*=}"
done
ok "http.conf mis à jour (sauvegarde : http.conf.bak-$STAMP)"

say "3. rtp.conf : ICE"
backup "$ETC/rtp.conf"
set_key "$ETC/rtp.conf" general icesupport yes
grep -q '^[ \t]*rtpstart' "$ETC/rtp.conf" || set_key "$ETC/rtp.conf" general rtpstart 10000
grep -q '^[ \t]*rtpend'   "$ETC/rtp.conf" || set_key "$ETC/rtp.conf" general rtpend 20000
ok "icesupport=yes"

# ------------------------------------------------------------------------------------------
say "4. Extensions de test ${TEST_EXTS[*]}"
TEST_PJSIP="$ETC/pjsip_bz_test.conf"
# Mots de passe conservés d'un passage à l'autre
old_pass() { awk -v s="[$1-auth]" '$0==s{f=1;next} /^\[/{f=0} f && /^password=/{sub(/^password=/,"");print;exit}' "$TEST_PJSIP" 2>/dev/null || true; }
gen_pass() { openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 14; }

# Transport WSS : seulement s'il n'en existe pas déjà un (un seul est autorisé)
HAS_WSS="$(grep -lE '^[ \t]*protocol[ \t]*=[ \t]*wss' "$ETC"/pjsip*.conf 2>/dev/null | grep -v pjsip_bz_test.conf || true)"

declare -A PASS
for e in "${TEST_EXTS[@]}"; do p="$(old_pass "$e")"; PASS[$e]="${p:-$(gen_pass)}"; done

{
  echo "; ==== Généré par setup-webrtc-test.sh (BZ Télécom) — extensions WebRTC de TEST ===="
  echo "; Relancer le script régénère ce fichier (les mots de passe sont conservés)."
  if [[ -z "$HAS_WSS" ]]; then
    printf '\n[transport-bz-wss]\ntype=transport\nprotocol=wss\nbind=0.0.0.0\n'
  else
    printf '\n; Transport WSS déjà défini dans : %s\n' "$(echo $HAS_WSS | xargs -n1 basename | tr '\n' ' ')"
  fi
  for e in "${TEST_EXTS[@]}"; do
    cat <<EOF

[$e]
type=endpoint
context=bz-test
disallow=all
allow=opus,ulaw,alaw
auth=$e-auth
aors=$e
; Pas de « callerid » fixe : le nom choisi dans le profil de l'app (en-tête From) est transmis
webrtc=yes
dtls_auto_generate_cert=yes
; Appareils derrière un NAT (émulateur Android, 4G, Wi-Fi d'hôtel) : renvoyer le son
; et la signalisation à l'adresse d'où ils arrivent réellement
rtp_symmetric=yes
force_rport=yes
rewrite_contact=yes
direct_media=no

[$e-auth]
type=auth
auth_type=userpass
username=$e
password=${PASS[$e]}

[$e]
type=aor
mailboxes=$e@bztest
max_contacts=5
remove_existing=yes
qualify_frequency=30
EOF
  done
} > "$TEST_PJSIP"
chmod 640 "$TEST_PJSIP"; id asterisk >/dev/null 2>&1 && chown asterisk: "$TEST_PJSIP" || true
add_include "$ETC/pjsip.conf" "#include pjsip_bz_test.conf"
[[ -z "$HAS_WSS" ]] && ok "transport WSS ajouté" || ok "transport WSS existant réutilisé"
ok "extensions ${TEST_EXTS[*]} écrites dans pjsip_bz_test.conf"

say "5. Plan de numérotation et messagerie vocale de test"
# Boîtes vocales (contexte « bztest », mot de passe 1234) : ajoutées une seule fois
if [[ -f "$ETC/voicemail.conf" ]] || [[ ! -e "$ETC/voicemail.conf" ]]; then
  touch "$ETC/voicemail.conf"
  if ! grep -q "^\[bztest\]" "$ETC/voicemail.conf"; then
    backup "$ETC/voicemail.conf"
    { printf '\n; Ajouté par setup-webrtc-test.sh (BZ Télécom) — boîtes vocales de test (NIP 1234)\n[bztest]\n'
      for e in "${TEST_EXTS[@]}"; do printf '%s => 1234,Test BZ %s\n' "$e" "$e"; done; } >> "$ETC/voicemail.conf"
  fi
  ok "boîtes vocales ${TEST_EXTS[*]} (NIP 1234)"
fi
cat > "$ETC/extensions_bz_test.conf" <<'EOF'
; ==== Généré par setup-webrtc-test.sh (BZ Télécom) ====
; Mêmes codes que FreePBX, pour tester l'app sans FreePBX :
;   *78 / *79 / *76   ne pas déranger : activer / désactiver / basculer
;   *72NUM / *73      renvoi toujours      *90NUM / *91  renvoi si occupé
;   *52NUM / *53      renvoi si pas de réponse
;   *351 / *352 / *353  statut disponible / absent / ne pas déranger (vu par les collègues)
;   *97 messagerie vocale · *43 test d'écho
[bz-test]
; Voyants (BLF) + statut choisi par la personne (CustomPresence)
exten => 7001,hint,PJSIP/7001,CustomPresence:7001
exten => 7002,hint,PJSIP/7002,CustomPresence:7002
exten => 6004,hint,PJSIP/6004,CustomPresence:6004
; *43 : test d'écho — tu t'entends parler (vérifie micro, haut-parleur et ports RTP)
exten => *43,1,Answer()
 same => n,Wait(1)
 same => n,Echo()
 same => n,Hangup()
; *97 : consulter sa messagerie vocale (sans NIP depuis son propre poste)
exten => *97,1,Answer()
 same => n,VoiceMailMain(${CALLERID(num)}@bztest,s)
 same => n,Hangup()
; Ne pas déranger
exten => *78,1,Answer()
 same => n,Set(DB(DND/${CALLERID(num)})=YES)
 same => n,Goto(bz-test-ok,s,1)
exten => *79,1,Answer()
 same => n,Set(DBDEL_R=${DB_DELETE(DND/${CALLERID(num)})})
 same => n,Goto(bz-test-ok,s,1)
exten => *76,1,GotoIf($["${DB(DND/${CALLERID(num)})}" = "YES"]?*79,1:*78,1)
; Renvois d'appel
exten => _*72X.,1,Answer()
 same => n,Set(DB(CF/${CALLERID(num)})=${EXTEN:3})
 same => n,Goto(bz-test-ok,s,1)
exten => *73,1,Answer()
 same => n,Set(DBDEL_R=${DB_DELETE(CF/${CALLERID(num)})})
 same => n,Goto(bz-test-ok,s,1)
exten => _*90X.,1,Answer()
 same => n,Set(DB(CFB/${CALLERID(num)})=${EXTEN:3})
 same => n,Goto(bz-test-ok,s,1)
exten => *91,1,Answer()
 same => n,Set(DBDEL_R=${DB_DELETE(CFB/${CALLERID(num)})})
 same => n,Goto(bz-test-ok,s,1)
exten => _*52X.,1,Answer()
 same => n,Set(DB(CFU/${CALLERID(num)})=${EXTEN:3})
 same => n,Goto(bz-test-ok,s,1)
exten => *53,1,Answer()
 same => n,Set(DBDEL_R=${DB_DELETE(CFU/${CALLERID(num)})})
 same => n,Goto(bz-test-ok,s,1)
; Statut (présence) vu par les collègues dans leurs contacts
exten => *351,1,Answer()
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=available,,)
 same => n,Goto(bz-test-ok,s,1)
exten => *352,1,Answer()
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=away,,)
 same => n,Goto(bz-test-ok,s,1)
exten => *353,1,Answer()
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=dnd,,)
 same => n,Goto(bz-test-ok,s,1)
; Appel vers n'importe quelle extension PJSIP (7001, 7002, 6004…)
exten => _X.,1,NoOp(BZ test : appel de ${CALLERID(num)} vers ${EXTEN})
 ; Ne pas déranger : directement à la messagerie vocale
 same => n,GotoIf($["${DB(DND/${EXTEN})}" = "YES"]?dnd)
 ; Renvoi toujours
 same => n,GotoIf($["${DB(CF/${EXTEN})}" != ""]?cf)
 ; Réveil des mobiles par push si setup-push-test.sh est installé (sinon : appel direct)
 same => n,GotoIf(${DIALPLAN_EXISTS(bz-push-wake,${EXTEN},1)}?bz-push-wake,${EXTEN},1)
 same => n,Dial(PJSIP/${EXTEN},${IF($["${DB(CFU/${EXTEN})}" != ""]?20:30)})
 same => n,Goto(bz-test-after,${EXTEN},1)
 same => n(dnd),Set(DIALSTATUS=BUSY)
 same => n,Goto(bz-test-vm,${EXTEN},1)
 same => n(cf),Dial(Local/${DB(CF/${EXTEN})}@bz-test,60)
 same => n,Hangup()

; Confirmation d'un code de service : un bip, puis on raccroche
[bz-test-ok]
exten => s,1,Wait(0.3)
 same => n,Playback(beep)
 same => n,Hangup()

; Après Dial : occupé / pas de réponse → renvoi éventuel, sinon messagerie vocale
[bz-test-after]
exten => _X.,1,GotoIf($["${DIALSTATUS}" = "BUSY" & "${DB(CFB/${EXTEN})}" != ""]?busy)
 same => n,GotoIf($["${DIALSTATUS}" != "BUSY" & "${DB(CFU/${EXTEN})}" != ""]?noanswer)
 same => n,Goto(bz-test-vm,${EXTEN},1)
 same => n(busy),Dial(Local/${DB(CFB/${EXTEN})}@bz-test,60)
 same => n,Hangup()
 same => n(noanswer),Dial(Local/${DB(CFU/${EXTEN})}@bz-test,60)
 same => n,Hangup()

; Messagerie vocale (si la boîte existe)
[bz-test-vm]
exten => _X.,1,GotoIf($["${VM_INFO(${EXTEN}@bztest,exists)}" != "1"]?end)
 same => n,VoiceMail(${EXTEN}@bztest,${IF($["${DIALSTATUS}" = "BUSY"]?b:u)})
 same => n(end),Hangup()
EOF
id asterisk >/dev/null 2>&1 && chown asterisk: "$ETC/extensions_bz_test.conf" || true
add_include "$ETC/extensions.conf" "#include extensions_bz_test.conf"
ok "contexte bz-test (écho *43, messagerie *97, ne pas déranger *78/*79, renvois *72/*90/*52, statut *351-*353)"

# ------------------------------------------------------------------------------------------
say "6. Pare-feu"
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow 8089/tcp >/dev/null && ufw allow 10000:20000/udp >/dev/null && ok "ufw : 8089/tcp et 10000-20000/udp ouverts"
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port=8089/tcp --add-port=10000-20000/udp >/dev/null && firewall-cmd --reload >/dev/null \
    && ok "firewalld : 8089/tcp et 10000-20000/udp ouverts"
else
  ok "aucun pare-feu actif détecté (ufw / firewalld)"
fi

# ------------------------------------------------------------------------------------------
say "7. Redémarrage d'Asterisk"
if [[ "$NO_RESTART" == "1" ]]; then
  warn "redémarrage ignoré (NO_RESTART=1)"
else
  answer="o"
  if [[ "$ASSUME_YES" != "1" ]]; then
    read -r -p "  Redémarrer Asterisk maintenant ? Les appels en cours seront coupés. [o/N] " answer || true
  fi
  if [[ "$answer" =~ ^[oOyY] ]]; then
    systemctl restart asterisk && sleep 4 && ok "Asterisk redémarré"
  else
    warn "à faire plus tard : sudo systemctl restart asterisk"
  fi
fi

say "Vérifications"
if $AST -rx "core show version" >/dev/null 2>&1; then
  $AST -rx "http show status" | grep -qi "HTTPS.*Enabled\|Enabled.*HTTPS\|8089" && ok "HTTPS/WSS actif sur 8089" || warn "HTTPS inactif : vérifier $ETC/http.conf puis redémarrer"
  $AST -rx "pjsip show transports" | grep -qi wss && ok "transport WSS chargé" || warn "transport WSS non chargé (redémarrage nécessaire ?)"
  for e in "${TEST_EXTS[@]}"; do
    $AST -rx "pjsip show endpoint $e" | grep -q "Endpoint:" && ok "extension $e chargée" || warn "extension $e non chargée"
  done
  ep="$($AST -rx 'pjsip show endpoint 6004' 2>/dev/null || true)"
  if grep -q "Endpoint:" <<<"$ep"; then
    grep -qE "webrtc *: *yes" <<<"$ep" && ok "6004 existe et est en WebRTC" || warn "6004 existe mais n'est pas en WebRTC (ajouter webrtc=yes)"
  fi
else
  warn "Asterisk ne répond pas à « $AST -rx » : vérifier qu'il tourne (systemctl status asterisk)"
fi

# ------------------------------------------------------------------------------------------
WSS="wss://$IP:8089/ws"
echo
echo "════════════════════ Comptes de test ════════════════════"
echo "  1) Sur chaque appareil, ouvre d'abord : https://$IP:8089/httpstatus"
echo "     et accepte le certificat (Avancé → Continuer)."
echo "  2) Dans l'app : Réglages → 3. Configuration manuelle (ou scanne le QR ci-dessous)"
echo
for e in "${TEST_EXTS[@]}"; do
  printf '  Extension %s   mot de passe : %s   domaine : %s   WSS : %s\n' "$e" "${PASS[$e]}" "$IP" "$WSS"
done
echo
echo "  Test : appelle *43 (écho), puis appelle 7002 depuis 7001."
if command -v qrencode >/dev/null; then
  for e in "${TEST_EXTS[@]}"; do
    echo; echo "  ── Code QR de l'extension $e (Réglages → 2. Scanner un code QR) ──"
    qrencode -t ANSIUTF8 -m 2 "{\"displayName\":\"Test BZ $e\",\"username\":\"$e\",\"password\":\"${PASS[$e]}\",\"domain\":\"$IP\",\"wssUrl\":\"$WSS\"}"
  done
else
  echo "  (Installe qrencode pour afficher des codes QR à scanner : apt install qrencode)"
fi
