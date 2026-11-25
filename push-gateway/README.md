# bz-push-gateway

Passerelle de notifications push pour réveiller l'app BZ Télécom lors d'un appel entrant
FreePBX. Node.js 20+, **aucune dépendance npm**.

```bash
npm test     # 7 tests (JWT APNs, OAuth/FCM, appareils, réveil, prêt/refus/annulation)
npm start    # nécessite les variables de bz-push-gateway.env.example
```

Installation, configuration FreePBX et intégration dans l'app : voir `../docs/PUSH.md`.
