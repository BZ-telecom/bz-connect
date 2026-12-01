import { TEST_ENV } from "./test-env";

// Réglages propres à la marque (une version « marque blanche » ne change que ce fichier,
// le logo dans public/icons et les couleurs dans src/styles/base.css).

export const BRAND = {
  name: "BZ Connect",
  appId: "ca.bztelecom.phone",
  /**
   * Nombre maximal de touches programmables (BLF, numéros abrégés, parking, fonctions).
   * BZ Connect : 48. Future déclinaison « BZ Queue » (même logo, en bleu) : illimité (Infinity).
   */
  maxKeys: 48,
  /**
   * Interception d'appel (répondre au poste d'un collègue qui sonne : ** + poste, *8 groupe).
   * Réservée à BZ Queue : false dans BZ Connect (bouton, option des touches et réglages retirés).
   */
  callPickup: false,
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
  /**
   * Compte géré : adresse de l'API du serveur de provisioning BZ Connect (…/api/v1).
   * Vide = service pas encore en ligne (l'écran Compte géré l'indique). Pour essayer :
   * localStorage.setItem("pbxphone.managedApi", "https://serveur/api/v1") dans la console.
   */
  managedApiUrl: "",
};
