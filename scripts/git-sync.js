const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

const FORBIDDEN_PATH_PATTERNS = [
  /(^|\/)\.env$/i,
  /(^|\/)\.env\.(?!example$|production\.example$).+/i,
  /\.(db|db-wal|db-shm|sqlite|sqlite3|bak|age|enc|pem|key|log|tmp)$/i,
  /^backups\//i,
  /^node_modules\//i,
  /^uploads\/products\/(?!\.gitkeep$).+/i,
  /^uploads\/cms\/(?!\.gitkeep$).+/i,
];

const SECRET_VALUE_PATTERNS = [
  { name: 'Private key header', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { name: 'age secret key', re: /AGE-SECRET-KEY-1[0-9A-Z]{20,}/ },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Stripe live key', re: /\bsk_live_[0-9a-zA-Z]{16,}\b/ },
  {
    name: 'Real APP_SECRET assignment',
    re: /(?:^|\n)\s*APP_SECRET\s*=\s*(?!REPLACE_|change-this|['"`\s]|$)[A-Za-z0-9+/_-]{16,}/,
  },
];

function runGit(args, opts = {}) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: opts.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  });
}

function isForbiddenPath(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  return FORBIDDEN_PATH_PATTERNS.some((re) => re.test(norm));
}

function scanTextForSecrets(text, label) {
  for (const { name, re } of SECRET_VALUE_PATTERNS) {
    if (re.test(text)) {
      throw new Error(`Secret pattern detected (${name}) in ${label}. Aborting sync.`);
    }
  }
}

function parsePorcelainStatus() {
  const raw = runGit(['status', '--porcelain=v1', '-z', '-uall']);
  const entries = raw.split('\0').filter(Boolean);
  const trackedModified = [];
  const untracked = [];
  const staged = [];

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    if (x === 'R' || x === 'C') i++; // skip old rename path in -z output
    if (x === '?' && y === '?') {
      untracked.push(filePath);
    } else {
      if (x !== ' ' && x !== '?') staged.push(filePath);
      if (y !== ' ' && y !== '?') trackedModified.push(filePath);
    }
  }
  return { trackedModified, untracked, staged };
}

function runNodeTest(scriptRelPath) {
  console.log(`\n[git-sync] Running ${scriptRelPath}...`);
  execFileSync(process.execPath, [path.join(ROOT, scriptRelPath)], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

function main() {
  const argv = process.argv.slice(2);
  const stageSafe = argv.includes('--stage-safe');
  const verifyOnly = argv.includes('--verify-only') || !argv.includes('--commit');
  const commitIdx = argv.indexOf('--commit');
  const commitMsg = commitIdx !== -1 ? String(argv[commitIdx + 1] || '').trim() : '';

  if (commitIdx !== -1 && !commitMsg) {
    throw new Error('--commit requires a non-empty commit message.');
  }

  const branch = runGit(['branch', '--show-current']).trim();
  if (branch !== 'main') {
    throw new Error(`Refusing auto-sync: current branch is "${branch}", expected "main".`);
  }

  console.log('[git-sync] Fetching origin/main...');
  runGit(['fetch', 'origin', 'main']);

  const behindCount = Number(runGit(['rev-list', '--count', 'HEAD..origin/main']).trim());
  if (behindCount > 0) {
    throw new Error(
      `Remote origin/main is ahead by ${behindCount} commit(s). Reconcile manually instead of overwriting remote history.`
    );
  }

  const { trackedModified, untracked, staged } = parsePorcelainStatus();

  if (stageSafe) {
    const safeToAdd = [...trackedModified, ...untracked].filter((p) => !isForbiddenPath(p));
    const skipped = [...trackedModified, ...untracked].filter((p) => isForbiddenPath(p));
    if (skipped.length > 0) {
      console.warn('[git-sync] Intentionally excluding sensitive/forbidden files:', skipped);
    }
    if (safeToAdd.length > 0) {
      runGit(['add', '--', ...safeToAdd]);
    }
  }

  const afterStage = parsePorcelainStatus();
  const stagedFiles = afterStage.staged;

  for (const p of stagedFiles) {
    if (isForbiddenPath(p)) {
      throw new Error(`Forbidden sensitive/binary path is staged: ${p}`);
    }
    const full = path.join(ROOT, p);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const content = fs.readFileSync(full, 'utf8');
      scanTextForSecrets(content, p);
    }
  }

  const candidateToScan = [...afterStage.trackedModified, ...afterStage.untracked].filter(
    (p) => !isForbiddenPath(p)
  );
  for (const p of candidateToScan) {
    const full = path.join(ROOT, p);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      const content = fs.readFileSync(full, 'utf8');
      scanTextForSecrets(content, p);
    }
  }

  runNodeTest('scripts/test.js');
  runNodeTest('scripts/security-test.js');

  if (verifyOnly) {
    console.log('\n[git-sync] Verification passed cleanly (verify-only mode; no commit or push executed).');
    return;
  }

  if (stagedFiles.length === 0) {
    console.log('\n[git-sync] No staged changes to commit.');
    return;
  }

  console.log('\n[git-sync] Staged diff summary:');
  runGit(['diff', '--cached', '--stat'], { inherit: true });

  runGit(['commit', '-m', commitMsg], { inherit: true });
  runGit(['push', 'origin', 'main'], { inherit: true });

  const localHead = runGit(['rev-parse', 'HEAD']).trim();
  const remoteHead = runGit(['rev-parse', 'origin/main']).trim();
  if (!localHead || localHead !== remoteHead) {
    throw new Error(`Push verification mismatch: local HEAD=${localHead}, origin/main=${remoteHead}`);
  }
  console.log(`\n[git-sync] Synchronized successfully: origin/main -> ${localHead}`);
}

try {
  main();
} catch (err) {
  console.error(`\n[git-sync ERROR] ${err.message}`);
  process.exit(1);
}
