const readline = require('node:readline');
const { getDb, closeDb } = require('../database/database');
const { runMigrations } = require('./migrate');
const { hashPassword } = require('../src/utils/crypto');
const { isValidEmail, validatePassword, cleanText } = require('../src/utils/validate');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[key] = val;
    }
  }
  return out;
}

function ask(rl, question) {
  return new Promise((resolve) => rl.question(question, (ans) => resolve(ans)));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const db = getDb();
  runMigrations(db);

  let username = cleanText(args.username || process.env.ADMIN_USERNAME || '', 60);
  let email = cleanText(args.email || process.env.ADMIN_EMAIL || '', 160).toLowerCase();
  let password = args.password || process.env.ADMIN_PASSWORD || '';

  const interactive = !username || !email || !password;
  let rl = null;
  if (interactive) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (!username) username = cleanText(await ask(rl, 'Nom utilisateur admin (ex: admin) : ') || 'admin', 60);
    if (!email) email = cleanText(await ask(rl, 'Email admin : '), 160).toLowerCase();
    if (!password) password = await ask(rl, 'Mot de passe admin (min 8 car., lettre + chiffre) : ');
    rl.close();
  }

  if (!username || username.length < 3) {
    console.error('Erreur : nom utilisateur invalide (min 3 caractères).');
    process.exit(1);
  }
  if (!isValidEmail(email)) {
    console.error('Erreur : adresse email invalide.');
    process.exit(1);
  }
  const pwErr = validatePassword(password);
  if (pwErr) {
    console.error('Erreur :', pwErr);
    process.exit(1);
  }

  const existing = db.prepare('SELECT id FROM admins WHERE email = ? OR username = ?').get(email, username);
  const hash = hashPassword(password);

  if (existing) {
    db.prepare('UPDATE admins SET username = ?, email = ?, password_hash = ? WHERE id = ?')
      .run(username, email, hash, existing.id);
    console.log(`Administrateur mis à jour : ${username} (${email})`);
  } else {
    db.prepare('INSERT INTO admins (username, email, password_hash) VALUES (?, ?, ?)')
      .run(username, email, hash);
    console.log(`Administrateur créé avec succès : ${username} (${email})`);
  }

  closeDb();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
