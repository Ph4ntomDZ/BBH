const EMAIL_RE = /^(?!.*\.\.)[^\s@\u0000-\u001f\u007f]{1,64}@[^\s@\u0000-\u001f\u007f.-]+(?:\.[^\s@\u0000-\u001f\u007f.-]+)*\.[a-zA-Z]{2,24}$/;
// Numéros algériens : 05/06/07xxxxxxxx ou 02/03/04xxxxxxxx (9 ou 10 chiffres, +213 optionnel)
const DZ_PHONE_RE = /^(?:\+213|00213|0)(?:[567]\d{8}|[234]\d{7,8})$/;

function normalizePhone(raw) {
  return String(raw || '').replace(/[\s.-]/g, '').trim();
}

function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  if (/[\u0000-\u001f\u007f]/.test(email)) return false;
  const s = email.trim();
  return s.length > 0 && s.length <= 160 && EMAIL_RE.test(s);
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
  return String(val || '').trim().slice(0, maxLen);
}

function isValidCategory(cat) {
  return ['Bain', 'Lit', 'Déco', 'Kids'].includes(cat);
}

module.exports = {
  normalizePhone,
  isValidEmail,
  isValidDzPhone,
  validatePassword,
  cleanText,
  isValidCategory,
};
