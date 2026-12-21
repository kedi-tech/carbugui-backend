const createAsyncRouter = require('../../../utils/asyncRouter');
const authController = require('../../../controllers/app/auth/authController');
const pinController = require('../../../controllers/app/auth/pinController');
const { auth } = require('../../../middleware/auth');
const { otpVerifyPerNumber, phoneStatusPerIp, phoneStatusPerNumber, pinLoginPerIp } = require('../../../middleware/authRateLimits');

const router = createAsyncRouter();

router.post('/phone/status', phoneStatusPerIp, phoneStatusPerNumber, authController.phoneStatus);
router.post('/otp/request', authController.requestOtp);
router.post('/otp/verify', otpVerifyPerNumber, authController.verifyOtp);
router.post('/refresh', authController.refreshToken);
router.post('/logout', auth, authController.logout);

router.get('/me', auth, authController.getMe);
router.put('/me', auth, authController.updateMe);
router.delete('/me', auth, authController.deleteMe);
router.post('/push-token', auth, authController.registerPushToken);

// Code PIN — évite de reconsommer un SMS tant que la session est valide.
router.post('/pin/set', auth, pinController.setPin);
router.post('/pin/login', pinLoginPerIp, pinController.pinLogin);
router.post('/pin/forgot', pinController.forgotPin);
router.post('/pin/reset', pinController.resetPin);

module.exports = router;
