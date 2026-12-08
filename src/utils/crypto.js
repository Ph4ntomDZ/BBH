const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { APP_SECRET } = require('../config');

const BCRYPT_ROUNDS = 12;
// Precomputed dummy hash for constant-time comparison when user does not exist
const DUMMY_BCRYPT_HASH = bcrypt.hashSync('BBH_Timing_Pad_Only_Do_Not_Use_2026!', BCRYPT_ROUNDS);

function hashPassword(password) {
  return bcrypt.hashSync(password, BCRYPT_ROUNDS);
}

function verifyPassword(password, hash) {
  if (!password || !hash) return false;
  return bcrypt.compareSync(password, hash);
}

function verifyPasswordConstantTime(password, hash) {
  if (!hash) {
    bcrypt.compareSync(String(password || ''), DUMMY_BCRYPT_HASH);
    return false;
  }
  return verifyPassword(password, hash);
}

function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function hashToken(token) {
  return crypto.createHmac('sha256', APP_SECRET).update(String(token)).digest('hex');
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  BCRYPT_ROUNDS,
  hashPassword,
  verifyPassword,
  verifyPasswordConstantTime,
  generateToken,
  hashToken,
  timingSafeEqualStr,
};
