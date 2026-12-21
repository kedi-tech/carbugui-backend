/**
 * Crée (ou remet d'aplomb) les comptes de test, à partir de .env :
 *
 *   Driver_test  — chauffeur : DRIVER_TEST_PHONE + DRIVER_TEST_OTP_CODE.
 *                  Code OTP fixe, sans SMS (utils/testAccounts.js), et un
 *                  pass actif offert pour pouvoir consulter les stations.
 *   App_Review   — chauffeur des testeurs Apple / Google : REVIEW_PHONE_NUMBER
 *                  + REVIEW_OTP_CODE (facultatif : ignoré si non configuré).
 *                  Même mécanisme, pass de 90 jours.
 *   Station_test — agent station : STATION_TEST_LOGIN_CODE + STATION_TEST_PASSWORD,
 *                  rattaché (OWNER) à une station « Station_test » non publiée,
 *                  donc invisible des vrais chauffeurs.
 *
 *   npm run test-accounts
 *
 * Rejouable : rien n'est dupliqué. Le mot de passe de Station_test est
 * réaligné sur .env et le pass de Driver_test renouvelé s'il a expiré.
 */
require('dotenv').config();

const bcrypt = require('bcryptjs');
const prisma = require('../utils/prisma');
const { grantFreePass, getSubscriptionStatus } = require('../utils/subscriptions');
const { clearReviewPin } = require('../utils/testAccounts');

const STATION_NAME = 'Station_test';
const STATION_SLUG = 'station-test';

const DRIVERS = [
  { name: 'Driver_test', phoneVar: 'DRIVER_TEST_PHONE', codeVar: 'DRIVER_TEST_OTP_CODE', passDays: 365, optional: false },
  { name: 'App_Review', phoneVar: 'REVIEW_PHONE_NUMBER', codeVar: 'REVIEW_OTP_CODE', passDays: 90, optional: true },
];

const required = (name, check, hint) => {
  const value = (process.env[name] || '').trim();
  if (!value || (check && !check(value))) {
    throw new Error(`${name} manquant ou invalide dans .env (${hint}).`);
  }
  return value;
};

const ensureDriver = async ({ name, phoneVar, codeVar, passDays, optional }) => {
  if (optional && !process.env[phoneVar]) {
    console.log(`ℹ️  ${name} : ${phoneVar} non configuré, ignoré.`);
    return;
  }

  const phoneNumber = required(phoneVar, (v) => /^\+224[67]\d{8}$/.test(v), 'format +224XXXXXXXXX');
  required(codeVar, (v) => /^\d{6}$/.test(v), '6 chiffres');

  let account = await prisma.account.findUnique({ where: { phoneNumber } });
  if (account && account.role !== 'DRIVER') {
    throw new Error(`${phoneNumber} est déjà utilisé par un compte ${account.role}.`);
  }

  account = account
    ? await prisma.account.update({ where: { id: account.id }, data: { fullName: name, status: 'ACTIVE' } })
    : await prisma.account.create({ data: { role: 'DRIVER', status: 'ACTIVE', phoneNumber, fullName: name } });

  // App Review : jamais de PIN (utils/testAccounts.js), on efface tout reste.
  if (phoneVar === 'REVIEW_PHONE_NUMBER' && await clearReviewPin(prisma)) {
    console.log(`🧹 ${name} : code PIN effacé (pinAttempts et pinLockedUntil remis à zéro).`);
  }

  let status = await getSubscriptionStatus(account.id);
  if (!status.active) {
    const plan = await prisma.plan.findUnique({ where: { code: 'MONTH' } });
    if (!plan) throw new Error('Formule MONTH introuvable : lancer les migrations / le seed.');
    await grantFreePass({
      accountId: account.id,
      plan,
      durationHours: passDays * 24,
      grantedById: null,
      note: `Pass du compte de test ${name}`,
    });
    status = await getSubscriptionStatus(account.id);
  }

  console.log(`✅ ${name} : ${phoneNumber} (compte ${account.id}), pass actif jusqu'au ${status.accessUntil.toISOString()}`);
};

const ensureStation = async () => {
  const loginCode = required('STATION_TEST_LOGIN_CODE', (v) => /^[a-z0-9-]{3,}$/.test(v), 'minuscules, chiffres, tirets');
  const password = required('STATION_TEST_PASSWORD', (v) => v.length >= 8, '8 caractères minimum');

  const station = await prisma.station.findUnique({ where: { slug: STATION_SLUG } })
    || await prisma.station.create({
      data: {
        slug: STATION_SLUG,
        name: STATION_NAME,
        city: 'Conakry',
        neighborhood: 'Test',
        latitude: 9.5092,
        longitude: -13.7122,
        isPublished: false,
      },
    });

  const passwordHash = await bcrypt.hash(password, 12);
  let account = await prisma.account.findUnique({ where: { loginCode } });
  if (account && account.role !== 'STATION') {
    throw new Error(`Le code ${loginCode} est déjà utilisé par un compte ${account.role}.`);
  }

  account = account
    ? await prisma.account.update({
      where: { id: account.id },
      data: { fullName: STATION_NAME, status: 'ACTIVE', passwordHash, sessionsRevokedAt: null },
    })
    : await prisma.account.create({
      data: { role: 'STATION', status: 'ACTIVE', loginCode, fullName: STATION_NAME, passwordHash },
    });

  await prisma.stationMembership.upsert({
    where: { accountId_stationId: { accountId: account.id, stationId: station.id } },
    update: { role: 'OWNER' },
    create: { accountId: account.id, stationId: station.id, role: 'OWNER' },
  });

  console.log(`✅ ${STATION_NAME} : code ${loginCode} (compte ${account.id}), OWNER de la station « ${station.name} » (${station.id}, non publiée)`);
};

const main = async () => {
  for (const driver of DRIVERS) {
    // eslint-disable-next-line no-await-in-loop
    await ensureDriver(driver);
  }
  await ensureStation();
};

main()
  .catch((error) => {
    console.error('❌ Comptes de test :', error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
