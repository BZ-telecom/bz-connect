// App de bureau Bz Direct (BZ Telecom) (Windows / Mac / Linux)  Electron.
// Charge l'app web compilee (dist/) via un protocole securise  app://  et ajoute :
//  - icone dans la barre des taches : fermer la fenetre ne coupe pas le telephone (reste joignable)
//  - lancement au demarrage de l'ordinateur (menu de l'icone)
//  - fenetre ramenee au premier plan quand un appel arrive
//  - pas de mise en veille du JavaScript en arriere-plan (connexion SIP maintenue)
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, net, protocol, safeStorage, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const winCallApp = require("./win-call-app.cjs");

const DIST = path.join(__dirname, "..", "dist");
const ICON = path.join(DIST, "icons", "icon-512.png");

// Serveurs de TEST a certificat auto-signe acceptes (ex. Asterisk 192.168.2.160).
//  - npm run desktop          : electron/trusted-hosts.json (developpement)
//  - npm run desktop:win      : installateur de PRODUCTION, aucun certificat de test accepte
//  - npm run desktop:win:test : installateur de test, embarque trusted-hosts.json
let trustedHosts = [];
try {
  // extraResources garde le chemin relatif : resources/electron/trusted-hosts.json
  const file = app.isPackaged
    ? path.join(process.resourcesPath, "electron", "trusted-hosts.json")
    : path.join(__dirname, "trusted-hosts.json");
  trustedHosts = JSON.parse(fs.readFileSync(file, "utf8"));
} catch {
  /* aucun : production */
}

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

// Auto-test du mode SIP (developpement uniquement) : profil temporaire, voir tests/sip-selftest.cjs
const SELFTEST = !app.isPackaged && process.env.BZ_SIP_SELFTEST === "1";
if (SELFTEST) app.setPath("userData", path.join(require("node:os").tmpdir(), "bz-direct-selftest"));

if (!app.requestSingleInstanceLock()) app.quit();

// ---- Clic pour appeler : liens tel:, sip:, callto: (sites web, Outlook, Teams, CRM)
const CALL_SCHEMES = ["tel", "sip", "callto", "bzdirect"];
const isCallLink = (a) => typeof a === "string" && /^(tel|sips?|callto|bzdirect):/i.test(a);
let pendingDial = process.argv.find(isCallLink);
function dial(url) {
  if (!url) return;
  show();
  if (win && !win.webContents.isLoading()) win.webContents.send("bz:dial", url);
  else pendingDial = url;
}
function registerCallSchemes() {
  // En developpement (npm run desktop), Windows doit connaitre le chemin du script
  const args = process.defaultApp && process.argv[1] ? [path.resolve(process.argv[1])] : [];
  return CALL_SCHEMES.map((s) => app.setAsDefaultProtocolClient(s, process.execPath, args)).every(Boolean);
}
app.on("open-url", (e, url) => {
  // Mac
  e.preventDefault();
  dial(url);
});

let win;
let tray;
// Langue du menu de l'icone : celle de Windows / macOS
const L = (fr, en) => (/^fr/i.test(app.getLocale() || "fr") ? fr : en);
let quitting = false;

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 360,
    minHeight: 560,
    title: "Bz Direct",
    icon: ICON,
    backgroundColor: "#0b0b0d",
    autoHideMenuBar: true,
    // Barre de titre moderne : la barre Windows classique est masquee, l'app dessine la sienne
    // (logo + nom) et Windows garde ses vrais boutons Reduire / Agrandir / Fermer (snap layouts).
    titleBarStyle: "hidden",
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 14, y: 15 } }
      : { titleBarOverlay: { color: "#0d0d10", symbolColor: "#a8a8a8", height: 44 } }),
    show: !process.argv.includes("--hidden"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false, // garde la connexion SIP vivante fenetre cachee
    },
  });
  win.loadURL("app://bz/index.html");
  win.webContents.on("did-finish-load", () => {
    if (pendingDial) {
      win.webContents.send("bz:dial", pendingDial);
      pendingDial = undefined;
    }
  });
  // Fermer la fenetre = la cacher dans la barre des taches (les appels sonnent toujours)
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
  });
  // Liens externes : navigateur par defaut
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
}

// Lancement au demarrage de l'ordinateur (reduit pres de l'horloge, pret a recevoir les appels).
// Windows compare aussi les arguments : il faut les memes pour lire et pour ecrire.
const STARTUP_ARGS = ["--hidden"];
const startupEnabled = () => app.getLoginItemSettings({ args: STARTUP_ARGS }).openAtLogin;
function setStartup(on) {
  app.setLoginItemSettings({ openAtLogin: !!on, openAsHidden: true, args: STARTUP_ARGS });
  rebuildTrayMenu();
  return startupEnabled();
}

function rebuildTrayMenu() {
  tray?.setContextMenu(
    Menu.buildFromTemplate([
      { label: L("Ouvrir Bz Direct", "Open Bz Direct"), click: show },
      {
        label: L("Lancer au demarrage de l'ordinateur", "Start when the computer starts"),
        type: "checkbox",
        checked: startupEnabled(),
        click: (item) => setStartup(item.checked),
      },
      { type: "separator" },
      {
        label: L("Quitter (ne plus recevoir d'appels)", "Quit (stop receiving calls)"),
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip("Bz Direct");
  rebuildTrayMenu();
  tray.on("click", show);
}

app.whenReady().then(() => {
  // Fichiers de l'app servis depuis dist/ (contexte securise : micro, stockage, notifications)
  protocol.handle("app", (request) => {
    const { pathname } = new URL(request.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response("Interdit", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const allowed = new Set(["media", "notifications", "clipboard-sanitized-write", "speaker-selection"]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  // Certificats : verification normale, sauf pour les serveurs de test listes (auto-signes)
  session.defaultSession.setCertificateVerifyProc((req, cb) => cb(trustedHosts.includes(req.hostname) ? 0 : -3));

  app.setAppUserModelId("ca.bztelecom.phone"); // notifications Windows au nom de l'app
  registerCallSchemes(); // l'app apparait dans la liste « Ouvrir avec » des liens tel: / sip:
  // Windows : Bz Direct declare comme application d'appel (propose par Windows, voir win-call-app.cjs)
  if (process.platform === "win32" && app.isPackaged) void winCallApp.registerCapabilities(process.execPath);
  createWindow();
  if (SELFTEST) require("../tests/sip-selftest.cjs")(win, app);
  createTray();
});

app.on("second-instance", (_e, argv) => {
  const url = argv.find(isCallLink);
  if (url) dial(url);
  else show();
});
app.on("activate", show); // Mac : clic sur l'icone du Dock
app.on("before-quit", () => {
  quitting = true;
});
app.on("window-all-closed", () => {
  /* l'app reste dans la barre des taches */
});

// ---- Mises a jour (electron-updater) : fichiers publies par « npm run desktop:win » dans release/
// (Bz-Direct-Setup-x.y.z.exe + latest.yml) a deposer a l'adresse « publish » de package.json.
let autoUpdater;
try {
  ({ autoUpdater } = require("electron-updater"));
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
} catch {
  autoUpdater = undefined; // module absent (npm install pas encore fait)
}
ipcMain.handle("bz:update-check", async () => {
  if (!app.isPackaged) return { status: "dev", current: app.getVersion() };
  if (!autoUpdater) return { status: "unavailable", current: app.getVersion() };
  try {
    const r = await autoUpdater.checkForUpdates();
    const latest = r?.updateInfo?.version;
    const newer = r?.isUpdateAvailable ?? (latest && latest !== app.getVersion());
    return { status: newer ? "available" : "latest", current: app.getVersion(), latest };
  } catch (e) {
    return { status: "error", current: app.getVersion(), error: String(e?.message || e).slice(0, 200) };
  }
});
ipcMain.handle("bz:update-install", async (e) => {
  if (!autoUpdater) return false;
  const onProgress = (p) => e.sender.send("bz:update-progress", Math.round(p.percent || 0));
  autoUpdater.on("download-progress", onProgress);
  try {
    await autoUpdater.downloadUpdate();
  } finally {
    autoUpdater.removeListener("download-progress", onProgress);
  }
  // Telechargee : on quitte (vraiment) et l'installateur redemarre l'app
  quitting = true;
  setImmediate(() => autoUpdater.quitAndInstall(true, true));
  return true;
});

// Coffre du systeme (Windows : DPAPI, Mac : Trousseau) pour le mot de passe SIP et le jeton push.
// Appels synchrones : l'app lit ses reglages au demarrage sans attendre.
ipcMain.on("bz:seal", (e, value) => {
  try {
    e.returnValue = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(String(value)).toString("base64")
      : "";
  } catch {
    e.returnValue = "";
  }
});
ipcMain.on("bz:open", (e, value) => {
  try {
    e.returnValue = safeStorage.decryptString(Buffer.from(String(value), "base64"));
  } catch {
    e.returnValue = "";
  }
});

// Messages de l'app (preload.cjs)
// Theme de l'app : couleurs des boutons Windows de la barre de titre
ipcMain.on("bz:theme", (_e, theme) => {
  if (!win || process.platform === "darwin") return;
  const light = theme === "light";
  try {
    win.setTitleBarOverlay({ color: light ? "#ffffff" : "#0d0d10", symbolColor: light ? "#3a3a40" : "#a8a8a8", height: 44 });
  } catch {
    /* overlay indisponible */
  }
  win.setBackgroundColor(light ? "#ffffff" : "#0b0b0d");
});

// Reglages : lancement au demarrage
ipcMain.handle("bz:startup-get", () => startupEnabled());
ipcMain.handle("bz:startup-set", (e, on) => (fromApp(e) ? setStartup(!!on) : startupEnabled()));

// « Envoyer un rapport au support » : le diagnostic (version, poste, etat, voyants, erreurs)
// enregistre dans Telechargements et montre dans l'Explorateur, pour le joindre au courriel.
// Retourne le nom du fichier.
ipcMain.handle("bz:support-report", async (e, text) => {
  if (!fromApp(e)) throw new Error("Origine refusee");
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const name = `Bz-Direct-diagnostic-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
  const file = path.join(app.getPath("downloads"), name);
  const os = require("node:os");
  fs.writeFileSync(
    file,
    `${String(text || "")}\n\nSysteme : ${process.platform} ${os.release()} · Electron ${process.versions.electron}\n`,
    "utf8",
  );
  shell.showItemInFolder(file);
  return name;
});

// « Utiliser Bz Direct pour les appels »
// Retour : "default" (deja l'app par defaut), "picker" (choix de Windows affiche),
// "settings" (Parametres ouverts) ou "failed"
const winHandle = () => {
  const b = win?.getNativeWindowHandle();
  if (!b) return 0;
  return b.length >= 8 ? b.readBigUInt64LE(0).toString() : String(b.readUInt32LE(0));
};
ipcMain.handle("bz:default-call-app", async () => {
  const ok = registerCallSchemes();
  if (process.platform === "win32" && app.isPackaged)
    return winCallApp.proposeDefault(process.execPath, winHandle(), (u) => shell.openExternal(u));
  return ok ? "default" : "failed";
});
ipcMain.handle("bz:is-default-call-app", async () =>
  process.platform === "win32" && app.isPackaged ? winCallApp.isDefault() : app.isDefaultProtocolClient("tel"),
);

ipcMain.on("bz:show", () => {
  show();
  win?.flashFrame(true);
});
ipcMain.on("bz:badge", (_e, n) => {
  const count = Number(n) || 0;
  app.setBadgeCount?.(count); // Mac / Linux : pastille sur l'icone
  if (process.platform === "win32" && count > 0 && !win?.isFocused()) win?.flashFrame(true);
  tray?.setToolTip(count > 0 ? L(`Bz Direct - ${count} appel(s) manque(s)`, `Bz Direct - ${count} missed call(s)`) : "Bz Direct");
});

// ------------------------------------------------------------------ SIP classique (UDP)
// La pile SIP tourne dans l'interface ; ici on ne fait que transporter les messages et la voix
// (voir sip-udp.cjs). Une seule fenetre, donc un seul lien SIP.
const { SipUdpLink } = require("./sip-udp.cjs");

const sipLink = new SipUdpLink({
  onMessage: (text) => win?.webContents.send("bz:sip-message", text),
  onRtp: (callId, pcm) => win?.webContents.send("bz:rtp", callId, pcm),
  onError: (e) => win?.webContents.send("bz:sip-error", String(e?.message || e)),
  onTrace: (line) => traceSip(line),
});

// Journal des messages SIP (%APPDATA%\Bz Direct\sip-trace.log), remis a zero au-dela de 2 Mo
let sipTracePath;
function traceSip(line) {
  try {
    sipTracePath ??= path.join(app.getPath("userData"), "sip-trace.log");
    const size = fs.existsSync(sipTracePath) ? fs.statSync(sipTracePath).size : 0;
    if (size > 2 * 1024 * 1024) fs.renameSync(sipTracePath, sipTracePath + ".old");
    fs.appendFileSync(sipTracePath, line);
  } catch {
    /* journal facultatif */
  }
}
const fromApp = (e) => e.senderFrame?.url?.startsWith("app://bz/");

ipcMain.handle("bz:sip-open", async (e, host, port) => {
  if (!fromApp(e)) throw new Error("Origine refusee");
  return sipLink.open(String(host), Number(port) || 5060);
});
ipcMain.on("bz:sip-send", (e, text) => {
  if (!fromApp(e)) return;
  try {
    sipLink.send(String(text));
  } catch (err) {
    win?.webContents.send("bz:sip-error", String(err?.message || err));
  }
});
ipcMain.on("bz:sip-close", (e) => fromApp(e) && sipLink.close());
ipcMain.handle("bz:rtp-open", (e, callId) => (fromApp(e) ? sipLink.rtpOpen(String(callId)) : undefined));
ipcMain.on("bz:rtp-remote", (e, callId, address, port, payloadType, dtmfType, sending) => {
  if (fromApp(e)) sipLink.rtpRemote(String(callId), String(address), Number(port), Number(payloadType), Number(dtmfType), !!sending);
});
// Trame de 20 ms : Int16Array (ou toute vue sur un tampon) de 160 echantillons
const asPcm = (v) =>
  v instanceof Int16Array ? v : ArrayBuffer.isView(v) ? new Int16Array(v.buffer, v.byteOffset, v.byteLength >> 1) : undefined;
ipcMain.on("bz:rtp-send", (e, callId, pcm) => {
  const frame = fromApp(e) ? asPcm(pcm) : undefined;
  if (frame && frame.length <= 1024) sipLink.rtpSend(String(callId), frame);
});
ipcMain.handle("bz:rtp-dtmf", (e, callId, digit) => (fromApp(e) ? sipLink.rtpDtmf(String(callId), String(digit)) : false));
ipcMain.on("bz:rtp-close", (e, callId) => fromApp(e) && sipLink.rtpClose(String(callId)));
app.on("before-quit", () => sipLink.close());
