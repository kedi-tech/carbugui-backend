const prisma = require('../../../utils/prisma');
const { PRODUCTS, PRODUCT_LABELS, isValidProduct } = require('../../../utils/products');
const {
  GAS_SIZES_INCLUDE,
  MAX_SIZES_PER_STATION,
  STANDARD_GAS_SIZES_KG,
  diffActivities,
  parseWeightKg,
  syncGasProduct,
  validateSizeInput,
  validateSizesList,
} = require('../../../utils/gasSizes');

// GET /station/dashboard/stations — stations gérées par le compte connecté
exports.getMyStations = async (req, res) => {
  const memberships = await prisma.stationMembership.findMany({
    where: { accountId: req.auth.accountId },
    include: { station: { include: { brand: true, area: true, products: true, ...GAS_SIZES_INCLUDE } } },
  });

  return res.status(200).json({ success: true, data: memberships.map((m) => ({ role: m.role, station: m.station })) });
};

// GET /station/dashboard/:stationId
exports.getDashboard = async (req, res) => {
  const station = await prisma.station.findUnique({
    where: { id: req.station.id },
    include: {
      brand: true,
      area: true,
      products: true,
      ...GAS_SIZES_INCLUDE,
      activities: { orderBy: { createdAt: 'desc' }, take: 20 },
      reports: { orderBy: { createdAt: 'desc' }, take: 20, where: { status: 'PENDING' } },
    },
  });

  return res.status(200).json({ success: true, data: station });
};

// PUT /station/dashboard/:stationId/products/:product
exports.updateProduct = async (req, res) => {
  const { product } = req.params;
  const { availability, priceGnf } = req.body;

  if (!isValidProduct(product)) {
    return res.status(400).json({ success: false, message: `Produit invalide. Valeurs acceptées : ${PRODUCTS.join(', ')}.` });
  }

  if (availability !== undefined && !['AVAILABLE', 'EMPTY'].includes(availability)) {
    return res.status(400).json({ success: false, message: 'availability doit valoir AVAILABLE ou EMPTY.' });
  }

  if (priceGnf !== undefined && priceGnf !== null && (!Number.isInteger(priceGnf) || priceGnf <= 0)) {
    return res.status(400).json({ success: false, message: 'priceGnf doit être un entier positif ou null.' });
  }

  // Gaz avec poids déclarés : la ligne GAZ est calculée à partir des poids.
  if (product === 'GAZ' && (await prisma.stationGasSize.count({ where: { stationId: req.station.id } })) > 0) {
    return updateGasFromProductLevel(req, res, { availability, priceGnf });
  }

  const stationProduct = await prisma.stationProduct.upsert({
    where: { stationId_product: { stationId: req.station.id, product } },
    update: {
      ...(availability !== undefined && { availability }),
      ...(priceGnf !== undefined && { priceGnf }),
      updatedById: req.auth.accountId,
    },
    create: {
      stationId: req.station.id,
      product,
      availability: availability || 'EMPTY',
      priceGnf: priceGnf ?? null,
      updatedById: req.auth.accountId,
    },
  });

  const activities = [];

  if (availability !== undefined) {
    activities.push({
      stationId: req.station.id,
      accountId: req.auth.accountId,
      kind: 'AVAILABILITY',
      tone: availability,
      label: PRODUCT_LABELS[product],
      detail: availability === 'AVAILABLE' ? 'Marqué disponible' : 'Marqué en rupture',
      product,
      availability,
    });
  }

  if (priceGnf !== undefined) {
    activities.push({
      stationId: req.station.id,
      accountId: req.auth.accountId,
      kind: 'PRICE',
      tone: stationProduct.availability,
      label: PRODUCT_LABELS[product],
      detail: `Prix mis à jour : ${priceGnf} GNF`,
      product,
    });
  }

  if (activities.length > 0) {
    await prisma.stationActivity.createMany({ data: activities });
  }

  await prisma.station.update({ where: { id: req.station.id }, data: { statusUpdatedAt: new Date() } });

  return res.status(200).json({ success: true, data: stationProduct });
};

// PUT /station/dashboard/:stationId/open
exports.toggleOpen = async (req, res) => {
  const { isOpen } = req.body;

  if (typeof isOpen !== 'boolean') {
    return res.status(400).json({ success: false, message: 'isOpen (boolean) est requis.' });
  }

  const station = await prisma.station.update({
    where: { id: req.station.id },
    data: { isOpen, statusUpdatedAt: new Date() },
  });

  await prisma.stationActivity.create({
    data: {
      stationId: station.id,
      accountId: req.auth.accountId,
      kind: 'OPEN_STATE',
      tone: isOpen ? 'OPEN' : 'CLOSED',
      label: 'Ouverture',
      detail: isOpen ? 'Station ouverte' : 'Station fermée',
      isOpen,
    },
  });

  return res.status(200).json({ success: true, data: station });
};

// GET /station/dashboard/:stationId/activities
exports.getActivities = async (req, res) => {
  const activities = await prisma.stationActivity.findMany({
    where: { stationId: req.station.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  return res.status(200).json({ success: true, data: activities });
};

// GET /station/dashboard/:stationId/reports
exports.getReports = async (req, res) => {
  const reports = await prisma.stationReport.findMany({
    where: { stationId: req.station.id },
    orderBy: { createdAt: 'desc' },
  });

  return res.status(200).json({ success: true, data: reports });
};

// --- Gaz : poids de bouteilles --------------------------------------------------

const gasSizesPayload = async (stationId) => {
  const [sizes, product] = await Promise.all([
    prisma.stationGasSize.findMany({ where: { stationId }, orderBy: { weightKg: 'asc' } }),
    prisma.stationProduct.findUnique({ where: { stationId_product: { stationId, product: 'GAZ' } } }),
  ]);
  return { sizes, gas: product, standardSizesKg: STANDARD_GAS_SIZES_KG };
};

// Enregistre l'activité et rafraîchit statusUpdatedAt (âge « à jour » côté
// app) quand une disponibilité a changé.
const recordGasChanges = async (db, req, previous, next, sync) => {
  const activities = diffActivities(previous, next, { stationId: req.station.id, accountId: req.auth.accountId });
  if (activities.length) {
    await db.stationActivity.createMany({ data: activities });
  }
  if (activities.some((a) => a.kind === 'AVAILABILITY') || sync.before !== sync.after) {
    await db.station.update({ where: { id: req.station.id }, data: { statusUpdatedAt: new Date() } });
  }
};

// Ancien bouton « Gaz disponible / en rupture » (niveau produit) sur une
// station qui a déclaré ses poids : la disponibilité s'applique à tous les
// poids déclarés. Le prix, lui, se donne par poids.
const updateGasFromProductLevel = async (req, res, { availability, priceGnf }) => {
  if (priceGnf !== undefined) {
    return res.status(400).json({
      success: false,
      message: 'Cette station a déclaré ses poids de gaz : indiquez le prix de chaque bouteille via PUT /station/dashboard/{stationId}/gas-sizes.',
    });
  }

  const stationId = req.station.id;

  await prisma.$transaction(async (tx) => {
    const previous = await tx.stationGasSize.findMany({ where: { stationId } });
    if (availability !== undefined) {
      await tx.stationGasSize.updateMany({ where: { stationId }, data: { availability, updatedById: req.auth.accountId } });
    }
    const next = await tx.stationGasSize.findMany({ where: { stationId } });
    const sync = await syncGasProduct(tx, stationId, req.auth.accountId);
    await recordGasChanges(tx, req, previous, next, sync);
  });

  const stationProduct = await prisma.stationProduct.findUnique({ where: { stationId_product: { stationId, product: 'GAZ' } } });
  return res.status(200).json({ success: true, data: stationProduct });
};

// GET /station/dashboard/:stationId/gas-sizes
exports.getGasSizes = async (req, res) => res.status(200).json({ success: true, data: await gasSizesPayload(req.station.id) });

// PUT /station/dashboard/:stationId/gas-sizes { sizes: [...] } — la liste
// complète des poids vendus : les poids absents de la liste sont retirés.
// Une liste vide signifie « ne vend pas de gaz en bouteille ».
exports.replaceGasSizes = async (req, res) => {
  const { error, value: sizes } = validateSizesList(req.body.sizes);
  if (error) {
    return res.status(400).json({ success: false, message: error });
  }

  const stationId = req.station.id;

  await prisma.$transaction(async (tx) => {
    const previous = await tx.stationGasSize.findMany({ where: { stationId } });

    await tx.stationGasSize.deleteMany({
      where: { stationId, weightKg: { notIn: sizes.map((s) => s.weightKg) } },
    });
    for (const size of sizes) {
      const data = { availability: size.availability, priceGnf: size.priceGnf, updatedById: req.auth.accountId };
      // eslint-disable-next-line no-await-in-loop
      await tx.stationGasSize.upsert({
        where: { stationId_weightKg: { stationId, weightKg: size.weightKg } },
        update: data,
        create: { stationId, weightKg: size.weightKg, ...data },
      });
    }

    const sync = await syncGasProduct(tx, stationId, req.auth.accountId);
    await recordGasChanges(tx, req, previous, sizes, sync);
  });

  return res.status(200).json({ success: true, data: await gasSizesPayload(stationId) });
};

// PUT /station/dashboard/:stationId/gas-sizes/:weightKg { availability?, priceGnf? }
// — ajoute ce poids, ou ne modifie que les champs envoyés (geste du
// quotidien : « plus de 12,5 kg »).
exports.upsertGasSize = async (req, res) => {
  const weightKg = parseWeightKg(req.params.weightKg);
  if (weightKg === null) {
    return res.status(400).json({ success: false, message: "Poids invalide dans l'URL (ex. 12.5)." });
  }

  const { error, value } = validateSizeInput(req.body, { partial: true });
  if (error) {
    return res.status(400).json({ success: false, message: error });
  }

  const stationId = req.station.id;
  const existing = await prisma.stationGasSize.findUnique({ where: { stationId_weightKg: { stationId, weightKg } } });

  if (!existing && (await prisma.stationGasSize.count({ where: { stationId } })) >= MAX_SIZES_PER_STATION) {
    return res.status(400).json({ success: false, message: `${MAX_SIZES_PER_STATION} poids au maximum par station.` });
  }

  await prisma.$transaction(async (tx) => {
    const previous = await tx.stationGasSize.findMany({ where: { stationId } });
    await tx.stationGasSize.upsert({
      where: { stationId_weightKg: { stationId, weightKg } },
      update: { ...value, updatedById: req.auth.accountId },
      create: { stationId, weightKg, availability: 'AVAILABLE', priceGnf: null, ...value, updatedById: req.auth.accountId },
    });
    const next = await tx.stationGasSize.findMany({ where: { stationId } });
    const sync = await syncGasProduct(tx, stationId, req.auth.accountId);
    await recordGasChanges(tx, req, previous, next, sync);
  });

  return res.status(existing ? 200 : 201).json({ success: true, data: await gasSizesPayload(stationId) });
};

// DELETE /station/dashboard/:stationId/gas-sizes/:weightKg — ne vend plus ce poids.
exports.deleteGasSize = async (req, res) => {
  const weightKg = parseWeightKg(req.params.weightKg);
  const stationId = req.station.id;
  const existing = weightKg === null
    ? null
    : await prisma.stationGasSize.findUnique({ where: { stationId_weightKg: { stationId, weightKg } } });

  if (!existing) {
    return res.status(404).json({ success: false, message: "Ce poids n'est pas déclaré pour cette station." });
  }

  await prisma.$transaction(async (tx) => {
    const previous = await tx.stationGasSize.findMany({ where: { stationId } });
    await tx.stationGasSize.delete({ where: { id: existing.id } });
    const next = previous.filter((s) => s.id !== existing.id);
    const sync = await syncGasProduct(tx, stationId, req.auth.accountId);
    await recordGasChanges(tx, req, previous, next, sync);
  });

  return res.status(200).json({ success: true, data: await gasSizesPayload(stationId) });
};
