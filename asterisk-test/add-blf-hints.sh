#!/usr/bin/env bash
# =============================================================================================
#  Bz Direct — voyants d'occupation (BLF) et Ne pas déranger (DND) sur un Asterisk configuré à la main
#
#  Asterisk ne donne l'état d'une extension (libre / ça sonne / en ligne) que s'il existe une
#  ligne « hint » pour elle, DANS LE CONTEXTE de l'endpoint qui demande l'état. Sans hint,
#  ni Bz Direct ni un Yealink / Grandstream ne peut afficher de voyant.
#
#  Ce script :
#    1. liste les endpoints PJSIP dont le nom est un numéro (7001, 7002, 6004…) ;
#    2. lit leur contexte (context / subscribe_context) ;
#    3. écrit /etc/asterisk/extensions_bz_blf.conf, dans chaque contexte :
#       - un hint par extension :
#           exten => 7001,hint,PJSIP/7001&Custom:DND7001,CustomPresence:7001
#         Custom:DND7001 : le voyant passe au rouge quand le poste est en DND (comme FreePBX,
#         vu aussi par les Yealink / Grandstream) ; CustomPresence : statut choisi dans l'app ;
#       - les codes de service, les mêmes que FreePBX :
#           *78 DND activé · *79 DND désactivé · *76 basculer
#           *351 disponible · *352 absent · *353 ne pas déranger (statut vu par les collègues)
#           *8 interception d'un appel qui sonne · **EXT interception d'un poste précis
#       - le parcage : transfert vers 70 → l'appel attend sur une place 71 à 78 (voyants dans
#         l'app), on le reprend en composant le numéro de la place
#    4. l'ajoute à extensions.conf (#include) et recharge le plan de numérotation.
#  On peut le relancer quand on ajoute des extensions : le fichier est régénéré.
#
#  Utilisation :  sudo bash add-blf-hints.sh
#  FreePBX : inutile, FreePBX crée déjà les hints.
# =============================================================================================
set -euo pipefail

ETC="${ASTERISK_ETC:-/etc/asterisk}"
AST="${AST:-asterisk}"
OUT="$ETC/extensions_bz_blf.conf"

[[ $EUID -eq 0 ]] || { echo "Lance-le avec sudo : sudo bash $0"; exit 1; }
"$AST" -rx "core show version" >/dev/null 2>&1 || { echo "Asterisk ne répond pas (est-il démarré ?)"; exit 1; }

# 1. Endpoints dont le nom est un numéro
mapfile -t EXTS < <("$AST" -rx "pjsip list endpoints" |
  awk '/^ *Endpoint:/ && $2 !~ /</ { split($2, a, "/"); print a[1] }' |
  grep -E '^[0-9]{2,6}$' | sort -u)
[[ ${#EXTS[@]} -gt 0 ]] || { echo "Aucune extension PJSIP trouvée (pjsip list endpoints)"; exit 1; }

# 2. Contexte de chaque endpoint (subscribe_context s'il est défini, sinon context)
declare -A CTX_EXTS=()
for e in "${EXTS[@]}"; do
  info="$("$AST" -rx "pjsip show endpoint $e")"
  sub="$(awk -F: '/^ *subscribe_context *:/ { gsub(/[ \t]/, "", $2); print $2; exit }' <<<"$info")"
  ctx="$(awk -F: '/^ *context *:/ { gsub(/[ \t]/, "", $2); print $2; exit }' <<<"$info")"
  c="${sub:-$ctx}"
  [[ -n "$c" ]] || continue
  CTX_EXTS[$c]+="$e "
done

# 3. Fichier des hints : chaque contexte reçoit un hint pour TOUTES les extensions
#    (un poste du contexte A peut surveiller un collègue du contexte B)
{
  echo "; ==== Généré par add-blf-hints.sh (Bz Direct) le $(date '+%Y-%m-%d %H:%M') — ne pas modifier à la main ===="
  echo "; Voyants d'occupation (BLF) : un hint par extension, dans le contexte des postes qui surveillent."
  for c in "${!CTX_EXTS[@]}"; do
    echo
    echo "[$c]"
    for e in "${EXTS[@]}"; do
      echo "exten => $e,hint,PJSIP/$e&Custom:DND$e,CustomPresence:$e"
    done
    cat <<'CODES'
; Ne pas déranger (DND) : mémorisé dans AstDB (DND/ext, comme FreePBX) + voyant + statut
exten => *78,1,Answer()
 same => n,Set(DB(DND/${CALLERID(num)})=YES)
 same => n,Set(DEVICE_STATE(Custom:DND${CALLERID(num)})=BUSY)
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=dnd,,)
 same => n,Playback(beep)
 same => n,Hangup()
exten => *79,1,Answer()
 same => n,Set(BZ_DEL=${DB_DELETE(DND/${CALLERID(num)})})
 same => n,Set(DEVICE_STATE(Custom:DND${CALLERID(num)})=NOT_INUSE)
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=available,,)
 same => n,Playback(beep)
 same => n,Hangup()
exten => *76,1,GotoIf($["${DB(DND/${CALLERID(num)})}" = "YES"]?*79,1:*78,1)
; Parcage (lot « bz » : 70, places 71-78) — voir res_parking.conf
include => bz-parkedcalls
; Interception : *8 = n'importe quel poste qui sonne · **7001 = le poste 7001
exten => *8,1,PickupChan(PJSIP/,p)
 same => n,Hangup()
exten => _**X.,1,PickupChan(PJSIP/${EXTEN:2}-,p)
 same => n,Hangup()
; Statut vu par les collègues
exten => *351,1,Answer()
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=available,,)
 same => n,Playback(beep)
 same => n,Hangup()
exten => *352,1,Answer()
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=away,,)
 same => n,Playback(beep)
 same => n,Hangup()
exten => *353,1,Answer()
 same => n,Set(PRESENCE_STATE(CustomPresence:${CALLERID(num)})=dnd,,)
 same => n,Playback(beep)
 same => n,Hangup()
CODES
  done
} >"$OUT"
id asterisk >/dev/null 2>&1 && chown asterisk: "$OUT" || true

# 3b. Lot de parcage « bz » (70 → 71-78) avec voyants (parkinghints)
if ! grep -q "^\[bz\]" "$ETC/res_parking.conf" 2>/dev/null; then
  [[ -f "$ETC/res_parking.conf" ]] && cp -a "$ETC/res_parking.conf" "$ETC/res_parking.conf.bak-$(date +%Y%m%d-%H%M%S)"
  [[ -f "$ETC/res_parking.conf" ]] || printf '[general]\n' >"$ETC/res_parking.conf"
  cat >>"$ETC/res_parking.conf" <<'PARK'

; Ajouté par add-blf-hints.sh (Bz Direct) : transférer vers 70 pour parquer, 71-78 pour reprendre
[bz]
parkext => 70
parkpos => 71-78
context => bz-parkedcalls
parkinghints => yes
findslot => next
parkingtime => 180
comebacktoorigin => yes
PARK
fi

# 3c. Messagerie vocale visuelle : Asterisk relit les boîtes (voyant à jour après une écoute dans l'app)
if [[ -f "$ETC/voicemail.conf" ]] && ! grep -q "^pollmailboxes" "$ETC/voicemail.conf"; then
  cp -a "$ETC/voicemail.conf" "$ETC/voicemail.conf.bak-$(date +%Y%m%d-%H%M%S)"
  sed -i '/^\[general\]/a pollmailboxes=yes\npollfreq=20' "$ETC/voicemail.conf"
fi

# 4. Inclusion dans extensions.conf (une seule fois) et rechargement
if ! grep -q "extensions_bz_blf.conf" "$ETC/extensions.conf"; then
  cp -a "$ETC/extensions.conf" "$ETC/extensions.conf.bak-$(date +%Y%m%d-%H%M%S)"
  printf '\n; Voyants BLF pour Bz Direct (add-blf-hints.sh)\n#include extensions_bz_blf.conf\n' >>"$ETC/extensions.conf"
fi
"$AST" -rx "module reload res_parking.so" >/dev/null 2>&1 || true
"$AST" -rx "voicemail reload" >/dev/null 2>&1 || true
"$AST" -rx "dialplan reload" >/dev/null

echo "Contextes : ${!CTX_EXTS[*]}"
echo "Extensions : ${EXTS[*]}"
echo
"$AST" -rx "core show hints" | grep -E "PJSIP/" || echo "⚠ Aucun hint PJSIP chargé : vérifie /etc/asterisk/extensions.conf"
"$AST" -rx "parking show bz" 2>/dev/null | grep -q "70" && echo "Parcage : transfert vers 70, places 71 à 78" ||
  echo "⚠ Lot de parcage « bz » non chargé : sudo asterisk -rx \"module reload res_parking.so\""
for c in "${!CTX_EXTS[@]}"; do
  "$AST" -rx "dialplan show *78@$c" | grep -q "DB(DND" && echo "Codes DND (*78 / *79 / *76) actifs dans $c" ||
    echo "⚠ *78 dans $c : un autre code *78 existe déjà dans ce contexte (le tien est gardé)"
done
echo
echo "Fini. Les voyants de Bz Direct se mettent à jour d'eux-mêmes en moins d'une minute (ou recharge la page / relance l'app)."
