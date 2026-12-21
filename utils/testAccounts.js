/**
 * Numéros de test à code OTP fixe, configurés dans l'environnement :
 *   - DRIVER_TEST_PHONE / DRIVER_TEST_OTP_CODE : compte de test Driver_test ;
 *   - REVIEW_PHONE_NUMBER / REVIEW_OTP_CODE    : compte de test App Review.
 *
 * Pour ces numéros, le code est toujours le même, aucun SMS n'est envoyé
 * (ni OTP, ni confirmation de paiement, ni expiration) et le code en attente
 * reste valable longtemps (FIXED_OTP_TTL_DAYS) : il « n'expire pas » pour le
 * testeur. La limite de 3 essais par code reste active contre la force brute.
 */
const crypto = require('crypto');

const FIXED_OTP_TTL_DAYS = 365;

const fixedOtpPairs = () => [
  [process.env.DRIVER_TEST_PHONE, process.env.DRIVER_TEST_OTP_CODE],
  [process.env.REVIEW_PHONE_NUMBER, process.env.REVIEW_OTP_CODE],
].filter(([phone, code]) => phone && /^\d{6}$/.test(code || ''));

// Code fixe du numéro, ou null si ce n'est pas un numéro de test configuré.
const getFixedOtpCode = (phoneNumber) => {
  const pair = fixedOtpPairs().find(([phone]) => phone === phoneNumber);
  return pair ? pair[1] : null;
};

const isTestPhoneNumber = (phoneNumber) => getFixedOtpCode(phoneNumber) !== null;

/**
 * Compte App Review uniquement : REVIEW_OTP_CODE est accepté par
 * /app/auth/otp/verify à tout moment, sans demande de code préalable et sans
 * expiration. Les testeurs d'Apple se connectent depuis plusieurs appareils
 * avec le même code : un code « à usage unique » faisait échouer tous les
 * appareils sauf le premier (« Ce code a expiré »). La force brute est freinée
 * par la limite par numéro de la route (middleware/authRateLimits.js).
 */
const isReviewOtpLogin = (phoneNumber, code) => {
  const reviewPhone = process.env.REVIEW_PHONE_NUMBER;
  const reviewCode = process.env.REVIEW_OTP_CODE;

  if (!reviewPhone || !/^\d{6}$/.test(reviewCode || '') || phoneNumber !== reviewPhone) {
    return false;
  }

  const given = Buffer.from(String(code ?? ''));
  const expected = Buffer.from(reviewCode);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

/**
 * Compte App Review : jamais de code PIN.
 *
 * Les testeurs d'Apple partagent ce compte. Si l'un d'eux pose un PIN, l'app
 * voit `hasPin: true` (phone/status) et demande ce PIN au testeur suivant au
 * lieu du code SMS fixe : il ne peut plus se connecter. Donc, pour ce seul
 * numéro :
 *   - phone/status répond toujours `hasPin: false` ;
 *   - pin/set et pin/reset répondent « succès » sans rien enregistrer ;
 *   - un PIN déjà en base est effacé (au démarrage du serveur, par
 *     `npm run test-accounts`, et à chaque pin/set ou pin/reset).
 * La connexion se fait uniquement avec REVIEW_OTP_CODE (isReviewOtpLogin).
 */
const isReviewPhoneNumber = (phoneNumber) => {
  const reviewPhone = process.env.REVIEW_PHONE_NUMBER;
  return Boolean(reviewPhone && phoneNumber && phoneNumber === reviewPhone);
};

// Efface le PIN du compte App Review (et son verrouillage). Idempotent :
// ne touche rien si le compte n'a déjà ni PIN ni compteur. Renvoie le nombre
// de comptes modifiés (0 ou 1).
const clearReviewPin = async (prisma) => {
  const phoneNumber = process.env.REVIEW_PHONE_NUMBER;
  if (!phoneNumber) return 0;

  const { count } = await prisma.account.updateMany({
    where: {
      phoneNumber,
      OR: [{ pinHash: { not: null } }, { pinAttempts: { not: 0 } }, { pinLockedUntil: { not: null } }],
    },
    data: { pinHash: null, pinAttempts: 0, pinLockedUntil: null },
  });

  return count;
};

module.exports = {
  FIXED_OTP_TTL_DAYS,
  getFixedOtpCode,
  isTestPhoneNumber,
  isReviewOtpLogin,
  isReviewPhoneNumber,
  clearReviewPin,
};
