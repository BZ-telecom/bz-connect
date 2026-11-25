// Envoi de messages Firebase Cloud Messaging (API HTTP v1) avec un compte de service Google.
// Messages « data » de priorité haute : ils réveillent l'app Android même fermée.
import { signJwt } from "./jwt.js";

export function createFcm({ serviceAccount, fetchImpl = fetch }) {
  const sa = serviceAccount;
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  let access = "";
  let expiresAt = 0;

  async function accessToken() {
    if (access && Date.now() < expiresAt - 60_000) return access;
    const now = Math.floor(Date.now() / 1000);
    const assertion = signJwt(
      { alg: "RS256", typ: "JWT" },
      {
        iss: sa.client_email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: tokenUri,
        iat: now,
        exp: now + 3600,
      },
      sa.private_key,
    );
    const res = await fetchImpl(tokenUri, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(5000),
    });
    const j = await res.json();
    if (!res.ok) throw new Error(`OAuth Google : ${j.error_description || j.error || res.status}`);
    access = j.access_token;
    expiresAt = Date.now() + j.expires_in * 1000;
    return access;
  }

  /** @param {Record<string, unknown>} data  converti en chaînes (exigence FCM) */
  async function send(token, data, { ttl = "30s" } = {}) {
    const strData = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v ?? "")]));
    try {
      const res = await fetchImpl(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: "POST",
        headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
        body: JSON.stringify({ message: { token, data: strData, android: { priority: "HIGH", ttl } } }),
        signal: AbortSignal.timeout(5000),
      });
      const body = await res.text();
      return {
        ok: res.ok,
        status: res.status,
        body,
        unregistered: res.status === 404 || /UNREGISTERED|registration-token-not-registered/.test(body),
      };
    } catch (e) {
      return { ok: false, status: 0, body: e.message };
    }
  }

  return { send };
}
