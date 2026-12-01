// Pont minimal et sur entre l'app web et l'app de bureau (contextIsolation)
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("bzDesktop", {
  platform: process.platform,
  customTitleBar: true,
  showWindow: () => ipcRenderer.send("bz:show"),
  setBadge: (n) => ipcRenderer.send("bz:badge", Number(n) || 0),
  setTheme: (t) => ipcRenderer.send("bz:theme", t === "light" ? "light" : "dark"),
  onDial: (cb) => ipcRenderer.on("bz:dial", (_e, url) => cb(String(url))),
  setDefaultCallApp: () => ipcRenderer.invoke("bz:default-call-app"),
  isDefaultCallApp: () => ipcRenderer.invoke("bz:is-default-call-app"),
  getStartup: () => ipcRenderer.invoke("bz:startup-get"),
  setStartup: (on) => ipcRenderer.invoke("bz:startup-set", !!on),
  supportReport: (header) => ipcRenderer.invoke("bz:support-report", String(header || "")),
  // Chiffrement des secrets (mot de passe SIP, jeton push) par le coffre du systeme
  sealSecret: (v) => String(ipcRenderer.sendSync("bz:seal", String(v)) || ""),
  openSecret: (v) => String(ipcRenderer.sendSync("bz:open", String(v)) || ""),
  // Compte gere : requetes au serveur de provisioning (sans CORS), voir electron/main.cjs
  managedFetch: (url, init) => ipcRenderer.invoke("bz:managed-fetch", String(url), init ? JSON.parse(JSON.stringify(init)) : {}),
  // Appels manques : notification du systeme avec Rappeler / Plus tard
  notifyMissed: (n) => ipcRenderer.send("bz:notify-missed", JSON.parse(JSON.stringify(n || {}))),
  onMissedAction: (cb) =>
    ipcRenderer.on("bz:missed-action", (_e, a) => cb(String(a?.action), String(a?.number ?? ""), String(a?.name ?? ""))),
  // Mini-fenetre d'appel flottante (app reduite), voir electron/mini-call.html
  setCallState: (state) => ipcRenderer.send("bz:call-state", state ? JSON.parse(JSON.stringify(state)) : null),
  miniLevels: (levels) => ipcRenderer.send("bz:mini-levels", Array.isArray(levels) ? levels.slice(0, 5).map(Number) : null),
  onMiniAction: (cb) => ipcRenderer.on("bz:mini-action", (_e, a) => cb(String(a))),
  // Mises a jour
  checkUpdate: () => ipcRenderer.invoke("bz:update-check"),
  installUpdate: () => ipcRenderer.invoke("bz:update-install"),
  onUpdateProgress: (cb) => ipcRenderer.on("bz:update-progress", (_e, p) => cb(Number(p) || 0)),
  // SIP classique (UDP) et voix RTP, voir electron/sip-udp.cjs
  sip: {
    open: (host, port) => ipcRenderer.invoke("bz:sip-open", String(host), Number(port) || 5060),
    send: (text) => ipcRenderer.send("bz:sip-send", String(text)),
    close: () => ipcRenderer.send("bz:sip-close"),
    onMessage: (cb) => ipcRenderer.on("bz:sip-message", (_e, text) => cb(String(text))),
    onError: (cb) => ipcRenderer.on("bz:sip-error", (_e, msg) => cb(String(msg))),
    rtpOpen: (callId) => ipcRenderer.invoke("bz:rtp-open", String(callId)),
    rtpRemote: (callId, address, port, payloadType, dtmfType, sending) =>
      ipcRenderer.send("bz:rtp-remote", String(callId), String(address), Number(port), Number(payloadType), Number(dtmfType), !!sending),
    rtpSend: (callId, pcm) => ipcRenderer.send("bz:rtp-send", String(callId), pcm),
    rtpDtmf: (callId, digit) => ipcRenderer.invoke("bz:rtp-dtmf", String(callId), String(digit)),
    rtpClose: (callId) => ipcRenderer.send("bz:rtp-close", String(callId)),
    onRtp: (cb) => ipcRenderer.on("bz:rtp", (_e, callId, pcm) => cb(String(callId), pcm)),
  },
});
