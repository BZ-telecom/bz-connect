import { TEST_ENV } from "./test-env";

// Réglages propres à la marque (une version « marque blanche » ne change que ce fichier,
// le logo dans public/icons et les couleurs dans style.css).

export const BRAND = {
  name: "Bz Direct",
  appId: "ca.bztelecom.phone",
  /**
   * Domaine utilisé quand le client saisit seulement « 1001 » comme nom d'utilisateur.
   * Vide = le format « extension@serveur » est obligatoire.
   */
  defaultDomain: import.meta.env.DEV ? TEST_ENV.defaultDomain : "",
  /**
   * Serveur de provisioning interrogé à la connexion par nom d'utilisateur / mot de passe
   * (authentification HTTP Basic, réponse JSON ou XML Linphone, voir docs/PROVISIONING.md).
   * Vide = l'app configure directement le compte SIP avec les réglages par défaut.
   */
  loginUrl: "",
};
