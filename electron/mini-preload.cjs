// Pont de la mini-fenetre d'appel (mini-call.html) : recoit l'etat de l'appel, renvoie les boutons
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("bzMini", {
  onState: (cb) => ipcRenderer.on("bz:mini-state", (_e, s) => cb(s)),
  onLevels: (cb) => ipcRenderer.on("bz:mini-levels", (_e, l) => cb(l)),
  action: (a) => ipcRenderer.send("bz:mini-action", String(a)),
});
