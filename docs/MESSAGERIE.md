# Étude : messagerie texte dans l'app (à venir)

**Oui, c'est faisable**, et l'app actuelle est prête à l'accueillir : SIP.js gère les messages
SIP (`MESSAGE`), et on a déjà la passerelle (push, appareils) pour livrer les messages app fermée.

## Trois niveaux possibles

| Niveau | Ce que ça permet | Côté serveur | Effort |
|---|---|---|---|
| **1. Messages internes temps réel** | Clavardage entre extensions (7001 ↔ 7002), app ouverte | Asterisk : `res_pjsip_messaging` + `message_context` dans le dialplan (`MessageSend`) | 2–3 jours |
| **2. Messagerie complète interne** | Historique, messages reçus app fermée (push), accusés de lecture, plusieurs appareils synchronisés, pièces jointes | Petit service de messagerie (extension de `push-gateway` + base SQLite) : stocke, distribue, pousse | 2–3 semaines |
| **3. SMS / MMS avec l'extérieur** | Envoyer / recevoir des SMS sur le numéro de l'entreprise (DID) | Fournisseur avec API SMS sur vos numéros (ex. Telnyx, Twilio, VoIP.ms, Flowroute…) + webhooks vers le service du niveau 2 | +1–2 semaines après le niveau 2 |

## Recommandation

- **Ne pas s'appuyer seulement sur SIP MESSAGE** (niveau 1) : Asterisk ne stocke pas les
  messages. Si l'app est fermée ou hors ligne, le message est perdu. Sur mobile, c'est presque
  toujours le cas.
- **Viser directement le niveau 2**, en réutilisant la passerelle :
  `POST /v1/messages` (envoi), `GET /v1/messages?since=` (synchronisation), push « nouveau
  message » vers iOS / Android / navigateur, authentification avec le même jeton que les push.
- **Le niveau 3 (SMS)** se branche ensuite sur le même service. Il faut vérifier que le
  fournisseur des DID de BZ Télécom offre une API SMS (sinon, porter les numéros pour le texte
  chez un fournisseur qui le fait). Au Canada, l'envoi de SMS d'entreprise demande souvent
  l'enregistrement des numéros auprès du fournisseur (lutte anti-pourriel).

## Dans l'app

Un 5ᵉ onglet **Messages** : liste de conversations, fil de discussion, champ d'envoi, badge
de non-lus. Les contacts et l'annuaire servent déjà de carnet d'adresses. Le badge suit la même
logique que les appels manqués (icône de bureau, onglet).

## Points à décider avant de commencer

1. Messagerie **interne seulement**, ou aussi **SMS clients** ?
2. Durée de **conservation** des messages (Loi 25 : informer les utilisateurs, limiter la durée).
3. Hébergement du service de messagerie : sur le serveur FreePBX, ou un serveur séparé
   (recommandé si plusieurs clients / PBX).



## REDIGE PAR CLAUDE POUR TOI MARC-ANTOINE. J'AI RIEN CHERCHÉ PERSO HAHA.