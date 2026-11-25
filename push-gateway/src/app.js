// Routes HTTP de la passerelle. Aucune dépendance : node:http + fetch.
//
// Appelées par FreePBX (internes : clé WAKE_KEY + requête locale) :
//   POST /v1/wake               ext, from, name          → « <id> » ou « none »
//   GET  /v1/calls/:id          ?key=…                   → waiting | ready | declined | cancelled | gone
//   POST /v1/calls/:id/cancel   key                      → l'appelant a raccroché
//
// Appelées par l'app (publiques, derrière le reverse proxy HTTPS) :
//   POST   /v1/devices          {ext, domain, auth, platform, token}   enregistre l'appareil
//   DELETE /v1/devices          {ext, domain, auth, token}             le retire
//   POST   /v1/calls/:id/ready     l'app est enregistrée en SIP : FreePBX peut faire sonner
//   POST   /v1/calls/:id/decline   l'utilisateur a refusé depuis l'écran d'appel natif
//   GET    /v1/calls/:id/status    l'appelant a-t-il raccroché ?
//   GET    /v1/webpush/key         clé publique VAPID (abonnement push des navigateurs / PWA)
//   POST   /v1/report              rapport de plantage de l'app (même authentification que /devices)
//   GET    /v1/voicemail                        liste des messages de SA boîte vocale
//   GET    /v1/voicemail/:dossier/:msg/audio    son du message (wav)
//   POST   /v1/voicemail/INBOX/:msg/read        marqué comme écouté (INBOX → Old)
//   DELETE /v1/voicemail/:dossier/:msg          supprimé
//   Messagerie : en-têtes X-Bz-Ext, X-Bz-Domain, X-Bz-Auth (même jeton que /devices) ;
//   ?context=… pour une boîte hors du contexte par défaut. On n'accède qu'à SA propre boîte.
// L'identifiant d'appel est un secret aléatoire de 128 bits, transmis uniquement dans le push.

import crypto from "node:crypto";
import fs from "node:fs";

const CALL_TTL_MS = 120_000;

export function accountKey(ext, domain) {
  return `${ext}@${domain}`.toLowerCase();
}

/** Jeton d'authentification de l'app pour un compte : HMAC-SHA256(PUSH_SECRET, "ext@domaine"). */
export function pushToken(secret, ext, domain) {
  return crypto.createHmac("sha256", secret).update(accountKey(ext, domain)).digest("hex");
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ""));
  const y = Buffer.from(String(b ?? ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function readBody(req, limit = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error("trop gros"), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  if ((req.headers["content-type"] || "").includes("application/json")) {
    try {
      return JSON.parse(raw);
    } catch {
      throw Object.assign(new Error("JSON invalide"), { status: 400 });
    }
  }
  return Object.fromEntries(new URLSearchParams(raw)); // format du CURL() d'Asterisk
}

export function createApp({ config, store, senders, voicemail, log = console }) {
  /** @type {Map<string, {account: string, ext: string, state: string, from: string, name: string, createdAt: number}>} */
  const calls = new Map();
  const sweep = setInterval(() => {
    const limit = Date.now() - CALL_TTL_MS;
    for (const [id, c] of calls) if (c.createdAt < limit) calls.delete(id);
  }, 30_000);
  sweep.unref();

  const isLocal = (req) => {
    const a = req.socket.remoteAddress || "";
    const local = a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
    // Derrière un reverse proxy, tout semble local : la présence de X-Forwarded-For trahit l'extérieur
    return local && !req.headers["x-forwarded-for"];
  };
  const internalOk = (req, key) =>
    !!config.wakeKey && safeEqual(key, config.wakeKey) && (config.allowRemoteWake || isLocal(req));

  const reportCounts = new Map(); // anti-abus : rapports par compte et par heure

  async function pushTo(account, payload) {
    const devices = store.list(account);
    const results = await Promise.all(
      devices.map(async (d) => {
        let r;
        if (d.platform === "ios" && senders.apns) r = await senders.apns.send(d.token, payload, { type: "voip" });
        else if (d.platform === "android" && senders.fcm) r = await senders.fcm.send(d.token, payload);
        else if (d.platform === "web" && senders.web && d.sub)
          r = await senders.web.send(d.sub, payload, { topic: String(payload.id ?? "").slice(0, 32) || undefined });
        else r = { ok: false, status: 0, body: `aucun service push configuré pour ${d.platform}` };
        if (r.unregistered) store.remove(d.token);
        if (!r.ok) log.warn?.(`[push] ${account} ${d.platform} ${d.token.slice(0, 8)}… → ${r.status} ${r.body}`);
        return r.ok;
      }),
    );
    return results.filter(Boolean).length;
  }

  async function route(req, url) {
    const m = url.pathname.match(/^\/v1\/calls\/([a-f0-9]{32})(?:\/(ready|decline|cancel|status))?$/);

    if (req.method === "GET" && url.pathname === "/health") return [200, "ok"];

    if (req.method === "GET" && url.pathname === "/v1/webpush/key") {
      return senders.web ? [200, senders.web.publicKey] : [404, { error: "web push non configuré" }];
    }

    // ---------------------------------------------------------------- rapports de plantage (app)
    if (req.method === "POST" && url.pathname === "/v1/report") {
      const b = await readBody(req);
      const ext = String(b.ext ?? "").trim();
      const domain = String(b.domain ?? config.domain ?? "").trim();
      if (!ext || !domain || !safeEqual(b.auth, pushToken(config.pushSecret, ext, domain))) return [403, { error: "jeton invalide" }];
      const account = accountKey(ext, domain);
      const hour = Math.floor(Date.now() / 3_600_000);
      const k = `${account}|${hour}`;
      const n = (reportCounts.get(k) ?? 0) + 1;
      reportCounts.set(k, n);
      if (n > 30) return [429, { error: "trop de rapports" }];
      const line = JSON.stringify({ receivedAt: new Date().toISOString(), account, ...(b.report ?? {}) });
      log.warn?.(`[report] ${account} ${String(b.report?.message ?? "").slice(0, 200)}`);
      if (config.reportsFile) {
        try {
          if (fs.existsSync(config.reportsFile) && fs.statSync(config.reportsFile).size > 5 * 1024 * 1024)
            fs.renameSync(config.reportsFile, `${config.reportsFile}.1`);
          fs.appendFileSync(config.reportsFile, line + "\n", { mode: 0o600 });
        } catch (e) {
          log.error?.(e);
        }
      }
      return [200, { ok: true }];
    }

    // ---------------------------------------------------------------- messagerie vocale visuelle (app)
    const vm = url.pathname.match(/^\/v1\/voicemail(?:\/(INBOX|Old)\/(msg\d{4})(?:\/(audio|read))?)?$/);
    if (vm) {
      if (!voicemail) return [404, { error: "messagerie visuelle non configurée" }];
      const ext = String(req.headers["x-bz-ext"] ?? "").trim();
      const domain = String(req.headers["x-bz-domain"] ?? config.domain ?? "").trim();
      if (!ext || !domain || !safeEqual(req.headers["x-bz-auth"], pushToken(config.pushSecret, ext, domain)))
        return [403, { error: "jeton invalide" }];
      const context = url.searchParams.get("context") || undefined;
      const [, folder, msg, sub] = vm;
      if (!folder && req.method === "GET") return [200, { messages: voicemail.list(ext, context) }];
      if (folder && sub === "audio" && req.method === "GET") {
        const a = voicemail.audio(ext, context, folder, msg);
        return [200, { __binary: a.buffer, type: a.type }];
      }
      if (folder === "INBOX" && sub === "read" && req.method === "POST")
        return [200, { id: voicemail.markRead(ext, context, msg) }];
      if (folder && !sub && req.method === "DELETE") {
        voicemail.remove(ext, context, folder, msg);
        return [200, { ok: true }];
      }
      return [405, { error: "méthode non permise" }];
    }

    // ---------------------------------------------------------------- appareils (app)
    if (url.pathname === "/v1/devices" && (req.method === "POST" || req.method === "DELETE")) {
      const b = await readBody(req);
      const ext = String(b.ext ?? "").trim();
      const domain = String(b.domain ?? config.domain ?? "").trim();
      if (!ext || !domain || !b.token) return [400, { error: "ext, domain et token requis" }];
      if (!safeEqual(b.auth, pushToken(config.pushSecret, ext, domain))) return [403, { error: "jeton invalide" }];
      if (req.method === "DELETE") {
        store.remove(String(b.token));
        return [200, { ok: true }];
      }
      if (b.platform === "web") {
        // Abonnement push d'un navigateur : { endpoint, keys: { p256dh, auth } }
        const sub = b.sub;
        let endpoint;
        try {
          endpoint = new URL(String(sub?.endpoint ?? ""));
        } catch {
          return [400, { error: "abonnement invalide" }];
        }
        if (endpoint.protocol !== "https:" || !sub?.keys?.p256dh || !sub?.keys?.auth)
          return [400, { error: "abonnement invalide" }];
        store.upsert(accountKey(ext, domain), {
          platform: "web",
          token: endpoint.href,
          sub: { endpoint: endpoint.href, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } },
        });
        return [200, { ok: true }];
      }
      if (b.platform !== "ios" && b.platform !== "android") return [400, { error: "platform : ios, android ou web" }];
      if (!/^[A-Za-z0-9:_\-.]{20,4096}$/.test(String(b.token))) return [400, { error: "token invalide" }];
      store.upsert(accountKey(ext, domain), { platform: b.platform, token: String(b.token) });
      return [200, { ok: true }];
    }

    // ---------------------------------------------------------------- réveil (FreePBX)
    if (url.pathname === "/v1/wake" && req.method === "POST") {
      const b = await readBody(req);
      if (!internalOk(req, b.key ?? url.searchParams.get("key"))) return [403, "forbidden"];
      const ext = String(b.ext ?? "").trim();
      const domain = String(b.domain || config.domain || "").trim();
      if (!ext || !domain) return [400, "ext requis"];
      const account = accountKey(ext, domain);
      if (!store.list(account).length) return [200, "none"];

      const id = crypto.randomBytes(16).toString("hex");
      const call = {
        account,
        ext,
        state: "waiting",
        from: String(b.from ?? "").slice(0, 64),
        name: String(b.name ?? "").slice(0, 80),
        createdAt: Date.now(),
      };
      calls.set(id, call);
      const sent = await pushTo(account, {
        type: "incoming_call",
        id,
        ext,
        from: call.from || "Inconnu",
        name: call.name || call.from || "Inconnu",
        gw: config.publicUrl,
      });
      if (!sent) {
        calls.delete(id);
        return [200, "none"];
      }
      log.info?.(`[wake] ${account} ← ${call.from} (${sent} appareil(s)) id=${id.slice(0, 8)}…`);
      return [200, id];
    }

    if (!m) return [404, { error: "introuvable" }];
    const [, id, action] = m;
    const call = calls.get(id);

    // ---------------------------------------------------------------- état (FreePBX, sondage)
    if (!action && req.method === "GET") {
      if (!internalOk(req, url.searchParams.get("key"))) return [403, "forbidden"];
      return [200, call ? call.state : "gone"];
    }

    if (action === "cancel" && req.method === "POST") {
      const b = await readBody(req);
      if (!internalOk(req, b.key ?? url.searchParams.get("key"))) return [403, "forbidden"];
      if (call && call.state !== "cancelled") {
        const answeredElsewhere = b.reason === "answered";
        call.state = "cancelled";
        await pushTo(call.account, { type: "cancel", id, reason: answeredElsewhere ? "answered" : "missed", gw: config.publicUrl });
      }
      return [200, "ok"];
    }

    // ---------------------------------------------------------------- app
    if (!call) return [404, { state: "gone" }];
    if (action === "status" && req.method === "GET") return [200, { state: call.state }];
    if ((action === "ready" || action === "decline") && req.method === "POST") {
      if (call.state === "waiting" || (action === "decline" && call.state === "ready"))
        call.state = action === "ready" ? "ready" : "declined";
      return [200, { state: call.state }];
    }
    return [405, { error: "méthode non permise" }];
  }

  async function handler(req, res) {
    let status = 500;
    let body = { error: "erreur interne" };
    try {
      const url = new URL(req.url, "http://localhost");
      [status, body] = await route(req, url);
    } catch (e) {
      status = e.status || 500;
      body = { error: e.status ? e.message : "erreur interne" };
      if (!e.status) log.error?.(e);
    }
    const cors = {
      "access-control-allow-origin": config.corsOrigin || "*",
      "access-control-allow-headers": "content-type, x-bz-ext, x-bz-domain, x-bz-auth",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    };
    if (body && body.__binary) {
      res.writeHead(status, { "content-type": body.type, "cache-control": "no-store", ...cors });
      res.end(body.__binary);
      return;
    }
    const isText = typeof body === "string";
    res.writeHead(status, {
      "content-type": isText ? "text/plain; charset=utf-8" : "application/json",
      "cache-control": "no-store",
      // La PWA appelle /ready et /status depuis un autre domaine
      "access-control-allow-origin": config.corsOrigin || "*",
      "access-control-allow-headers": "content-type, x-bz-ext, x-bz-domain, x-bz-auth",
      "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    });
    res.end(isText ? body : JSON.stringify(body));
  }

  return {
    handler: (req, res) => {
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": config.corsOrigin || "*",
          "access-control-allow-headers": "content-type, x-bz-ext, x-bz-domain, x-bz-auth",
          "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
        });
        res.end();
        return;
      }
      void handler(req, res);
    },
    calls,
    stop: () => clearInterval(sweep),
  };
}
