// Signature JWT minimale (ES256 pour APNs, RS256 pour Google OAuth) avec le module crypto de Node.
import crypto from "node:crypto";

export const b64url = (data) => Buffer.from(data).toString("base64url");

export function signJwt(header, payload, privateKeyPem) {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const key = crypto.createPrivateKey(privateKeyPem);
  const sig =
    header.alg === "ES256"
      ? crypto.sign("sha256", Buffer.from(input), { key, dsaEncoding: "ieee-p1363" })
      : crypto.sign("sha256", Buffer.from(input), key);
  return `${input}.${b64url(sig)}`;
}
