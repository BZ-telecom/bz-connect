// Environnement de TEST — utilisé uniquement avec « npm run dev » (import.meta.env.DEV).
// En production (« npm run build »), ces valeurs sont ignorées et la carte de test n'apparaît pas.
export const TEST_ENV = {
  /** Serveur Asterisk de test : affiche la carte « Serveur Asterisk de test » dans Réglages. Vide = désactivé. */
  server: "192.168.2.160",
  /** Domaine ajouté quand on tape seulement « 7001 » dans « 1. Nom d'utilisateur et mot de passe ». */
  defaultDomain: "192.168.2.160",
};
