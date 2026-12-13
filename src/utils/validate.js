const EMAIL_RE = /^(?!.*\.\.)[a-zA-Z0-9_](?:[a-zA-Z0-9._+-]{0,62}[a-zA-Z0-9_])?@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,24}$/;
// Numéros algériens : 05/06/07xxxxxxxx ou 02/03/04xxxxxxxx (9 ou 10 chiffres, +213 optionnel)
const DZ_PHONE_RE = /^(?:\+213|00213|0)(?:[567]\d{8}|[234]\d{7,8})$/;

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
  if (pw.length > 128) return 'Le mot de passe est trop long.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return 'Le mot de passe doit contenir au moins une lettre et un chiffre.';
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
  normalizePhone,
  isValidEmail,
  isValidDzPhone,
  validatePassword,
  cleanText,
  isValidCategory,
};
