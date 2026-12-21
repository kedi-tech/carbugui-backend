const createAsyncRouter = require('../../../utils/asyncRouter');
const { PRODUCTS, PRODUCT_LABELS } = require('../../../utils/products');
const {
  MAX_SIZES_PER_STATION,
  MAX_WEIGHT_KG,
  MIN_WEIGHT_KG,
  STANDARD_GAS_SIZES_KG,
} = require('../../../utils/gasSizes');

const router = createAsyncRouter();

// GET /app/catalog/products — public. Produits suivis et poids de bouteilles
// de gaz proposés par défaut, pour que l'app chauffeur et le tableau de bord
// station n'aient pas à les coder en dur.
router.get('/products', (req, res) => res.status(200).json({
  success: true,
  data: {
    products: PRODUCTS.map((code) => ({ code, label: PRODUCT_LABELS[code] })),
    gas: {
      standardSizesKg: STANDARD_GAS_SIZES_KG,
      minWeightKg: MIN_WEIGHT_KG,
      maxWeightKg: MAX_WEIGHT_KG,
      maxSizesPerStation: MAX_SIZES_PER_STATION,
    },
  },
}));

module.exports = router;
