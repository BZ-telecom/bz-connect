// Envoi de push Apple (APNs) en HTTP/2 avec une clé d'authentification .p8 (token-based).
// Push VoIP (PushKit) pour réveiller l'app et afficher l'appel via CallKit.
import http2 from "node:http2";
import { signJwt } from "./jwt.js";

export function createApns({ keyPem, keyId, teamId, bundleId, sandbox = false, log = console }) {
  const origin = sandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  let jwt = "";
  let jwtAt = 0;
  let session;

  function bearer() {
    // Apple demande de renouveler le jeton entre 20 et 60 minutes
    if (!jwt || Date.now() - jwtAt > 45 * 60_000) {
      jwt = signJwt({ alg: "ES256", kid: keyId }, { iss: teamId, iat: Math.floor(Date.now() / 1000) }, keyPem);
      jwtAt = Date.now();
    }
    return jwt;
  }

  function getSession() {
    if (!session || session.closed || session.destroyed) {
      session = http2.connect(origin);
      session.on("error", (e) => {
        log.warn?.(`[apns] session: ${e.message}`);
        session = undefined;
      });
      session.on("goaway", () => (session = undefined));
      session.setTimeout(10 * 60_000, () => session?.close());
    }
    return session;
  }

  /**
   * @param {string} deviceToken  jeton hexadécimal (PushKit pour type "voip")
   * @param {object} payload      contenu JSON livré tel quel à l'app
   * @param {{type?: "voip"|"alert", collapseId?: string}} opts
   */
  function send(deviceToken, payload, { type = "voip", collapseId } = {}) {
    const headers = {
      ":method": "POST",
      ":path": `/3/device/${deviceToken}`,
      authorization: `bearer ${bearer()}`,
      "apns-topic": type === "voip" ? `${bundleId}.voip` : bundleId,
      "apns-push-type": type,
      "apns-priority": "10",
      // 0 = ne pas stocker : un appel entrant n'a plus de sens s'il arrive en retard
      "apns-expiration": "0",
      "content-type": "application/json",
    };
    if (collapseId) headers["apns-collapse-id"] = collapseId;

    return new Promise((resolve) => {
      let status = 0;
      let body = "";
      let req;
      try {
        req = getSession().request(headers);
      } catch (e) {
        resolve({ ok: false, status: 0, body: e.message });
        return;
      }
      req.setEncoding("utf8");
      req.on("response", (h) => (status = Number(h[":status"])));
      req.on("data", (d) => (body += d));
      req.on("end", () =>
        resolve({
          ok: status === 200,
          status,
          body,
          unregistered: status === 410 || (status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(body)),
        }),
      );
      req.on("error", (e) => resolve({ ok: false, status: 0, body: e.message }));
      req.setTimeout(5000, () => {
        req.close();
        resolve({ ok: false, status: 0, body: "timeout" });
      });
      req.end(JSON.stringify(payload));
    });
  }

  return { send, close: () => session?.close() };
}
