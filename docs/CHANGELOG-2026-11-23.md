# Mise à jour API — 23/11/2026

Correctif du compte testeur App Review, après le rejet d'Apple (« Ce code a expiré » sur `+224600000102`).

## Cause

Le code fixe du testeur restait lié à **une demande de code** (`otp/request`), utilisable une seule fois. Apple se connecte depuis plusieurs appareils :

1. le premier appareil consommait la demande ;
2. les suivants retombaient sur une demande plus ancienne, expirée ou déjà épuisée (3 essais) ;
3. d'où « Ce code a expiré » ou « Trop de tentatives », tant qu'un nouveau code n'était pas demandé.

## Correctif

Pour **`REVIEW_PHONE_NUMBER` uniquement**, `POST /app/auth/otp/verify` accepte `REVIEW_OTP_CODE` **à tout moment** :

- sans demande de code préalable (`otp/request` reste possible, mais n'est plus nécessaire) ;
- sans expiration ;
- depuis autant d'appareils que nécessaire, en même temps.

Aucun SMS n'est envoyé à ce numéro, comme avant. Les autres numéros gardent leur code à usage unique de 10 minutes, Driver_test compris.

**Nouvelle limite**, valable pour tous les numéros : 20 codes faux par numéro toutes les 15 minutes, puis `429` « Trop de codes incorrects pour ce numéro. Réessayez dans 15 minutes. ». Les connexions réussies ne comptent pas. Cette limite protège le code fixe du testeur contre les essais en série.

## Côté app

Rien à changer. Le parcours « Se connecter », numéro, code fonctionne tel quel.

## Compte testeur (inchangé)

- Numéro `+224600000102`, même code qu'avant.
- Pass actif jusqu'au 14/01/2027.
