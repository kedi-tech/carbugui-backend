const rateLimit = require('express-rate-limit');
const { normalizeGuineaPhone } = require('../utils/functions');

/**
 * Limites anti-abus des routes d'authentification par numéro (en mémoire,
 * par instance du serveur, comme la limite globale de server.js).
 *
 * Les limites « par IP » supposent que req.ip est la vraie IP du client :
 * derrière un reverse proxy, définir TRUST_PROXY (voir server.js), sinon
 * tous les clients partagent la même IP et se bloquent entre eux.
 */

const tooMany = (message) => (req, res) => res.status(429).json({ success: false, message });

// Numéro normalisé comme clé ; un numéro invalide partage une clé commune
// (la route répondra 400 de toute façon).
const phoneKey = (req) => `phone:${normalizeGuineaPhone(req.body?.phoneNumber) || 'invalid'}`;

const common = { standardHeaders: true, legacyHeaders: false };

// POST /app/auth/phone/status — sans limite, la route permettrait de lister
// les numéros inscrits.
const phoneStatusPerIp = rateLimit({
  ...common,
  windowMs: 60 * 1000,
  limit: 10,
  handler: tooMany('Trop de vérifications. Réessayez dans une minute.'),
});

const phoneStatusPerNumber = rateLimit({
  ...common,
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: phoneKey,
  handler: tooMany('Trop de vérifications pour ce numéro. Réessayez plus tard.'),
});

// POST /app/auth/pin/login avec numéro + PIN : le verrouillage par numéro
// (5 essais → 15 min) est en base ; ceci freine en plus une IP qui essaie
// beaucoup de numéros différents.
const pinLoginPerIp = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  limit: 30,
  handler: tooMany('Trop de tentatives depuis cet appareil. Réessayez dans quelques minutes.'),
});

// POST /app/auth/otp/verify — codes faux par numéro. Indispensable pour le
// compte App Review, dont le code fixe est accepté sans demande préalable ni
// limite de 3 essais. Les connexions réussies ne comptent pas
// (skipSuccessfulRequests) : plusieurs appareils Apple ne se gênent pas.
const otpVerifyPerNumber = rateLimit({
  ...common,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  keyGenerator: phoneKey,
  handler: tooMany('Trop de codes incorrects pour ce numéro. Réessayez dans 15 minutes.'),
});

module.exports = { phoneStatusPerIp, phoneStatusPerNumber, pinLoginPerIp, otpVerifyPerNumber };
