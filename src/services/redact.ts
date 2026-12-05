// Masquage des secrets dans tout ce qui est journalisé ou envoyé au support
// (journal d'activité, rapports d'erreur). Lot A3 de docs/Changements-app-securite.md.
//
// Ne doivent jamais apparaître : jetons (JWT d'accès, jetons opaques de rafraîchissement, de
// sondage ou de confirmation), contenu d'un QR de Compte géré, codes d'activation, mots de passe,
// et liens d'approvisionnement (#prov=, ?config=) qui peuvent contenir un secret.

const MASK = "[masqué]";

const RULES: [RegExp, string][] = [
  // Contenu d'un QR de Compte géré (activation ou QR permanent)
  [/\{[^{}]*bzconnect-managed-[^{}]*\}/g, `{QR ${MASK}}`],
  // Paires « clé": "valeur » sensibles dans du JSON
  [
    /("(?:password|sipPassword|secret|ha1|refreshToken|accessToken|pollToken|claimToken|challengeToken|pushToken|token|code)"\s*:\s*)"[^"]*"/gi,
    `$1"${MASK}"`,
  ],
  // Paramètres d'adresse sensibles
  [/([#?&](?:prov|config|code|token|auth|refreshToken|pollToken|claimToken)=)[^\s&#"']+/gi, `$1${MASK}`],
  // En-têtes d'autorisation
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, `$1${MASK}`],
  // JWT (trois blocs base64url)
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, MASK],
  // Jetons opaques du serveur de comptes : 43 caractères base64url
  // (sans « lookbehind », que les anciens iPhone ne savent pas lire)
  [/(^|[^A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, `$1${MASK}`],
  // Secrets scellés par le coffre (références) : inutiles au support
  [/enc:v1:[A-Za-z0-9:+/=_-]+/g, `enc:v1:${MASK}`],
];

/** Retire les secrets d'un texte avant de l'écrire dans un journal ou un rapport. */
export function redactSecrets(text: string): string {
  let out = String(text ?? "");
  for (const [re, by] of RULES) out = out.replace(re, by);
  return out;
}
