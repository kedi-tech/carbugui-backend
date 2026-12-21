# Mise à jour API — 21/12/2026

Compte testeur App Review : plus jamais de code PIN.

## Le problème

Apple n'a pas pu se connecter avec `+224600000102`. Le code fixe fonctionnait, mais un testeur avait posé un code PIN sur le compte. `POST /app/auth/phone/status` répondait donc `"hasPin": true`, et l'app demandait ce PIN, inconnu des testeurs suivants, au lieu du code.

## Ce qui change, pour `REVIEW_PHONE_NUMBER` uniquement

| # | Demande | Statut |
|---|---|---|
| 1 | Effacer le PIN existant, remettre `pinAttempts` et `pinLockedUntil` à zéro | ✅ fait automatiquement au démarrage du serveur |
| 2 | `phone/status` répond toujours `"hasPin": false` | ✅ |
| 3 | `pin/set` et `pin/reset` répondent « succès » sans enregistrer de PIN | ✅ |

### 1. PIN existant effacé

Au démarrage, le serveur efface le PIN du compte App Review : `pinHash` passe à `null`, `pinAttempts` à `0` et `pinLockedUntil` à `null`. Le déploiement suffit, sans manipulation en base. `npm run test-accounts` fait la même chose.

Par sécurité, chaque appel à `pin/set` ou `pin/reset` sur ce compte efface aussi tout PIN qui resterait.

### 2. `POST /app/auth/phone/status`

```json
{ "success": true, "data": { "exists": true, "hasPin": false } }
```

`hasPin` vaut toujours `false` pour ce numéro. L'app va donc toujours vers l'écran du code.

### 3. Routes PIN

| Route | Réponse pour le compte App Review | Ce qui est enregistré |
|---|---|---|
| `POST /app/auth/pin/set` | `200 { "success": true, "message": "Code PIN enregistré.", "data": { "hasPin": false } }` | rien |
| `POST /app/auth/pin/forgot` | `200 { "success": true, "message": "Code envoyé au +224600000102." }` | rien : aucun code créé, aucun SMS |
| `POST /app/auth/pin/reset` | `200 { "success": true, "message": "Code PIN mis à jour avec succès." }`, quel que soit le `code` | rien |

- Les réponses ont le même format que pour un compte normal. L'app n'a pas de cas particulier à gérer.
- Les contrôles de format restent actifs : un PIN qui ne fait pas 4 à 6 chiffres renvoie toujours `400`.
- `pin/login` ne peut pas aboutir sur ce compte, puisqu'il n'a jamais de PIN. Il répond `400` « Aucun code PIN configuré ». Avec `hasPin: false`, l'app ne l'appelle pas.

### Inchangé

- Le code fixe reste accepté **à tout moment** par `POST /app/auth/otp/verify`, sans demande préalable, sans expiration et depuis plusieurs appareils (voir `CHANGELOG-2026-11-23.md`).
- Aucun SMS n'est envoyé à ce numéro.
- Les autres comptes, Driver_test compris, gardent le fonctionnement normal du PIN.

## Test demandé

1. `POST /app/auth/otp/verify` avec le numéro testeur et son code, puis récupérer l'`accessToken`.
2. `POST /app/auth/pin/set` `{ "pin": "1234" }` : réponse `200`, `hasPin: false`.
3. `POST /app/auth/phone/status` `{ "phoneNumber": "+224600000102" }` : réponse `"exists": true, "hasPin": false`.

Ce scénario a été vérifié avant livraison, ainsi que `pin/forgot` et `pin/reset` sur le compte testeur, et un compte normal qui garde son PIN (`hasPin: true`).

## Côté app

Rien à changer.

## Déploiement

- Aucune migration.
- `REVIEW_PHONE_NUMBER` et `REVIEW_OTP_CODE` doivent rester définis dans le `.env` de production.
- Au redémarrage, le journal affiche `🧪 PIN du compte App Review effacé.` si un PIN était présent.
- `openapi.json` est à jour.
