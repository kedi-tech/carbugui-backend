const { PRODUCT_LABELS } = require('./products');

/**
 * Poids de bouteilles de gaz par station (table station_gas_sizes).
 *
 * Règle métier : dès qu'une station a déclaré au moins un poids, sa ligne
 * GAZ de station_products n'est plus saisie à la main mais CALCULÉE :
 *   - availability = AVAILABLE si au moins un poids est disponible ;
 *   - priceGnf     = prix de la bouteille la moins chère parmi les poids
 *                    disponibles (« à partir de »), sinon parmi tous.
 * La recherche par produit (`product=GAZ`) et les anciennes versions de
 * l'app continuent donc de fonctionner sans rien changer.
 */

// Poids proposés par défaut à l'écran (le gérant peut en saisir d'autres).
const STANDARD_GAS_SIZES_KG = [6, 12.5, 35, 50];

const MIN_WEIGHT_KG = 1;
const MAX_WEIGHT_KG = 100;
const MAX_SIZES_PER_STATION = 10;
const AVAILABILITIES = ['AVAILABLE', 'EMPTY'];

/**
 * Accepte 12.5, "12.5", "12,5", "12,5 kg" ; arrondi au centième.
 * Retourne null si ce n'est pas un poids plausible.
 */
const parseWeightKg = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const raw = typeof value === 'number' ? value : Number(String(value).trim().toLowerCase().replace(/\s*kg$/, '').replace(',', '.'));
  if (!Number.isFinite(raw)) return null;
  const weight = Math.round(raw * 100) / 100;
  return weight >= MIN_WEIGHT_KG && weight <= MAX_WEIGHT_KG ? weight : null;
};

// 12.5 → "12,5 kg" (format français affiché dans le fil d'activité).
const formatWeightKg = (weightKg) => `${String(weightKg).replace('.', ',')} kg`;

const gasLabel = (weightKg) => `${PRODUCT_LABELS.GAZ} ${formatWeightKg(weightKg)}`;

const isValidPrice = (price) => price === null || (Number.isInteger(price) && price > 0);

/**
 * Valide une entrée { weightKg, availability?, priceGnf? }.
 * `partial` : pour une mise à jour, availability/priceGnf absents = inchangés.
 */
const validateSizeInput = (input, { partial = false } = {}) => {
  const { availability, priceGnf } = input || {};

  if (availability !== undefined && !AVAILABILITIES.includes(availability)) {
    return { error: 'availability doit valoir AVAILABLE ou EMPTY.' };
  }
  if (priceGnf !== undefined && !isValidPrice(priceGnf)) {
    return { error: 'priceGnf doit être un entier positif (prix de la bouteille) ou null.' };
  }

  return {
    value: {
      ...(availability !== undefined ? { availability } : !partial && { availability: 'AVAILABLE' }),
      ...(priceGnf !== undefined ? { priceGnf } : !partial && { priceGnf: null }),
    },
  };
};

/** Valide la liste complète envoyée par PUT …/gas-sizes. */
const validateSizesList = (sizes) => {
  if (!Array.isArray(sizes)) {
    return { error: 'sizes doit être une liste, ex. [{ "weightKg": 12.5, "availability": "AVAILABLE", "priceGnf": 95000 }].' };
  }
  if (sizes.length > MAX_SIZES_PER_STATION) {
    return { error: `${MAX_SIZES_PER_STATION} poids au maximum par station.` };
  }

  const seen = new Set();
  const normalized = [];

  for (const item of sizes) {
    const weightKg = parseWeightKg(item?.weightKg);
    if (weightKg === null) {
      return { error: `Poids invalide (${JSON.stringify(item?.weightKg)}) : entre ${MIN_WEIGHT_KG} et ${MAX_WEIGHT_KG} kg.` };
    }
    if (seen.has(weightKg)) {
      return { error: `Le poids ${formatWeightKg(weightKg)} apparaît deux fois.` };
    }
    seen.add(weightKg);

    const { error, value } = validateSizeInput(item);
    if (error) return { error: `${formatWeightKg(weightKg)} : ${error}` };
    normalized.push({ weightKg, ...value });
  }

  return { value: normalized.sort((a, b) => a.weightKg - b.weightKg) };
};

/**
 * Recalcule la ligne GAZ de station_products à partir des poids déclarés.
 * Sans aucun poids, la station ne vend plus de gaz en bouteille : la ligne
 * GAZ est supprimée (son existence signifie « vend ce produit »).
 * Retourne { before, after } : les disponibilités GAZ avant / après.
 */
const syncGasProduct = async (db, stationId, accountId) => {
  const where = { stationId_product: { stationId, product: 'GAZ' } };
  const [sizes, current] = await Promise.all([
    db.stationGasSize.findMany({ where: { stationId } }),
    db.stationProduct.findUnique({ where }),
  ]);
  const before = current ? current.availability : null;

  if (sizes.length === 0) {
    if (current) await db.stationProduct.delete({ where });
    return { before, after: null };
  }

  const available = sizes.filter((s) => s.availability === 'AVAILABLE');
  const pricePool = (available.length ? available : sizes).map((s) => s.priceGnf).filter((p) => p !== null);
  const data = {
    availability: available.length ? 'AVAILABLE' : 'EMPTY',
    priceGnf: pricePool.length ? Math.min(...pricePool) : null,
    updatedById: accountId,
  };

  await db.stationProduct.upsert({ where, update: data, create: { stationId, product: 'GAZ', ...data } });
  return { before, after: data.availability };
};

/**
 * Entrées du fil d'activité pour un passage de `previous` à `next` (listes
 * de poids). Une ligne par poids ajouté, retiré, ou dont la disponibilité ou
 * le prix a changé — libellé « Gaz 12,5 kg ».
 */
const diffActivities = (previous, next, { stationId, accountId }) => {
  const prevByWeight = new Map(previous.map((s) => [s.weightKg, s]));
  const nextByWeight = new Map(next.map((s) => [s.weightKg, s]));
  const base = { stationId, accountId, product: 'GAZ' };
  const activities = [];

  for (const size of next) {
    const old = prevByWeight.get(size.weightKg);
    if (!old || old.availability !== size.availability) {
      activities.push({
        ...base,
        kind: 'AVAILABILITY',
        tone: size.availability,
        label: gasLabel(size.weightKg),
        detail: size.availability === 'AVAILABLE' ? 'Marqué disponible' : 'Marqué en rupture',
        availability: size.availability,
      });
    }
    if (size.priceGnf !== null && (!old || old.priceGnf !== size.priceGnf)) {
      activities.push({
        ...base,
        kind: 'PRICE',
        tone: size.availability,
        label: gasLabel(size.weightKg),
        detail: `Prix mis à jour : ${size.priceGnf} GNF`,
      });
    }
  }

  for (const old of previous) {
    if (!nextByWeight.has(old.weightKg)) {
      activities.push({
        ...base,
        kind: 'AVAILABILITY',
        tone: 'EMPTY',
        label: gasLabel(old.weightKg),
        detail: 'Retiré de la liste',
        availability: 'EMPTY',
      });
    }
  }

  return activities;
};

// Tri par poids croissant, à utiliser dans les `include` Prisma.
const GAS_SIZES_INCLUDE = { gasSizes: { orderBy: { weightKg: 'asc' } } };

module.exports = {
  STANDARD_GAS_SIZES_KG,
  MIN_WEIGHT_KG,
  MAX_WEIGHT_KG,
  MAX_SIZES_PER_STATION,
  GAS_SIZES_INCLUDE,
  parseWeightKg,
  formatWeightKg,
  validateSizeInput,
  validateSizesList,
  syncGasProduct,
  diffActivities,
};
