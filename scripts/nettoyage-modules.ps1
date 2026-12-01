# Nettoyage après le découpage en modules (novembre 2026).
#
# Déplace dans _a_supprimer\ les fichiers que plus rien n'utilise :
#  - anciennes copies à la racine de src\ (d'avant le rangement en dossiers app\, data\,
#    services\, sip\, platform\, config\, i18n\, styles\) ;
#  - src\sip\codecs\g711.ts (remplacé par rtp-codecs.ts) ;
#  - README-1.md (son contenu est maintenant dans README.md).
#
# Rien n'est effacé : vérifie que l'app se construit (npm run build), puis supprime
# _a_supprimer\ toi-même. Les dossiers release\ et release-test\ ne sont pas touchés.

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$files = @(
  "src\brand.ts", "src\config.ts", "src\contacts.ts", "src\crash.ts",
  "src\i18n-en.ts", "src\i18n.ts", "src\importer.ts", "src\phone.ts",
  "src\prefs.ts", "src\profile.ts", "src\provisioning.ts", "src\qr.ts",
  "src\recorder.ts", "src\security.ts", "src\style.css", "src\test-env.ts",
  "src\tones.ts", "src\updates.ts", "src\voicemail.ts", "src\wake.ts",
  "src\webpush.ts", "src\sip\codecs\g711.ts", "README-1.md"
)

$dest = Join-Path $root "_a_supprimer"
$moved = 0
foreach ($f in $files) {
  $src = Join-Path $root $f
  if (-not (Test-Path $src)) { Write-Host "  (déjà absent) $f"; continue }
  $target = Join-Path $dest $f
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
  Move-Item -Path $src -Destination $target -Force
  Write-Host "  déplacé : $f"
  $moved++
}

Write-Host ""
Write-Host "$moved fichier(s) déplacé(s) dans _a_supprimer\"
Write-Host "Étape suivante : npm run build. Si tout va bien, supprime le dossier _a_supprimer."
