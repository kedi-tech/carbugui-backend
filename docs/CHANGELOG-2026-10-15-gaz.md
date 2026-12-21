# Mise à jour API — 15/10/2026

Gaz : poids des bouteilles disponibles (6 kg, 12,5 kg, 35 kg, 50 kg…).

Le détail complet est dans [`openapi.json`](openapi.json). Toutes les routes sont préfixées par `/api/v1`.

**Aucun changement cassant** : une station qui ne déclare pas de poids fonctionne exactement comme avant.

---

## Le principe

- Pour le gaz, le gérant renseigne **les poids de bouteilles qu'il vend**. Pour chaque poids, il indique s'il est disponible et, en option, le prix de la bouteille.
- Le chauffeur voit ces poids sur chaque station, et peut chercher les stations qui ont **un poids précis** en stock.
- Dès qu'une station a déclaré au moins un poids, sa ligne `GAZ` dans `products` est **calculée automatiquement** :
  - `availability` vaut `AVAILABLE` si au moins un poids est disponible, sinon `EMPTY` ;
  - `priceGnf` est le prix de la bouteille la moins chère parmi les poids disponibles (affichage « à partir de »).

  Les écrans et filtres actuels qui lisent `products` continuent donc de marcher.

Poids proposés par défaut : **6, 12,5, 35 et 50 kg**. Le gérant peut en saisir d'autres (de 1 à 100 kg, 10 poids au maximum par station).

---

## App chauffeur

### Chaque station porte maintenant `gasSizes`

Le champ est présent dans `GET /app/stations`, `GET /app/stations/nearby` et `GET /app/stations/{id}`, trié par poids croissant :

```json
"gasSizes": [
  { "weightKg": 6,    "availability": "AVAILABLE", "priceGnf": 45000 },
  { "weightKg": 12.5, "availability": "EMPTY",     "priceGnf": 95000 },
  { "weightKg": 35,   "availability": "AVAILABLE", "priceGnf": 260000 }
]
```

- `weightKg` est un nombre : afficher `12,5 kg`.
- Liste vide : la station n'a pas détaillé ses poids. Seule la ligne `GAZ` de `products` compte alors, comme avant.
- Suggestion d'affichage sur la fiche station : « Gaz : 6 kg ✓ · 12,5 kg ✗ · 35 kg ✓ », avec le prix sous chaque poids s'il est renseigné.

### Chercher un poids précis

```http
GET /app/stations/nearby?latitude=9.51&longitude=-13.71&gasSize=12.5
```

La réponse ne contient que les stations où **12,5 kg est disponible**. `gasSize` implique `product=GAZ`. Les valeurs acceptées sont `12.5`, `12,5` ou `12.5kg`. Un poids invalide, ou `gasSize` combiné à un autre `product`, renvoie `400`.

### Poids standards : `GET /app/catalog/products` (public)

```json
{ "products": [{ "code": "GAZ", "label": "Gaz" }, …],
  "gas": { "standardSizesKg": [6, 12.5, 35, 50], "minWeightKg": 1, "maxWeightKg": 100, "maxSizesPerStation": 10 } }
```

Cet endpoint sert à afficher les puces de filtre, sans coder les poids en dur dans l'app.

---

## Tableau de bord station

Mêmes règles d'accès que les autres écritures : être membre de la station, et un compte `ACTIVE` pour modifier.

| Méthode | Route | Usage |
|---|---|---|
| GET | `/station/dashboard/{stationId}/gas-sizes` | Les poids déclarés, la ligne GAZ calculée et les poids standards |
| PUT | `/station/dashboard/{stationId}/gas-sizes` | **Écran de configuration** : la liste complète des poids vendus |
| PUT | `/station/dashboard/{stationId}/gas-sizes/{weightKg}` | **Geste du quotidien** : un poids passe en rupture ou redevient disponible, ou change de prix. Un poids inconnu est ajouté. |
| DELETE | `/station/dashboard/{stationId}/gas-sizes/{weightKg}` | Ne plus vendre ce poids |

Exemple de configuration :

```json
PUT /station/dashboard/{stationId}/gas-sizes
{ "sizes": [
  { "weightKg": 6,    "availability": "AVAILABLE", "priceGnf": 45000 },
  { "weightKg": 12.5, "availability": "AVAILABLE", "priceGnf": 95000 }
] }
```

- Un poids absent de la liste est **retiré**. Une liste vide `[]` veut dire « ne vend pas de gaz en bouteille » : la ligne GAZ disparaît.
- Pour `PUT …/gas-sizes/12.5 { "availability": "EMPTY" }`, seuls les champs envoyés changent ; le prix est conservé.
- Les 4 routes renvoient le même objet : `{ sizes, gas, standardSizesKg }`.
- Le fil d'activité affiche « **Gaz 12,5 kg** — Marqué en rupture », « Gaz 6 kg — Prix mis à jour : 45000 GNF », « Gaz 50 kg — Retiré de la liste ». L'âge « à jour » de la station est rafraîchi à chaque changement de disponibilité.

**L'ancien bouton « Gaz disponible / en rupture »** (`PUT …/products/GAZ`) continue de fonctionner :
- station **sans** poids déclarés : comportement inchangé ;
- station **avec** des poids : `availability` s'applique à **tous** les poids déclarés. Un `priceGnf` est refusé (`400`), car le prix se donne par poids.

Erreurs : `400` avec un `message` explicite (poids hors bornes ou en double, plus de 10 poids, `availability` inconnue, prix négatif) ; `404` pour un `DELETE` sur un poids non déclaré.

---

## Déploiement

Nouvelle migration : `20261015090000_station_gas_sizes`. Elle crée une table, sans toucher aux données existantes.
