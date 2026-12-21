const createAsyncRouter = require('../../../utils/asyncRouter');
const dashboardController = require('../../../controllers/station/dashboard/dashboardController');
const { auth, requireRole } = require('../../../middleware/auth');
const { requireStationAccess } = require('../../../middleware/requireStationAccess');
const { requireApprovedAccount } = require('../../../middleware/requireApprovedAccount');

const router = createAsyncRouter();

router.use(auth, requireRole('STATION'));

router.get('/stations', dashboardController.getMyStations);
router.get('/:stationId', requireStationAccess, dashboardController.getDashboard);
router.put('/:stationId/open', requireStationAccess, requireApprovedAccount, dashboardController.toggleOpen);
router.put('/:stationId/products/:product', requireStationAccess, requireApprovedAccount, dashboardController.updateProduct);
// Gaz : poids de bouteilles vendus (6 kg, 12,5 kg…) et leur disponibilité.
router.get('/:stationId/gas-sizes', requireStationAccess, dashboardController.getGasSizes);
router.put('/:stationId/gas-sizes', requireStationAccess, requireApprovedAccount, dashboardController.replaceGasSizes);
router.put('/:stationId/gas-sizes/:weightKg', requireStationAccess, requireApprovedAccount, dashboardController.upsertGasSize);
router.delete('/:stationId/gas-sizes/:weightKg', requireStationAccess, requireApprovedAccount, dashboardController.deleteGasSize);
router.get('/:stationId/activities', requireStationAccess, dashboardController.getActivities);
router.get('/:stationId/reports', requireStationAccess, dashboardController.getReports);

module.exports = router;
