// Windows : BZ Connect comme application d'appel (liens tel:, callto:, sip:)
//
// Windows 10/11 interdit à une app de se mettre elle-même par défaut : c'est l'utilisateur
// qui choisit, dans une fenêtre du système. Pour que BZ Connect y soit PROPOSÉ, il doit se
// déclarer comme application capable d'ouvrir ces liens (« Capabilities » +
// RegisteredApplications), comme le font Teams, Zoom ou les navigateurs. Ensuite :
//  - proposeDefault() ouvre la fenêtre « Comment voulez-vous ouvrir ceci ? » du système
//    avec BZ Connect dans la liste (SHOpenWithDialog) ;
//  - en secours, la page de BZ Connect dans Paramètres > Applications par défaut.
// Tout est dans HKCU (pas de droits administrateur) ; nettoyé à la désinstallation
// (build/installer.nsh).
const { execFile } = require("node:child_process");

const PROG_ID = "BzDirect.Url";
const APP_NAME = "BZ Connect";
// Chemins historiques (nom d'origine « Bz Direct ») conservés : le choix de
// l'utilisateur pour les liens tel: est lié à PROG_ID, le changer le ferait perdre.
const CAPS = "Software\\BZ Telecom\\Bz Direct\\Capabilities";
const LEGACY_APP_NAME = "Bz Direct";
const SCHEMES = ["tel", "callto", "sip"];

function run(cmd, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout }, (err, stdout) =>
      resolve({ ok: !err, out: String(stdout || "").trim() }),
    );
  });
}

const regAdd = (key, name, value) =>
  run("reg.exe", [
    "add",
    `HKCU\\${key}`,
    ...(name === null ? ["/ve"] : ["/v", name]),
    "/t",
    "REG_SZ",
    "/d",
    value,
    "/f",
  ]);

/** Déclare BZ Connect auprès de Windows (rapide, sans effet visible ; à chaque démarrage). */
async function registerCapabilities(exe) {
  const icon = `"${exe}",0`;
  const steps = [
    [`Software\\Classes\\${PROG_ID}`, null, "URL:BZ Connect"],
    [`Software\\Classes\\${PROG_ID}`, "URL Protocol", ""],
    [`Software\\Classes\\${PROG_ID}\\DefaultIcon`, null, icon],
    [`Software\\Classes\\${PROG_ID}\\Application`, "ApplicationName", APP_NAME],
    [`Software\\Classes\\${PROG_ID}\\Application`, "ApplicationIcon", icon],
    [`Software\\Classes\\${PROG_ID}\\shell\\open\\command`, null, `"${exe}" "%1"`],
    [CAPS, "ApplicationName", APP_NAME],
    [
      CAPS,
      "ApplicationDescription",
      "Softphone de BZ Télécom : appelle les numéros des sites web, d'Outlook et de Teams.",
    ],
    [CAPS, "ApplicationIcon", icon],
    ...SCHEMES.map((s) => [`${CAPS}\\URLAssociations`, s, PROG_ID]),
    ["Software\\RegisteredApplications", APP_NAME, CAPS],
  ];
  let ok = true;
  for (const [key, name, value] of steps) ok = (await regAdd(key, name, value)).ok && ok;
  // Ancienne entrée « Bz Direct » : sinon l'app apparaît deux fois dans les applications par défaut
  await run("reg.exe", ["delete", "HKCU\\Software\\RegisteredApplications", "/v", LEGACY_APP_NAME, "/f"]);
  return ok;
}

/** BZ Connect est-il l'app choisie par l'utilisateur pour les liens tel: ? */
async function isDefault() {
  const r = await run("reg.exe", [
    "query",
    "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\tel\\UserChoice",
    "/v",
    "ProgId",
  ]);
  return r.ok && new RegExp(`\\b${PROG_ID.replace(".", "\\.")}\\b`, "i").test(r.out);
}

// Fenêtre « Comment voulez-vous ouvrir ceci ? » pour un protocole (shell32!SHOpenWithDialog).
// OAIF_ALLOW_REGISTRATION | OAIF_REGISTER_EXT | OAIF_FORCE_REGISTRATION | OAIF_URL_PROTOCOL
const OPEN_WITH = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BzOpenWith {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct OPENASINFO { public string pcszFile; public string pcszClass; public int oaifInFlags; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern int SHOpenWithDialog(IntPtr hwnd, ref OPENASINFO info);
}
'@
$i = New-Object BzOpenWith+OPENASINFO
$i.pcszFile = $env:BZ_SCHEME
$i.oaifInFlags = 0x4B
[BzOpenWith]::SHOpenWithDialog([IntPtr][Int64]$env:BZ_HWND, [ref]$i)
`;

function openWithDialog(scheme, hwnd) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(OPEN_WITH, "utf16le").toString("base64");
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { windowsHide: true, timeout: 180000, env: { ...process.env, BZ_SCHEME: scheme, BZ_HWND: String(hwnd || 0) } },
      (err, stdout) => resolve(!err && /(^|\n)\s*0\s*$/.test(String(stdout))),
    );
  });
}

/**
 * Propose BZ Connect comme app d'appel.
 * "default"  : déjà l'app par défaut
 * "picker"   : la fenêtre de choix de Windows a été affichée
 * "settings" : page des applications par défaut ouverte (secours)
 */
async function proposeDefault(exe, hwnd, openExternal) {
  await registerCapabilities(exe);
  if (await isDefault()) return "default";
  if (await openWithDialog("tel", hwnd)) return (await isDefault()) ? "default" : "picker";
  // Windows 11 : page de BZ Connect (TEL, CALLTO, SIP) ; Windows 10 : liste générale
  const page = `ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(APP_NAME)}`;
  await openExternal(page).catch(() => openExternal("ms-settings:defaultapps").catch(() => {}));
  return "settings";
}

module.exports = { registerCapabilities, isDefault, proposeDefault };
