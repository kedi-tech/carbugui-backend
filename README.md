# CARBUGUI API

Backend Node.js / Express / Prisma (MySQL) pour Carbugui — l'application qui
localise en temps réel les stations-service de Guinée ayant de l'essence, du
gasoil, du gaz ou des lubrifiants, avec un tableau de bord pour les stations
et un back-office admin.

## ⛽ Fonctionnalités

- **Chauffeurs** : connexion par code SMS (OTP) puis code PIN pour les
  ouvertures suivantes (évite de reconsommer un SMS tant que la session est
  valide), abonnement payant (24 heures ou 1 mois, paiement Djomy),
  recherche des stations à proximité, détail d'une station, signalement
  d'une info erronée, chat d'assistance (bot + escalade vers un agent).
- **Stations** : auto-inscription (compte en attente de validation) ou
  connexion par code + mot de passe, mise à jour de la disponibilité/prix
  par produit (ESSENCE, GASOIL, GAZ, LUBRIFIANT) et, pour le gaz, par poids
  de bouteille (6 kg, 12,5 kg… — table `station_gas_sizes`, la ligne GAZ
  étant alors calculée, cf. `utils/gasSizes.js`), ouverture/fermeture,
  historique d'activité.
- **Admin** : gestion des comptes (validation des inscriptions station,
  création d'administrateurs), des accès station (plusieurs agents nommés
  par station, suppression, réinitialisation du mot de passe avec
  déconnexion immédiate), des stations (CRUD + import OpenStreetMap), des
  marques/zones, supervision des
  signalements et des conversations, envoi (immédiat ou programmé) de SMS
  personnalisés à une liste de comptes, suivi des abonnements et paiements,
  prix des formules.

## 🗂 Structure du projet

```
controllers/
  app/        Contrôleurs consommés par l'app chauffeur
  station/    Contrôleurs du tableau de bord station
  admin/      Contrôleurs du back-office
  webhooks/   Callbacks des prestataires (Djomy)
routes/       Mêmes sous-dossiers, un fichier de routes par domaine
middleware/   auth (JWT), requireStationAccess, requireSubscription,
              errorHandler
utils/        prisma (client partagé), jwt, sms (NimbaSMS), email, geo,
              chatBot, stationImportService (OSM), products, djomy
              (client API paiement), subscriptions (abonnements)
prisma/       schema.prisma, migrations, seed.js, data/ (imports figés)
scripts/      export-openapi, import-book1-sites
docs/         openapi.js / openapi.json, notes de version
```

## 🚀 Démarrage

```bash
npm install
cp .env.example .env   # puis renseigner les vraies valeurs
npx prisma migrate deploy
npm run seed            # crée les zones, les formules d'abonnement et un compte admin
npm run dev
```

Le compte admin de démarrage est affiché dans la console par `npm run seed`
(`SEED_ADMIN_PHONE` / `SEED_ADMIN_PASSWORD` dans `.env` pour le personnaliser).
Changez son mot de passe après la première connexion.

Toutes les données sensibles (base, JWT, SMS, Djomy…) sont lues depuis
`.env`, qui n'est jamais commité : voir `.env.example` pour la liste.

## 💳 Abonnements & paiement (Djomy)

Un chauffeur doit avoir un abonnement en cours pour consulter les stations
(`402 SUBSCRIPTION_REQUIRED` sinon) :

| Formule | Code | Prix par défaut | Durée |
|---|---|---|---|
| 24 heures | `DAY` | 2 000 GNF | 24 h |
| 1 mois | `MONTH` | 10 000 GNF | 30 jours |

1. `POST /app/subscriptions/checkout` crée un `Payment` PENDING et un lien
   de paiement Djomy à usage unique (15 min).
2. Djomy appelle `POST /api/v1/webhooks/djomy`. La signature
   `X-Webhook-Signature` est vérifiée et **le statut est toujours relu via
   l'API Djomy** avant d'activer quoi que ce soit (montant, devise et
   référence contrôlés). Le chauffeur reçoit alors un SMS de confirmation
   (montant, formule, date de fin, référence), envoyé une seule fois par
   paiement.
3. Filet de sécurité : toutes les minutes, `reconcilePendingPayments`
   revérifie les paiements restés PENDING (webhook perdu) et expire les
   liens jamais payés.

Configuration (`.env`) : `DJOMY_BASE_URL`, `DJOMY_CLIENT_ID`,
`DJOMY_CLIENT_SECRET`, plus les options décrites dans `.env.example`.
L'URL du webhook `https://<domaine>/api/v1/webhooks/djomy` doit être
déclarée dans l'espace développeur Djomy. `SUBSCRIPTION_REQUIRED=false`
désactive l'obligation d'abonnement (utile pendant une transition).

### iPhone : page web `/pass`

Les règles de l'App Store interdisent de vendre le pass dans l'app iOS : le
chauffeur l'achète sur `https://<PUBLIC_BASE_URL>/pass` (fichier
`public/pass/index.html`, servi par `server.js`). La page enchaîne la
connexion par SMS, le choix de la formule et le checkout Djomy, avec les
endpoints existants. `/pass/merci` est la page de retour après paiement,
pour le web comme pour Android.

- À la création d'un compte avec `platform: "IOS"`, le chauffeur reçoit le
  lien `/pass` par SMS.
- Le bouton « Recevoir mes informations par SMS » de l'app iPhone appelle
  `POST /app/subscriptions/pass-link`, qui renvoie ce lien au numéro du
  compte (1 SMS / 2 min et 5 / 24 h par compte, table `pass_link_sms`).
- Quand la dernière période d'un chauffeur se termine, il reçoit un SMS
  « pass expiré » (`SUBSCRIPTION_EXPIRY_SMS=false` pour couper).
- App Review : `REVIEW_PHONE_NUMBER` / `REVIEW_OTP_CODE` (code fixe sans SMS
  pour ce seul numéro), puis `POST /admin/subscriptions/grant` pour lui
  offrir un pass actif.

Détails : `docs/CHANGELOG-2026-10-14.md`.

## 🧪 Comptes de test

| Compte | Connexion | Variables `.env` |
|---|---|---|
| **Driver_test** (chauffeur) | numéro + code OTP **fixe**, sans SMS | `DRIVER_TEST_PHONE`, `DRIVER_TEST_OTP_CODE` |
| **Station_test** (agent station) | code de connexion + mot de passe | `STATION_TEST_LOGIN_CODE`, `STATION_TEST_PASSWORD` |

```bash
npm run test-accounts   # crée ou remet d'aplomb les deux comptes (rejouable)
```

- Driver_test reçoit un pass offert d'un an (renouvelé par le script s'il a
  expiré). Le serveur ne lui envoie **aucun SMS** : ni OTP, ni paiement, ni
  expiration (`utils/testAccounts.js`, même mécanisme que le compte App
  Review).
- Station_test est OWNER d'une station « Station_test » **non publiée**,
  invisible des vrais chauffeurs.
- Le compte App Review (`REVIEW_PHONE_NUMBER`) n'a jamais de code PIN :
  `phone/status` répond `hasPin: false`, `pin/set` et `pin/reset` ne
  l'enregistrent pas, et un PIN resté en base est effacé au démarrage. Les
  testeurs se succèdent sur ce compte : un PIN posé par l'un bloquerait le
  suivant.
- Le code OTP fixe ne fonctionne que si `DRIVER_TEST_PHONE` et
  `DRIVER_TEST_OTP_CODE` sont aussi définis dans le `.env` **du serveur qui
  répond** (production comprise).

## 📥 Import des sites Total (Book1.xlsx)

Les 16 sites du fichier `contexts/Book1.xlsx` sont figés dans
`prisma/data/book1-sites.json` et rattachés à la marque **TOTAL**.

```bash
npm run import:book1             # simulation, n'écrit rien
npm run import:book1 -- --apply  # écrit en base
```

L'import peut être rejoué sans créer de doublon : un site à moins de 100 m
d'une station existante est rattaché à celle-ci au lieu d'être recréé.

## 🔌 API

Toutes les routes sont préfixées par `/api/{API_VERSION}` (`v1` par défaut).

| Domaine | Préfixe | Auth |
|---|---|---|
| Auth chauffeur (OTP) | `/app/auth` | public / Bearer |
| Stations (recherche) | `/app/stations` | Bearer + abonnement actif |
| Abonnements | `/app/subscriptions` | public (formules) / Bearer (DRIVER) |
| Chat | `/app/chat` | Bearer (DRIVER) |
| Auth station | `/station/auth` | public / Bearer |
| Tableau de bord station | `/station/dashboard` | Bearer (STATION) |
| Auth admin | `/admin/auth` | public / Bearer |
| Comptes | `/admin/accounts` | Bearer (ADMIN) |
| Stations | `/admin/stations` | Bearer (ADMIN) |
| Catalogue (marques/zones) | `/admin/catalog` | Bearer (ADMIN) |
| Signalements | `/admin/reports` | Bearer (ADMIN) |
| Chat (supervision) | `/admin/chat` | Bearer (ADMIN) |
| Messagerie (SMS personnalisés) | `/admin/messages` | Bearer (ADMIN) |
| Abonnements & paiements | `/admin/subscriptions` | Bearer (ADMIN) |
| Webhook Djomy | `/webhooks/djomy` | signature HMAC (appelé par Djomy) |

La documentation interactive de l'API est servie sur `/api-docs` (Swagger UI).
`npm run docs:export` régénère `docs/openapi.json` à transmettre au frontend.
Les notes de version sont dans `docs/CHANGELOG-*.md`.

Un canal WebSocket (même port que le serveur HTTP) diffuse les messages de
chat en temps réel : le client envoie `{ threadId, accountId }` pour
s'initialiser, puis `{ text }` pour envoyer un message.
