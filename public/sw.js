// Service worker : app installable, coquille hors ligne, et notifications push d'appel (PWA).
// Stratégie « réseau d'abord » pour toujours servir la dernière version quand c'est possible.
const CACHE = "pbxphone-v5";

// Langue des notifications : celle du navigateur (français par défaut)
const EN = !/^fr/i.test(self.navigator.language || "fr");
const L = (fr, en) => (EN ? en : fr);

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(["./", "./index.html", "./manifest.webmanifest"])));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match("./index.html"))),
  );
});

// ---------------------------------------------------------------- appels entrants (push web)

const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("push", (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    /* contenu illisible */
  }
  e.waitUntil(
    (async () => {
      const tag = `call-${d.id || "x"}`;
      if (d.type === "cancel") {
        // L'appelant a raccroché : on retire la notification
        for (const n of await self.registration.getNotifications({ tag })) n.close();
        // Les navigateurs exigent d'afficher quelque chose à chaque push : appel manqué
        if (d.reason !== "answered") {
          await self.registration.showNotification(L("Appel manqué", "Missed call"), { body: d.name || d.from || "", tag, silent: true });
        }
        return;
      }
      if (d.type !== "incoming_call") return;
      // L'app est ouverte : elle se connecte tout de suite et fera sonner l'appel elle-même
      for (const c of await windows()) c.postMessage({ ...d, type: "incoming_call" });
      const who = d.name && d.name !== d.from ? `${d.name} (${d.from})` : d.from || "Numéro inconnu";
      await self.registration.showNotification(L("Appel entrant", "Incoming call"), {
        body: who,
        tag,
        renotify: true,
        requireInteraction: true,
        vibrate: [800, 400, 800, 400, 800],
        icon: "./icons/icon-192.png",
        badge: "./icons/icon-192.png",
        data: d,
        actions: [
          { action: "answer", title: L("Répondre", "Answer") },
          { action: "decline", title: L("Refuser", "Decline") },
        ],
      });
    })(),
  );
});

self.addEventListener("notificationclick", (e) => {
  const d = e.notification.data || {};
  e.notification.close();
  e.waitUntil(
    (async () => {
      // Appel manqué : Rappeler / Plus tard (ou clic = ouvrir l'historique)
      if (d.type === "missed") {
        const action = e.action === "callback" || e.action === "later" ? e.action : "open";
        const list = await windows();
        if (list[0]) {
          list[0].postMessage({ type: "missed-action", action, number: d.number, name: d.name || "" });
          if (action !== "later") return list[0].focus();
          return;
        }
        const u = new URL("./", self.location.href);
        u.searchParams.set("missed", d.number);
        u.searchParams.set("action", action);
        if (d.name) u.searchParams.set("name", d.name);
        return self.clients.openWindow(u.href);
      }
      if (d.type !== "incoming_call") {
        const list = await windows();
        return list[0] ? list[0].focus() : self.clients.openWindow("./");
      }
      if (e.action === "decline") {
        // Refus : le PBX bascule l'appelant sur « occupé » (messagerie vocale)
        try {
          await fetch(`${d.gw}/v1/calls/${d.id}/decline`, { method: "POST" });
        } catch {
          /* hors ligne */
        }
        return;
      }
      // Répondre (ou clic sur la notification) : ouvre l'app, qui se connecte et décroche
      const list = await windows();
      if (list[0]) {
        list[0].postMessage({ ...d, type: "answer" });
        return list[0].focus();
      }
      const u = new URL("./", self.location.href);
      u.searchParams.set("call", d.id);
      u.searchParams.set("gw", d.gw);
      u.searchParams.set("answer", "1");
      return self.clients.openWindow(u.href);
    })(),
  );
});
