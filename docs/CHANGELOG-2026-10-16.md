# Mise à jour API — 16/10/2026

Réponse à `BACKEND-TODO.md` (15/10/2026). La spec complète est dans [`openapi.json`](openapi.json) (68 routes, à jour). Toutes les routes sont préfixées par `/api/v1`.

| # | Demande | Statut |
|---|---|---|
| 1 | Compte testeur Apple / Google | ✅ compte prêt, pass de 90 jours ; reste à configurer le `.env` de production |
| 2 | `PUBLIC_BASE_URL`, migrations, `500` sur `/app/subscriptions/me` | ✅ migrations à jour, `500` corrigé ; `PUBLIC_BASE_URL` reste à configurer en production |
| 3 | `DELETE /app/auth/me` | ✅ |
| 4 | `POST /app/auth/phone/status` et `purpose: "SIGN_UP"` | ✅ |
| 5 | `POST /app/auth/pin/login` avec numéro + PIN | ✅ |

---

## 1. Compte testeur

- Numéro : **+224 600 00 01 02** (`+224600000102`). Ce numéro nous appartient et aucun SMS n'y est jamais envoyé.
- Code : transmis séparément, il ne change pas.
- Pass actif de 90 jours, jusqu'au 14/01/2027.

Parcours habituel : « Se connecter », saisir le numéro, puis le code. `phone/status` répond `exists: true`.

## 2. Configuration et migrations

- **Migrations** : toutes appliquées en production, y compris `20261014090000_pass_grants_expiry_sms`, `20261015090000_station_gas_sizes` et la nouvelle `20261016090000_account_deletion_sign_up`.
- **`500` « Erreur interne lors de l'authentification »** sur `GET /app/subscriptions/me` : c'était une colonne manquante (migration pas encore appliquée le 14/10). C'est corrigé ; le testeur reçoit bien `200` sur cette route.
- **`PUBLIC_BASE_URL`** : à définir sur le serveur de production (`https://carbugui.kedi-tech.com`). Tant qu'il manque, `pass-link` répond `503`.

## 3. `DELETE /app/auth/me` — suppression du compte

```http
DELETE /api/v1/app/auth/me
Authorization: Bearer <token chauffeur>
```

La route suit la page https://carbugui.expo.app/suppression-compte.

- **Supprimés immédiatement** : le compte, le numéro, le nom, les sessions, le code PIN, les jetons push, l'historique de recherches, les messages au support et les pass (un pass actif est perdu).
- **Conservés** :
  - les paiements (montant, date, références), détachés du compte (`accountId: null`) et sans le numéro du payeur ;
  - les signalements, avec `accountId: null`.
- **Tous les tokens** du compte sont refusés dès l'appel suivant (`401`).
- Le numéro est libéré : la personne peut se réinscrire.
- Réponses : `200 { "success": true }`, `401` sans token valide, `403` pour un compte STATION ou ADMIN.

La suppression est **immédiate**. La page web parle d'un délai de 30 jours au plus, donc elle reste vraie.

## 4. `POST /app/auth/phone/status`

```http
POST /api/v1/app/auth/phone/status
{ "phoneNumber": "+224622334455" }
```

```json
{ "success": true, "data": { "exists": true, "hasPin": true } }
```

- `exists` : un compte DRIVER non supprimé existe pour ce numéro.
- `hasPin` : ce compte a un code PIN.
- Aucun SMS n'est envoyé.
- Le numéro est accepté dans les formats habituels (`622 33 44 55`, `00224…`). Un numéro invalide renvoie `400`.
- **Limites** : 10 appels par minute et par IP, et 20 par heure et par numéro. Au-delà, la réponse est `429` avec un `message`.

**`purpose: "SIGN_UP"` est en ligne** dans `POST /app/auth/otp/request` :

| `purpose` | Numéro déjà inscrit | Numéro inconnu |
|---|---|---|
| `SIGN_UP` (« Créer un compte ») | **`409`** « Ce numéro a déjà un compte. Connectez-vous. », sans SMS | code envoyé, compte créé à la vérification |
| `SIGN_IN` (« Se connecter », par défaut) | code envoyé | aujourd'hui : code envoyé et compte créé (comme avant). **Plus tard : `404`** « Aucun compte n'est associé à ce numéro. », sans SMS |

**Pourquoi `SIGN_IN` ne refuse pas encore un numéro inconnu.** Les versions de l'app déjà installées créent les comptes avec `SIGN_IN`. Un `404` immédiat les empêcherait de s'inscrire. Le refus s'active côté serveur avec `OTP_STRICT_SIGN_IN=true`. **Dites-nous quand la version qui envoie `SIGN_UP` est assez répandue**, et nous l'activerons.

Un `purpose` inconnu renvoie maintenant `400`. Avant, c'était une erreur `500`.

## 5. `POST /app/auth/pin/login` avec numéro + PIN

```json
{ "phoneNumber": "+224622334455", "pin": "1234", "deviceId": "…", "deviceName": "…", "platform": "ANDROID" }
```

- En cas de succès, une nouvelle session est créée, comme avec `otp/verify`. Réponse identique : `{ success, accessToken, refreshToken, account }`.
- `401` « Numéro ou code PIN incorrect. » : **même message** pour un PIN faux et pour un numéro inconnu.
- `400` : le compte n'a pas de PIN (ou il manque un champ).
- `403` : compte suspendu.
- `429` : verrouillage.
- **Verrouillage par numéro** : 5 PIN faux bloquent ce numéro 15 minutes, **quel que soit l'appareil**. `pin/forgot` permet d'en sortir.
- **Limite par IP** : 30 essais toutes les 15 minutes.
- L'ancien mode `{ refreshToken, pin }` est inchangé. Sans `refreshToken`, c'est le mode numéro + PIN qui s'applique.

---

## Autres changements

- **Bug corrigé** : deux connexions du même compte dans la même seconde (double appui sur « Valider ») renvoyaient `409`. C'est corrigé pour tous les types de comptes.
- Si un chauffeur supprime son compte pendant qu'un paiement Djomy est en cours, le paiement est enregistré, mais aucun pass n'est accordé.
