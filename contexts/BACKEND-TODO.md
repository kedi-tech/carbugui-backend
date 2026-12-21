# Backend: what the app needs before the store release

From the CARBUGUI app team, 15/10/2026. Checked against production
(`carbugui.kedi-tech.com`) the same day. The app side is already built for everything below.

**Priority:** 1 to 3 block the store submission. 4 and 5 are improvements the app is waiting
for.

---

## 1. Reviewer test account (blocks Apple and Google review)

Reviewers can't receive a Guinean SMS.

1. Production `.env`: `REVIEW_PHONE_NUMBER=+224…` (a number we control, not a customer's) and
   `REVIEW_OTP_CODE=` followed by 6 digits. Restart.
2. Give it a pass:
   `POST /api/v1/admin/subscriptions/grant`
   `{ "phoneNumber": "+224…", "durationDays": 90, "note": "App Review" }`
3. **Send us the number and the code** to put in the store forms.

## 2. `PUBLIC_BASE_URL` and migrations

- `POST /app/subscriptions/pass-link` exists, but answered **503** « Service momentanément
  indisponible ». Please set `PUBLIC_BASE_URL` (public https address) in production. It's also
  needed for the sign-up SMS link, the expiry SMS, and the Djomy return page `/pass/merci`.
- Confirm all migrations are deployed (`npx prisma migrate deploy`), including
  `20261014090000_pass_grants_expiry_sms` and `20261015090000_station_gas_sizes`.
- Earlier, `GET /app/subscriptions/me` answered **500** « Erreur interne lors de
  l'authentification » with a valid driver token. Please confirm it's fixed.

## 3. `DELETE /app/auth/me`: account deletion (blocks Apple)

Apple requires an account to be deletable **from inside the app** (guideline 5.1.1(v)). Today
the app's « Supprimer mon compte » only sends a WhatsApp message to the team.

```http
DELETE /api/v1/app/auth/me
Authorization: Bearer <driver access token>
```

- Deletes the DRIVER account: sessions, PIN, push tokens, search history, support messages.
  Frees the phone number.
- Keeps payment records (legal), detached from the account (`accountId: null`). Keeps station
  reports, with `accountId: null`.
- Revokes every token at once: the next call with the old token gets `401`.
- `200 { "success": true }`. `403` for a STATION or ADMIN account.

What the app promises users is on https://carbugui.expo.app/suppression-compte. Please match
it.

## 4. `POST /app/auth/phone/status`: sign-in vs sign-up

**Problem today:** « Se connecter » with a number that has no account still sends a code, and
`otp/verify` silently **creates** the account. Sign-in should only work for registered numbers.

```http
POST /api/v1/app/auth/phone/status
{ "phoneNumber": "+224622334455" }
```

```json
{ "success": true, "data": { "exists": true, "hasPin": true } }
```

- `exists`: a DRIVER account with this number exists (not DELETED).
- `hasPin`: that account has a PIN.
- **Rate-limit it** (e.g. 10/min per IP, 20/hour per number), or it can be used to list
  registered numbers.

What the app does with it (already built):
- « Se connecter » + `exists: false` → no SMS, « Aucun compte n'est associé à ce numéro ».
- « Créer un compte » + `exists: true` → no SMS, « Ce numéro a déjà un compte ».
- `exists && hasPin` → PIN screen instead of SMS (item 5).

Optional but recommended, to enforce it on the server too: accept
`"purpose": "SIGN_UP"` in `POST /app/auth/otp/request`. Then `SIGN_IN` refuses an unknown number
(`404`) and `SIGN_UP` refuses a known one (`409`). Tell us when it's live, and the app will send
it.

## 5. `POST /app/auth/pin/login` with number + PIN

Today it only accepts `{ refreshToken, pin }`, so the PIN works only on the phone that already
holds a session. Please also accept:

```json
{ "phoneNumber": "+224622334455", "pin": "1234", "deviceId": "…", "deviceName": "…", "platform": "ANDROID" }
```

- Success: create a session like `otp/verify`. Same response:
  `{ success, accessToken, refreshToken, account }`.
- `401` wrong PIN **or** unknown number (same message for both). `400` no PIN on the account.
  `429` lockout.
- **Lockout counted per phone number**: 5 wrong PINs → 15 minutes. Plus a per-IP limit.

Full spec: `docs/phone-pin-login.md`.

---

## When done

Please send:
1. The test number and code (item 1).
2. The updated `openapi.json`. The changelogs refer to it, but our copy predates 14/10.
3. A short changelog, like the previous ones.
