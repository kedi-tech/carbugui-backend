const bcrypt = require('bcryptjs');
const prisma = require('../../../utils/prisma');
const { generateOtpCode } = require('../../../utils/functions');
const { sendOtpCode, sendPassActivationLink } = require('../../../utils/sms');
const { verifyRefreshToken, hashToken } = require('../../../utils/jwt');
const { createSession } = require('../../../utils/session');
const { sanitizeAccount } = require('../../../utils/sanitize');
const { getSubscriptionStatus } = require('../../../utils/subscriptions');
const { formatStatus } = require('../subscriptions/subscriptionController');
const { getPassPageUrl } = require('../../../utils/publicUrls');
const {
  FIXED_OTP_TTL_DAYS, getFixedOtpCode, isReviewOtpLogin, isReviewPhoneNumber,
} = require('../../../utils/testAccounts');
const { normalizeGuineaPhone } = require('../../../utils/functions');
const { claimPhoneNumber } = require('../../../utils/stationAccess');

const PHONE_REGEX = /^\+224[0-9]{8,9}$/;
const OTP_TTL_MINUTES = 10;
const OTP_PURPOSES = ['SIGN_IN', 'SIGN_UP', 'PHONE_CHANGE'];

const NO_ACCOUNT_MESSAGE = "Aucun compte n'est associé à ce numéro.";
const ALREADY_REGISTERED_MESSAGE = 'Ce numéro a déjà un compte. Connectez-vous.';

// Compte chauffeur « existant » au sens de l'app : DRIVER non supprimé.
const findDriverAccount = async (phoneNumber) => {
  const account = await prisma.account.findUnique({ where: { phoneNumber } });
  return account && account.role === 'DRIVER' && account.status !== 'DELETED' ? account : null;
};

// Tant que les versions de l'app qui créent un compte via SIGN_IN sont en
// circulation, un SIGN_IN sur un numéro inconnu reste accepté (création à la
// vérification). OTP_STRICT_SIGN_IN=true le refuse (404) une fois la version
// qui envoie SIGN_UP largement installée.
const isStrictSignIn = () => process.env.OTP_STRICT_SIGN_IN === 'true';

// POST /app/auth/phone/status { phoneNumber } — « Se connecter » ou « Créer
// un compte » ? Limité par IP et par numéro (middleware/authRateLimits.js).
exports.phoneStatus = async (req, res) => {
  const phoneNumber = normalizeGuineaPhone(req.body.phoneNumber);

  if (!phoneNumber) {
    return res.status(400).json({ success: false, message: 'Numéro invalide : 9 chiffres, débutant par 6 ou 7.' });
  }

  const account = await findDriverAccount(phoneNumber);

  // Compte App Review : toujours connecté par le code fixe, jamais par PIN
  // (voir isReviewPhoneNumber dans utils/testAccounts.js).
  const hasPin = Boolean(account?.pinHash) && !isReviewPhoneNumber(phoneNumber);

  return res.status(200).json({
    success: true,
    data: { exists: Boolean(account), hasPin },
  });
};

// POST /app/auth/otp/request
exports.requestOtp = async (req, res) => {
  const { phoneNumber, purpose = 'SIGN_IN' } = req.body;

  if (!phoneNumber || !PHONE_REGEX.test(phoneNumber)) {
    return res.status(400).json({ success: false, message: 'Numéro invalide. Format attendu : +224XXXXXXXXX.' });
  }

  if (!OTP_PURPOSES.includes(purpose)) {
    return res.status(400).json({ success: false, message: `purpose invalide. Valeurs acceptées : ${OTP_PURPOSES.join(', ')}.` });
  }

  // Vérifié AVANT l'envoi : aucun SMS n'est consommé pour rien.
  if (purpose === 'SIGN_UP' || (purpose === 'SIGN_IN' && isStrictSignIn())) {
    const holder = await prisma.account.findUnique({ where: { phoneNumber }, select: { status: true } });
    const taken = Boolean(holder && holder.status !== 'DELETED');

    if (purpose === 'SIGN_UP' && taken) {
      return res.status(409).json({ success: false, message: ALREADY_REGISTERED_MESSAGE });
    }
    if (purpose === 'SIGN_IN' && !(await findDriverAccount(phoneNumber))) {
      return res.status(404).json({ success: false, message: NO_ACCOUNT_MESSAGE });
    }
  }

  // Numéro de test (Driver_test, App Review) : code fixe, sans SMS, valable
  // longtemps — voir utils/testAccounts.js.
  const fixedCode = getFixedOtpCode(phoneNumber);
  const code = fixedCode || generateOtpCode();
  const codeHash = await bcrypt.hash(code, 10);
  const ttlMs = fixedCode ? FIXED_OTP_TTL_DAYS * 24 * 60 * 60 * 1000 : OTP_TTL_MINUTES * 60 * 1000;

  await prisma.otpChallenge.create({
    data: {
      phoneNumber,
      purpose,
      codeHash,
      expiresAt: new Date(Date.now() + ttlMs),
      ipAddress: req.ip,
    },
  });

  if (!fixedCode) {
    await sendOtpCode(phoneNumber, code, purpose);
  }

  return res.status(200).json({ success: true, message: `Code envoyé au ${phoneNumber}.` });
};

// POST /app/auth/otp/verify
exports.verifyOtp = async (req, res) => {
  const { phoneNumber, code } = req.body;

  if (!phoneNumber || !code) {
    return res.status(400).json({ success: false, message: 'phoneNumber et code sont requis.' });
  }

  // Compte App Review : REVIEW_OTP_CODE est accepté à tout moment, sans
  // demande de code préalable ni expiration (plusieurs appareils Apple
  // utilisent le même code en parallèle). Voir utils/testAccounts.js.
  const reviewLogin = isReviewOtpLogin(phoneNumber, code);
  let challengePurpose = 'SIGN_IN';

  if (!reviewLogin) {
    const challenge = await prisma.otpChallenge.findFirst({
      where: { phoneNumber, purpose: { in: ['SIGN_IN', 'SIGN_UP'] }, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (!challenge) {
      return res.status(400).json({ success: false, message: 'Aucun code en attente pour ce numéro.' });
    }

    if (challenge.expiresAt < new Date()) {
      return res.status(400).json({ success: false, message: 'Ce code a expiré.' });
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      return res.status(429).json({ success: false, message: 'Trop de tentatives. Redemandez un code.' });
    }

    const isValid = await bcrypt.compare(String(code), challenge.codeHash);

    if (!isValid) {
      await prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      return res.status(400).json({ success: false, message: 'Code incorrect.' });
    }

    await prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: { consumedAt: new Date() },
    });

    challengePurpose = challenge.purpose;
  }

  let existing = await prisma.account.findUnique({ where: { phoneNumber } });

  // Un compte DELETED (ancienne suppression logique) ne bloque plus le
  // numéro : on repart d'un compte neuf.
  if (existing && existing.status === 'DELETED') {
    await claimPhoneNumber(phoneNumber);
    existing = null;
  }

  // Inscription concurrente (le numéro a été pris entre la demande et la
  // vérification du code) : on ne connecte pas en douce à ce compte-là.
  if (existing && challengePurpose === 'SIGN_UP') {
    return res.status(409).json({ success: false, message: ALREADY_REGISTERED_MESSAGE });
  }

  if (!existing && !reviewLogin && challengePurpose === 'SIGN_IN' && isStrictSignIn()) {
    return res.status(404).json({ success: false, message: NO_ACCOUNT_MESSAGE });
  }

  const account = existing
    ? await prisma.account.update({ where: { id: existing.id }, data: { lastSeenAt: new Date() } })
    : await prisma.account.create({ data: { phoneNumber, role: 'DRIVER', fullName: req.body.fullName || null } });

  // L'app iPhone ne vend rien (règles App Store) : un compte créé depuis iOS
  // reçoit par SMS le lien de la page web où acheter son pass. Envoi en
  // arrière-plan, un échec SMS ne doit pas bloquer la connexion.
  const passUrl = getPassPageUrl();
  if (!existing && req.body.platform === 'IOS' && passUrl && !getFixedOtpCode(phoneNumber)) {
    sendPassActivationLink(phoneNumber, passUrl)
      .catch((error) => console.error('SMS lien pass iOS non envoyé:', error.message));
  }

  if (account.status !== 'ACTIVE') {
    return res.status(403).json({ success: false, message: 'Ce compte est suspendu ou supprimé.' });
  }

  const tokens = await createSession(account, req);

  return res.status(200).json({ success: true, account: sanitizeAccount(account), ...tokens });
};

// POST /app/auth/refresh
exports.refreshToken = async (req, res) => {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    return res.status(400).json({ success: false, message: 'refreshToken est requis.' });
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(refreshToken);
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Refresh token invalide ou expiré.' });
  }

  const session = await prisma.session.findUnique({ where: { refreshTokenHash: hashToken(refreshToken) } });

  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    return res.status(401).json({ success: false, message: 'Session invalide. Reconnectez-vous.' });
  }

  const account = await prisma.account.findUnique({ where: { id: decoded.accountId } });

  if (!account || account.status !== 'ACTIVE') {
    return res.status(401).json({ success: false, message: 'Compte introuvable ou suspendu.' });
  }

  await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });

  const tokens = await createSession(account, req);

  return res.status(200).json({ success: true, ...tokens });
};

// POST /app/auth/logout
exports.logout = async (req, res) => {
  const { refreshToken } = req.body;

  if (refreshToken) {
    await prisma.session.updateMany({
      where: { refreshTokenHash: hashToken(refreshToken), accountId: req.auth.accountId },
      data: { revokedAt: new Date() },
    });
  }

  return res.status(200).json({ success: true, message: 'Déconnecté avec succès.' });
};

// GET /app/auth/me
exports.getMe = async (req, res) => {
  const account = await prisma.account.findUnique({
    where: { id: req.auth.accountId },
    include: { defaultArea: true },
  });

  const subscription = formatStatus(await getSubscriptionStatus(account.id));

  return res.status(200).json({ success: true, data: { ...sanitizeAccount(account), subscription } });
};

// PUT /app/auth/me
exports.updateMe = async (req, res) => {
  const { fullName, locale, defaultAreaId } = req.body;

  const account = await prisma.account.update({
    where: { id: req.auth.accountId },
    data: {
      ...(fullName !== undefined && { fullName }),
      ...(locale !== undefined && { locale }),
      ...(defaultAreaId !== undefined && { defaultAreaId }),
    },
  });

  return res.status(200).json({ success: true, data: sanitizeAccount(account) });
};

// POST /app/auth/push-token
exports.registerPushToken = async (req, res) => {
  const { token, platform } = req.body;

  if (!token || !platform) {
    return res.status(400).json({ success: false, message: 'token et platform sont requis.' });
  }

  const pushToken = await prisma.pushToken.upsert({
    where: { token },
    update: { accountId: req.auth.accountId, platform, lastSeenAt: new Date() },
    create: { accountId: req.auth.accountId, token, platform },
  });

  return res.status(200).json({ success: true, data: pushToken });
};

// DELETE /app/auth/me — suppression du compte chauffeur depuis l'app
// (exigence Apple 5.1.1(v)). Conforme à la page « Supprimer mon compte » :
//   supprimés : compte, numéro, nom, sessions, code PIN, jetons push,
//               historique de recherches, messages au support ;
//   conservés : traces de paiement (montant, date, référence), détachées
//               du compte, et signalements, sans lien avec la personne.
// Un pass encore actif est perdu. Tous les tokens deviennent invalides
// immédiatement (le compte n'existe plus → 401).
exports.deleteMe = async (req, res) => {
  const account = req.account;

  if (account.role !== 'DRIVER') {
    return res.status(403).json({
      success: false,
      message: 'Seul un compte chauffeur peut être supprimé depuis l\'application.',
    });
  }

  await prisma.$transaction(async (tx) => {
    // Paiements : détachés et sans le numéro du payeur ; montant, date et
    // références (merchantReference, transactionId…) restent.
    await tx.payment.updateMany({
      where: { accountId: account.id },
      data: { accountId: null, payerIdentifier: null, paymentUrl: null },
    });
    // L'historique de recherches serait sinon gardé anonymisé (SET NULL).
    await tx.searchEvent.deleteMany({ where: { accountId: account.id } });
    if (account.phoneNumber) {
      await tx.otpChallenge.deleteMany({ where: { phoneNumber: account.phoneNumber } });
    }
    // Cascade : sessions, jetons push, conversations et messages de support,
    // périodes de pass, demandes de lien SMS, SMS admin reçus. SET NULL :
    // signalements et activités.
    await tx.account.delete({ where: { id: account.id } });
  });

  return res.status(200).json({ success: true, message: 'Compte supprimé.' });
};
