// App de bureau BZ Connect (BZ Telecom) (Windows / Mac / Linux)  Electron.
// Charge l'app web compilee (dist/) via un protocole securise  app://  et ajoute :
//  - icone dans la barre des taches : fermer la fenetre ne coupe pas le telephone (reste joignable)
//  - lancement au demarrage de l'ordinateur (menu de l'icone)
//  - fenetre ramenee au premier plan quand un appel arrive
//  - pas de mise en veille du JavaScript en arriere-plan (connexion SIP maintenue)
const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, net, protocol, safeStorage, screen, session, shell } = require("electron");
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
// Donnees de l'app (comptes, mot de passe chiffre, historique, journal SIP) : %APPDATA%\Bz connect.
// Premier lancement apres le renommage : on recopie l'ancien dossier « Bz Direct » pour que
// personne ne reparte de zero. L'ancien dossier est garde tel quel (copie de securite).
else {
  const appData = app.getPath("appData");
  const userData = path.join(appData, "Bz connect");
  const legacy = path.join(appData, "Bz Direct");
  const hasData = (dir) => fs.existsSync(path.join(dir, "Local Storage"));
  try {
    if (!hasData(userData) && hasData(legacy)) fs.cpSync(legacy, userData, { recursive: true, force: false, errorOnExist: false });
  } catch (e) {
    console.error("Migration du dossier Bz Direct impossible :", e);
  }
  app.setPath("userData", userData);
}

if (!app.requestSingleInstanceLock()) app.quit();

// ---- Clic pour appeler : liens tel:, sip:, callto: (sites web, Outlook, Teams, CRM)
const CALL_SCHEMES = ["tel", "sip", "callto", "bzdirect"];
const isCallLink = (a) => typeof a === "string" && /^(tel|sips?|callto|bzdirect):/i.test(a);
let pendingDial = process.argv.find(isCallLink);
function dial(url) {
  if (!url) return;
  // Bouton d'une notification d'appel manque (Windows : bzdirect:missed?a=...&n=...)
  if (/^bzdirect:missed\?/i.test(url)) return missedAction(url);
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

// ---- Appels manques : notification du systeme avec « Rappeler » et « Plus tard »
// Windows : boutons du toast, qui relancent l'app par le lien bzdirect:missed?... (protocole deja
// enregistre pour le clic pour appeler) ; Mac : boutons de la notification ; Linux : clic = ouvrir.
let pendingMissed;
function missedAction(url) {
  let q;
  try {
    q = new URL(url.replace(/^bzdirect:/i, "bzdirect://x/")).searchParams;
  } catch {
    return;
  }
  const a = { action: q.get("a") || "open", number: q.get("n") || "", name: q.get("name") || "" };
  if (!/^(callback|later|open)$/.test(a.action) || !/^[+\d*#]{1,32}$/.test(a.number)) return;
  if (a.action !== "later") show();
  if (win && !win.webContents.isLoading()) win.webContents.send("bz:missed-action", a);
  else pendingMissed = a;
}
const xmlEsc = (v) =>
  String(v ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);
const liveNotifs = new Set(); // garde les notifications en vie (sinon leurs clics sont perdus)
function notifyMissed(p) {
  if (!Notification.isSupported()) return;
  const link = (a) => `bzdirect:missed?a=${a}&n=${encodeURIComponent(p.number)}&name=${encodeURIComponent(p.name || "")}`;
  let n;
  if (process.platform === "win32") {
    n = new Notification({
      toastXml:
        `<toast launch="${xmlEsc(link("open"))}" activationType="protocol">` +
        `<visual><binding template="ToastGeneric"><text>${xmlEsc(p.title)}</text><text>${xmlEsc(p.body)}</text></binding></visual>` +
        `<actions>` +
        `<action content="${xmlEsc(p.callback)}" activationType="protocol" arguments="${xmlEsc(link("callback"))}"/>` +
        `<action content="${xmlEsc(p.later)}" activationType="protocol" arguments="${xmlEsc(link("later"))}"/>` +
        `</actions></toast>`,
    });
  } else {
    n = new Notification({
      title: String(p.title || ""),
      body: String(p.body || ""),
      icon: ICON,
      actions: process.platform === "darwin" ? [{ type: "button", text: String(p.callback) }, { type: "button", text: String(p.later) }] : [],
    });
    n.on("action", (_e, i) => missedAction(link(i === 0 ? "callback" : "later")));
  }
  n.on("click", () => missedAction(link("open")));
  liveNotifs.add(n);
  n.on("close", () => liveNotifs.delete(n));
  setTimeout(() => liveNotifs.delete(n), 3600 * 1000);
  n.show();
}
ipcMain.on("bz:notify-missed", (e, p) => {
  if (!fromApp(e) || !p || typeof p !== "object") return;
  notifyMissed(p);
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
    title: "BZ Connect",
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
      // App lancée par un bouton de notification d'appel manqué
      if (/^bzdirect:missed\?/i.test(pendingDial)) missedAction(pendingDial);
      else win.webContents.send("bz:dial", pendingDial);
      pendingDial = undefined;
    }
    if (pendingMissed) {
      win.webContents.send("bz:missed-action", pendingMissed);
      pendingMissed = undefined;
    }
  });
  // Mini-fenetre d'appel : seulement quand la fenetre principale est reduite (ou cachee)
  for (const ev of ["minimize", "restore", "show", "hide"]) win.on(ev, updateMini);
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
      { label: L("Ouvrir BZ Connect", "Open BZ Connect"), click: show },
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
  tray.setToolTip("BZ Connect");
  rebuildTrayMenu();
  tray.on("click", show);
}

// Meme politique que src/platform/security.ts (a garder identiques), plus frame-ancestors
// qui ne fonctionne qu'en en-tete HTTP : l'app ne peut pas etre affichee dans un cadre.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: mediastream:",
  "font-src 'self' data:",
  "connect-src 'self' https: wss:",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

app.whenReady().then(() => {
  // Fichiers de l'app servis depuis dist/ (contexte securise : micro, stockage, notifications)
  protocol.handle("app", async (request) => {
    const { pathname } = new URL(request.url);
    const file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
    if (!file.startsWith(DIST)) return new Response("Interdit", { status: 403 });
    const res = await net.fetch(pathToFileURL(file).toString());
    if (!file.endsWith(".html")) return res;
    // Pages : politique de securite (CSP) en en-tete, active avant meme le chargement du JavaScript
    const headers = new Headers(res.headers);
    headers.set("Content-Type", "text/html; charset=utf-8");
    headers.set("Content-Security-Policy", CSP);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(res.body, { status: res.status, headers });
  });

  const allowed = new Set(["media", "notifications", "clipboard-sanitized-write", "speaker-selection"]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  // Certificats : verification normale, sauf pour les serveurs de test listes (auto-signes)
  session.defaultSession.setCertificateVerifyProc((req, cb) => cb(trustedHosts.includes(req.hostname) ? 0 : -3));

  app.setAppUserModelId("ca.bztelecom.phone"); // notifications Windows au nom de l'app
  registerCallSchemes(); // l'app apparait dans la liste « Ouvrir avec » des liens tel: / sip:
  // Windows : BZ Connect declare comme application d'appel (propose par Windows, voir win-call-app.cjs)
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
// (BZ-Connect-Setup-x.y.z.exe + latest.yml) a deposer a l'adresse « publish » de package.json.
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
  miniTheme = theme === "light" ? "light" : "dark";
  sendMini();
  sendIncoming();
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
// Compte gere : appels au serveur de provisioning BZ Connect depuis le processus principal.
// Le serveur ne renvoie pas d'en-tetes CORS ; une page app:// ne peut donc pas l'appeler directement.
// Limite : origine canonique et routes gerees seulement, en-tetes et taille bornes.
ipcMain.handle("bz:managed-fetch", async (e, url, init) => {
  if (!fromApp(e)) throw new Error("refuse");
  const raw = String(url);
  const u = new URL(raw);
  const prefix = "https://bzconnect01.bztelecom.ca/api/v1/";
  const route = raw.startsWith(prefix) ? raw.slice(prefix.length) : "";
  const allowed = /^(?:auth\/(?:activate|login|mfa|refresh|logout)|devices\/[0-9a-f-]{36}\/(?:force-sync|revoke|applied|capabilities)|provisioning\/sip-credentials|enrollment\/requests(?:\/[0-9a-f-]{36}\/(?:poll|claim))?)$/.test(route)
    || /^provisioning\/(?:config|permissions|contacts|blf|branding|codecs|features)\.xml\?revision=[0-9]+$/.test(route);
  // Compare the original bytes as well: URL parsing normalizes ports, dot segments and backslashes.
  if (!allowed || u.href !== raw || u.origin !== "https://bzconnect01.bztelecom.ca" || u.hash || u.username || u.password) throw new Error("Adresse refusee");
  const o = init && typeof init === "object" ? init : {};
  const method = o.method === "POST" ? "POST" : "GET";
  const headers = {};
  for (const k of ["Accept", "Content-Type", "Authorization"]) {
    const v = o.headers?.[k];
    if (typeof v === "string" && v.length < 4096) headers[k] = v;
  }
  const body = typeof o.body === "string" && o.body.length < 65536 ? o.body : undefined;
  const ctrl = new AbortController();
  let timer;
  try {
    return await Promise.race([
      (async () => {
        // Never replay credential-bearing POST bodies across redirects, even within the same origin.
        const res = await net.fetch(u.href, { method, headers, body, cache: "no-store", credentials: "omit", redirect: "manual", signal: ctrl.signal });
        // net.fetch peut laisser res.url vide : c'est alors l'adresse demandee (aucune redirection n'est suivie)
        const finalUrl = res.url || u.href;
        if (res.status >= 300 && res.status < 400) throw new Error(`Reponse refusee (redirection HTTP ${res.status})`);
        if (res.redirected || finalUrl !== u.href) throw new Error("Reponse refusee (adresse finale differente)");
        const text = res.status === 204 ? "" : await res.text();
        // ETag borne : l'app le compare au descripteur de la publication (7 XML du compte gere)
        const etag = String(res.headers?.get("etag") || "").slice(0, 200);
        return { status: res.status, body: text.slice(0, 512 * 1024), url: finalUrl, contentType: res.headers?.get("content-type") || "", etag };
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => { ctrl.abort(); reject(new Error("Managed fetch timeout")); }, 15000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
});

ipcMain.handle("bz:startup-get", () => startupEnabled());
ipcMain.handle("bz:startup-set", (e, on) => (fromApp(e) ? setStartup(!!on) : startupEnabled()));

// « Envoyer un rapport au support » : le diagnostic (version, poste, etat, voyants, erreurs)
// enregistre dans Telechargements et montre dans l'Explorateur, pour le joindre au courriel.
// Retourne le nom du fichier.
ipcMain.handle("bz:support-report", async (e, text) => {
  if (!fromApp(e)) throw new Error("Origine refusee");
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const name = `BZ-Connect-diagnostic-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.txt`;
  const file = path.join(app.getPath("downloads"), name);
  const os = require("node:os");
  const trace = recentSipTrace();
  fs.writeFileSync(
    file,
    `${String(text || "")}\n\nSysteme : ${process.platform} ${os.release()} · Electron ${process.versions.electron}\n` +
      `\n==== Messages SIP (48 dernieres heures, SIP classique) ====\n${trace || "Aucun message SIP enregistre."}\n`,
    "utf8",
  );
  shell.showItemInFolder(file);
  return name;
});

// « Utiliser BZ Connect pour les appels »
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

// ------------------------------------------------------------------ Mini-fenetre d'appel
// Petite fenetre toujours au premier plan, affichee pendant un appel quand BZ Connect est reduit :
// nom, duree, Muet, Attente, Raccrocher et Afficher (ramene la fenetre). Voir mini-call.html.
let mini;
let callState = null; // etat envoye par l'app (src/ui/call/screen.ts), null = aucun appel
let miniTheme = "dark"; // theme de l'app (bz:theme) : la mini-fenetre le suit
let miniPos; // position choisie par l'utilisateur (deplacement a la souris), gardee pour la session

const appHidden = () => !!win && (win.isMinimized() || !win.isVisible());
// Appel entrant qui sonne : carte « Appel entrant » (incoming-call.html) au lieu de la fenetre complete
const incomingWanted = () => !!callState?.ringing && appHidden();
const miniWanted = () => !!callState && !callState.ringing && appHidden();

// ------------------------------------------------------------------ Carte d'appel entrant
// Comme Teams : quand BZ Connect est reduit (ou dans la zone de notification), un appel entrant
// affiche seulement la carte d'appel de l'app, en bas a droite et toujours visible, sans prendre
// le focus. Repondre ramene la fenetre ; Refuser ou fin de la sonnerie la ferment (l'app affiche
// ensuite la notification « Appel manque »).
let incoming;
function createIncoming() {
  const W = 340;
  const H = 300;
  const area = screen.getPrimaryDisplay().workArea;
  incoming = new BrowserWindow({
    width: W,
    height: H,
    x: area.x + area.width - W - 14,
    y: area.y + area.height - H - 14,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    transparent: process.platform !== "linux",
    backgroundColor: process.platform === "linux" ? (miniTheme === "light" ? "#ffffff" : "#141417") : "#00000000",
    hasShadow: false,
    title: "BZ Connect",
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, "mini-preload.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  incoming.setAlwaysOnTop(true, "screen-saver");
  incoming.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
  incoming.loadFile(path.join(__dirname, "incoming-call.html"));
  incoming.webContents.on("did-finish-load", () => sendIncoming());
  incoming.on("closed", () => (incoming = undefined));
}

function sendIncoming() {
  if (!incoming || incoming.isDestroyed() || !callState?.ringing) return;
  incoming.webContents.send("bz:mini-state", {
    ...callState,
    theme: miniTheme,
    labels: {
      incoming: L("Appel entrant", "Incoming call"),
      answer: L("Repondre", "Answer"),
      decline: L("Refuser", "Decline"),
    },
  });
}

function updateIncoming() {
  if (!incomingWanted()) {
    if (incoming && !incoming.isDestroyed()) incoming.hide();
    return;
  }
  if (!incoming || incoming.isDestroyed()) createIncoming();
  sendIncoming();
  if (!incoming.isVisible()) {
    if (incoming.webContents.isLoading()) incoming.once("ready-to-show", () => incomingWanted() && incoming?.showInactive());
    else incoming.showInactive(); // sans voler le focus du logiciel en cours
  }
}

function createMini() {
  const W = 380;
  const H = 76;
  const area = screen.getPrimaryDisplay().workArea;
  const pos = miniPos ?? { x: area.x + area.width - W - 20, y: area.y + area.height - H - 20 };
  mini = new BrowserWindow({
    width: W,
    height: H,
    x: pos.x,
    y: pos.y,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    transparent: process.platform !== "linux",
    backgroundColor: process.platform === "linux" ? (miniTheme === "light" ? "#ffffff" : "#141417") : "#00000000",
    hasShadow: true,
    title: "BZ Connect",
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, "mini-preload.cjs"),
      contextIsolation: true,
      sandbox: true,
    },
  });
  mini.setAlwaysOnTop(true, "floating");
  mini.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
  mini.loadFile(path.join(__dirname, "mini-call.html"));
  mini.webContents.on("did-finish-load", () => sendMini());
  mini.on("moved", () => {
    const [x, y] = mini.getPosition();
    miniPos = { x, y };
  });
  mini.on("closed", () => (mini = undefined));
}

function sendMini() {
  if (!mini || !callState) return;
  mini.webContents.send("bz:mini-state", {
    ...callState,
    theme: miniTheme,
    labels: {
      mute: L("Muet", "Mute"),
      unmute: L("Reactiver le micro", "Unmute"),
      hold: L("Attente", "Hold"),
      resume: L("Reprendre", "Resume"),
      hangup: L("Raccrocher", "Hang up"),
      show: L("Afficher BZ Connect", "Show BZ Connect"),
      calling: L("Appel en cours...", "Calling..."),
      onHold: L("En attente", "On hold"),
    },
  });
}

function updateMini() {
  updateIncoming();
  if (!miniWanted()) {
    if (mini && !mini.isDestroyed()) mini.hide();
    return;
  }
  if (!mini || mini.isDestroyed()) createMini();
  sendMini();
  if (!mini.isVisible()) {
    if (mini.webContents.isLoading()) mini.once("ready-to-show", () => miniWanted() && mini?.showInactive());
    else mini.showInactive(); // sans voler le focus du logiciel en cours
  }
}

ipcMain.on("bz:call-state", (e, state) => {
  if (!fromApp(e)) return;
  callState = state && typeof state === "object" ? state : null;
  updateMini();
});

// Egaliseur de voix : hauteurs des barres envoyees par l'app (seulement quand elle est reduite)
ipcMain.on("bz:mini-levels", (e, levels) => {
  if (!fromApp(e) || !mini || mini.isDestroyed() || !mini.isVisible()) return;
  mini.webContents.send("bz:mini-levels", Array.isArray(levels) ? levels.slice(0, 5).map(Number) : null);
});

// Boutons de la mini-fenetre et de la carte d'appel entrant
ipcMain.on("bz:mini-action", (e, action) => {
  const a = String(action);
  if (incoming && !incoming.isDestroyed() && e.sender === incoming.webContents) {
    if (a !== "answer" && a !== "decline") return;
    win?.webContents.send("bz:mini-action", a);
    if (a === "answer") show(); // on repond : la fenetre de l'app revient
    else incoming.hide();
    return;
  }
  if (!mini || e.sender !== mini.webContents) return;
  if (a === "show") show();
  else if (["mute", "hold", "hangup"].includes(a)) win?.webContents.send("bz:mini-action", a);
});

ipcMain.on("bz:show", () => {
  // Appel entrant alors que l'app est reduite : la carte d'appel suffit, la fenetre reste reduite
  if (incomingWanted()) {
    updateMini();
    win?.flashFrame(true);
    return;
  }
  show();
  win?.flashFrame(true);
});
ipcMain.on("bz:badge", (_e, n) => {
  const count = Number(n) || 0;
  app.setBadgeCount?.(count); // Mac / Linux : pastille sur l'icone
  if (process.platform === "win32" && count > 0 && !win?.isFocused()) win?.flashFrame(true);
  tray?.setToolTip(count > 0 ? L(`BZ Connect - ${count} appel(s) manque(s)`, `BZ Connect - ${count} missed call(s)`) : "BZ Connect");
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

// Journal des messages SIP (%APPDATA%\Bz connect\sip-trace.log), remis a zero au-dela de 2 Mo
// et vide de tout message de plus de 48 heures (au demarrage, puis toutes les heures).
const TRACE_WINDOW_MS = 48 * 3600 * 1000;
let sipTracePath;
const tracePaths = () => {
  sipTracePath ??= path.join(app.getPath("userData"), "sip-trace.log");
  return [sipTracePath + ".old", sipTracePath];
};
/** Blocs « --- <date ISO> … » de moins de 48 heures */
function recentTraceBlocks(text) {
  const limit = Date.now() - TRACE_WINDOW_MS;
  return text
    .split(/(?=^--- \d{4}-\d{2}-\d{2}T)/m)
    .filter((b) => {
      const m = b.match(/^--- (\S+)/);
      const t = m ? Date.parse(m[1]) : NaN;
      return Number.isFinite(t) && t >= limit;
    });
}
function pruneSipTrace() {
  for (const p of tracePaths()) {
    try {
      if (!fs.existsSync(p)) continue;
      const kept = recentTraceBlocks(fs.readFileSync(p, "utf8"));
      if (kept.length) fs.writeFileSync(p, kept.join(""), "utf8");
      else fs.unlinkSync(p);
    } catch {
      /* journal facultatif */
    }
  }
}
/** Messages SIP des 48 dernieres heures pour le rapport au support (3 Mo au plus, les plus recents) */
function recentSipTrace() {
  pruneSipTrace();
  let text = "";
  for (const p of tracePaths()) {
    try {
      if (fs.existsSync(p)) text += fs.readFileSync(p, "utf8");
    } catch {
      /* ignore */
    }
  }
  const MAX = 3 * 1024 * 1024;
  return text.length > MAX ? "[...debut tronque...]\n" + text.slice(text.length - MAX) : text.trimEnd();
}
app.whenReady().then(() => {
  pruneSipTrace();
  setInterval(pruneSipTrace, 3600 * 1000);
});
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
