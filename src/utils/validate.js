const EMAIL_RE = /^(?!.*\.\.)[a-zA-Z0-9_](?:[a-zA-Z0-9._+-]{0,62}[a-zA-Z0-9_])?@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,24}$/;
// Numéros algériens : 05/06/07xxxxxxxx ou 02/03/04xxxxxxxx (9 ou 10 chiffres, +213 optionnel)
const DZ_PHONE_RE = /^(?:\+213|00213|0)(?:[567]\d{8}|[234]\d{7,8})$/;
const COMMON_WEAK_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'azerty12',
  'azerty123',
  'qwerty12',
  'qwerty123',
  'admin123',
  'admin1234',
  'welcome1',
  'bbh12345',
  'bbh123456',
  'linens123',
  'pass1234',
  '00000000',
]);

function safeStr(val) {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

function safeNum(val) {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed === '' ? NaN : Number(trimmed);
  }
  return NaN;
}

function parseBoolStrict(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1') return true;
  if (val === 0 || val === '0') return false;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return fallback;
}

function normalizePhone(raw) {
  return safeStr(raw).replace(/[\s.-]/g, '').trim();
}

function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  if (/[\u0000-\u001f\u007f]/.test(email)) return false;
  const s = email.trim();
  if (s.length === 0 || s.length > 160) return false;
  if (/^[=+\-@]/.test(s) || s.includes('"')) return false;
  return EMAIL_RE.test(s);
}

function isValidDzPhone(phone) {
  const clean = normalizePhone(phone);
  return DZ_PHONE_RE.test(clean);
}

function validatePassword(pw) {
  if (typeof pw !== 'string') return 'Mot de passe invalide.';
  if (pw.length < 8) return 'Le mot de passe doit contenir au moins 8 caractères.';
  if (Buffer.byteLength(pw, 'utf8') > 72) {
    return 'Le mot de passe ne doit pas dépasser 72 octets UTF-8.';
  }
  if (!/\p{L}/u.test(pw) || !/\p{Nd}/u.test(pw)) {
    return 'Le mot de passe doit contenir au moins une lettre et un chiffre.';
  }
  const lower = pw.trim().toLowerCase();
  if (COMMON_WEAK_PASSWORDS.has(lower) || /^(.)\1+$/.test(lower)) {
    return 'Ce mot de passe est trop courant ou facile à deviner.';
  }
  return null;
}

function cleanText(val, maxLen = 255) {
  return safeStr(val).trim().slice(0, maxLen);
}

function isValidCategory(cat) {
  return ['Bain', 'Lit', 'Déco', 'Kids'].includes(cat);
}

module.exports = {
  safeStr,
  safeNum,
  parseBoolStrict,
  normalizePhone,
  isValidEmail,
  isValidDzPhone,
  validatePassword,
  cleanText,
  isValidCategory,
};
