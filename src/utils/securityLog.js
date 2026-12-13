function maskEmail(email) {
  const str = typeof email === 'string' ? email.trim() : '';
  const at = str.indexOf('@');
  if (at <= 1) return '***';
  return `${str[0]}***${str.slice(at)}`;
}

function logSecurityEvent(event, details = {}) {
  if (process.env.BBH_SILENT_SECURITY_LOG === '1') return;
  const safe = {
    ts: new Date().toISOString(),
    event: String(event || 'SECURITY_EVENT'),
  };
  for (const [k, v] of Object.entries(details)) {
    if (/pass|secret|token|cookie|hash|csrf/i.test(k)) continue;
    safe[k] = typeof v === 'string' ? v.slice(0, 120) : v;
  }
  console.warn('[SECURITY]', JSON.stringify(safe));
}

module.exports = {
  maskEmail,
  logSecurityEvent,
};
