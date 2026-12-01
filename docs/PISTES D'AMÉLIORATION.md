# Pistes d'amélioration — BZ Connect

Feuille de route rédigée le 28 novembre 2026, à partir de la version 1.4.0 de BZ Connect.
Elle regroupe ce qu'on peut ajouter pour dépasser 3CX et les autres softphones, et les façons d'en tirer des revenus.

Légende des forfaits proposés : **Base** (tous les postes) · **Pro** (option par poste) · **Queue** (BZ Queue, centres d'appels).

---

## 1. Avant de distribuer à des clients (indispensable)

| Chantier | Pourquoi |
|---|---|
| Mot de passe dans le coffre du téléphone (Trousseau iOS, Keystore Android) | Sur mobile, il est encore stocké en clair dans l'app. |
| Réveil par push testé sur de vrais téléphones, y compris en SIP classique | Sans lui, un mobile ne sonne pas quand l'app est fermée. |
| Installateurs signés (certificat de signature Windows, compte Apple) | Supprime les avertissements SmartScreen et Gatekeeper. |
| Mode « compte géré BZ Connect » branché sur le portail de Martin | Activation par code, droits par poste, touches poussées depuis le portail. |
| Test de la 1.4.0 en conditions réelles | Le nom BZ Connect, les données conservées et les touches BLF doivent être validés avant de publier. |

---

## 2. Ce que 3CX a et nous pas (pour les rattraper)

| Fonction chez 3CX | Notre réponse | Forfait |
|---|---|---|
| Transcription, résumé, notes et actions à faire après l'appel ; analyse du ton | La même chose, **hébergée chez BZ**, sans envoyer les appels à l'étranger (Loi 25) | Pro |
| Traduction d'appel en direct (iOS) | Sous-titres traduits pendant l'appel | Pro |
| Filtrage des appels par IA, réceptionniste IA | Réceptionniste hors des heures d'ouverture | Pro |
| Outils de file dans l'app mobile (agents et superviseurs) | BZ Queue | Queue |
| Synchronisation de la présence Teams | Dans les deux sens : un appel met Teams « En appel », une réunion met BZ Connect en Ne pas déranger | Pro |
| Contacts Google et Microsoft 365, connexion simplifiée | Synchronisation des contacts et connexion unique (SSO) | Base |
| Reconnaissance des contacts du CRM, modèles CRM | Fiche client à l'appel entrant | Pro |
| Contrôle du téléphone de bureau depuis l'ordinateur | Cliquer pour composer depuis l'ordinateur, l'appel part sur le Yealink | Pro |
| Choix du numéro sortant | Numéro d'affichage choisi par appel | Pro |
| Patron-secrétaire | Les appels du patron sonnent d'abord chez l'adjointe | Pro |
| Notification d'appel sur l'Apple Watch | Apple Watch et Wear OS | Base |
| Clavardage interne, avec transfert de conversation | Clavardage entre collègues, avec envoi de fichiers | Base |

**Notre avance à garder :** les touches BLF (voyants, interception, transfert d'un clic), une demande récurrente des utilisateurs de 3CX, et le fait que BZ Connect fonctionne avec FreePBX, à notre marque, alors que l'app de 3CX ne marche qu'avec un PBX 3CX.

---

## 3. Demandes des forums, encore peu ou pas réalisées

| Demande | Source | Ce qu'on ferait | Forfait |
|---|---|---|---|
| Historique d'appels identique sur tous les appareils | Forum 3CX (non pris en charge par 3CX) | Récupérer les appels (CDR) de FreePBX pour l'ordinateur, le mobile et le téléphone de bureau | Base |
| Statut Teams « occupé » pendant un appel du softphone | Liste de souhaits MicroSIP | Voir la section 2 | Pro |
| Envoyer un texto depuis le softphone | Liste de souhaits MicroSIP | Brancher l'onglet SMS déjà prévu | Pro |
| Toujours le bon micro et le bon haut-parleur | Liste de souhaits MicroSIP | Suivre le périphérique de communication de Windows ; profil audio par lieu (bureau, maison) | Base |
| Mes propres heures de travail et mes congés | Forum 3CX | Écran « Mes horaires » qui renvoie vers la messagerie vocale ou le cellulaire | Base |
| Motif de pause pour les agents de file (pause, dîner, réunion), avec rapports | Forum 3CX | Fonction de BZ Queue | Queue |
| Composer un numéro copié avec un raccourci clavier | Forum 3CX | Raccourci global sur ordinateur | Base |
| Voir par quel groupe d'appel l'appel est arrivé | Forum 3CX | Afficher le groupe ou la file dans l'appel et dans l'historique | Base |
| Carnets d'adresses CardDAV synchronisés | Liste de souhaits MicroSIP | Nextcloud, iCloud et autres | Base |
| Fiche client même après un menu vocal | Forum 3CX | Transmettre à l'app le choix du menu vocal et le numéro du client | Pro |
| Configuration plus simple et plus rapide | Communauté VoIP.ms | Déjà notre force (QR, provisioning) ; aller plus loin avec le portail | Base |

Déjà faits dans BZ Connect : filtres de l'historique (manqués, reçus, composés) et réduction près de l'horloge.

---

## 4. Autres fonctions qu'on trouve ailleurs (Zoiper, Bria, Acrobits, Dialpad, Aircall, RingCentral, Webex)

### Pendant l'appel
- Appel vidéo entre postes (WebRTC, base déjà présente) · **Pro**
- Partage d'écran pendant un appel interne · **Pro**
- Conférence à plus de 3, salle permanente avec lien pour les externes · **Pro**
- Enregistrement à la demande sur le PBX, écoute depuis l'historique · **Pro**
- Musique d'attente personnalisée par le client · **Base**
- Notes pendant l'appel, rattachées au contact · **Base**
- Suppression des bruits de fond par IA (clavier, chien, café) · **Pro**
- Indicateur de qualité réseau avant et pendant l'appel · **Base**

### Appels entrants
- Liste noire et filtre anti-pourriel en un geste · **Base**
- Sonnerie différente selon le groupe ou le numéro composé · **Base**
- Rappel d'un appel manqué depuis la notification · **Base**
- Refuser un appel avec un message rapide (« Je te rappelle dans 5 minutes ») · **Pro**
- Rappel automatique quand un poste occupé se libère (depuis une touche BLF rouge) · **Pro**
- Déposer un message vocal sans faire sonner le collègue · **Base**
- Intercom et pagination, avec réponse automatique · **Pro**

### Mobilité
- Bascule d'appel entre appareils (de l'ordinateur au cellulaire sans raccrocher) · **Pro**
- Bascule vers le réseau cellulaire quand le Wi-Fi est mauvais · **Pro**
- CarPlay et Android Auto · **Base**
- Renvoi automatique vers le cellulaire quand l'app perd la connexion · **Base**
- 911 avec adresse déclarée par l'utilisateur (nomade) · **Base**

### Collaboration
- Présence enrichie (« En réunion jusqu'à 14 h », « En vacances ») · **Base**
- Statut automatique depuis le calendrier Outlook ou Google · **Pro**
- Annuaire d'entreprise avec photo, service et poste · **Base**
- Tags et résultat d'appel (« vente », « suivi », « plainte ») · **Queue**

### Ordinateur
- Boutons des casques Jabra, Poly et EPOS (répondre, raccrocher, couper le micro) · **Base**
- Raccourcis clavier globaux · **Base**
- Fiche client à l'appel entrant (adresse web avec le numéro de l'appelant) · **Pro**

### Centres d'appels (BZ Queue)
- Touches BLF illimitées · **Queue**
- Connexion et déconnexion aux files depuis l'app · **Queue**
- Statistiques de file en direct (en attente, temps d'attente, agents libres) · **Queue**
- Écoute, chuchotement et intervention du superviseur (ChanSpy de FreePBX) · **Queue**
- Motifs de pause et rapports · **Queue**

### Administrateur et client
- Tableau de qualité d'appel par poste (pertes, gigue, MOS) · **Pro**
- Rapports d'utilisation (appels par employé, durées, manqués par service) · **Pro**
- Ne pas déranger programmé selon les heures d'ouverture · **Base**

### Pour se distinguer
- Accessibilité : sous-titres en direct pour les malentendants, lecteur d'écran complet · **Base**
- Vérification du réseau à l'ouverture de l'app (télétravail) · **Base**

---

## 5. Façons d'en tirer des revenus

1. **Options par poste**, grâce au découpage en modules et au portail : Base, Pro, Queue, et une option SMS avec une marge par message.
2. **IA locale et confidentielle** : transcription, résumé, messagerie vocale transcrite par courriel, réceptionniste IA. Facturée par poste ou à la minute.
3. **Marque blanche** : vendre l'app à d'autres fournisseurs FreePBX (Canada, France), à leur nom, avec le portail de provisioning, facturée par poste actif (le modèle d'Acrobits). La marque est déjà centralisée dans `src/config/brand.ts`.
4. **Revenus liés aux appels** : numéros virtuels et sans frais ajoutés depuis l'app, numéro d'affichage par client, forfaits internationaux.
5. **Services** : migration clés en main depuis 3CX, Teams Phone ou des lignes classiques ; intégration CRM sur mesure ; contrats de soutien.

---

## 6. Ordre conseillé

| Quand | Chantier | Pourquoi |
|---|---|---|
| Tout de suite | Tester et publier la 1.4.0 | Le nom et les touches BLF sont prêts. |
| Court terme | Mot de passe sécurisé sur mobile ; réveil push testé | Débloque une diffusion sérieuse. |
| Court terme | Mode « compte géré » + forfait Pro | Premier revenu par option. |
| Court terme | Boutons de casque ; patron-secrétaire ; liste noire | Remarqués tout de suite, faciles à vendre. |
| Moyen terme | Historique synchronisé avec le PBX ; « Mes horaires » ; statut Teams | Ce que 3CX ne fait pas ou que ses clients réclament. |
| Moyen terme | Messagerie vocale transcrite, puis transcription des appels | IA vendable, hébergée chez BZ. |
| Moyen terme | SMS | L'onglet existe déjà. |
| Long terme | BZ Queue (files, superviseur, statistiques) | Nouveau produit pour les centres d'appels. |
| Long terme | Marque blanche pour d'autres fournisseurs | Le plus gros potentiel de revenus. |

> Les fonctions des concurrents ont été relevées fin novembre 2026 (blog et forum de 3CX, liste de souhaits de MicroSIP, communauté VoIP.ms). Elles évoluent vite : à revérifier avant d'en faire un argument de vente.
