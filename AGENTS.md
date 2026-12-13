# BBH – Permanent Workspace Rules & Automatic GitHub Synchronization

Repository: `https://github.com/Ph4ntomDZ/BBH.git` (`origin` / branch `main`)

## Mandatory Post-Task GitHub Synchronization Workflow

After completing **every coding task** in this repository (modifying, creating, or updating project files), automatically synchronize the approved changes with `origin/main` without waiting for an extra commit/push request — **except** when the user explicitly requests a read-only audit or explicitly instructs not to commit/push.

Execute these steps in order:

1. **Inspect Git State:** Run `git status` and review `git diff` plus any untracked files.
2. **Exclude Sensitive & Unrelated Files:** Never stage or commit:
   - `.env` or any `.env.*` file other than `.env.example` and `.env.production.example`
   - SQLite database files or journals (`*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite*`)
   - Backups, archives, private keys, or certificates (`backups/`, `*.age`, `*.enc`, `*.pem`, `*.key`, `*.bak`)
   - Customer uploads (`uploads/products/*` and `uploads/cms/*`, except `.gitkeep`) or customer PII
   - Temporary files, logs, or unrelated local artifacts (`*.tmp`, `*.log`, `node_modules/`)
   Never blindly run `git add .` if untracked sensitive/temporary files are present; stage appropriate project files explicitly.
3. **Run Verification & Security Checks Before Publishing:**
   - Run `npm test` (`node scripts/test.js`) and `npm run test:security` (`node scripts/security-test.js`).
   - Run `node scripts/git-sync.js --verify-only` (checks branch, remote `origin/main` divergence, staged/untracked sensitive files, secret patterns, and tests).
4. **Stop Immediately on Any Failure or Risk:**
   - If any test fails, any secret/credential/database/sensitive file is detected, or `origin/main` has diverged / a merge conflict occurs: **STOP**, do **not** commit or push, and report the exact failure to the user.
5. **Commit & Push Safely:**
   - Review `git diff --cached` one final time.
   - Commit with a clear descriptive message and push to `origin main` (or run `node scripts/git-sync.js --stage-safe --commit "<descriptive message>"`).
   - **NEVER** use `git push --force` / `--force-with-lease` on `main`.
   - **NEVER** rewrite Git history (`reset --hard`, `rebase -i`, `commit --amend` on pushed commits) or delete existing production data/commits.
6. **Verify Publication:** Confirm `git rev-parse HEAD` matches `git rev-parse origin/main` and report the commit hash, pushed files, excluded files, and actual test results.

## Scope & Integrity Guardrails
- Preserve `.gitignore` protections and all existing security controls.
- Do not change website design, UI, or business logic unless explicitly requested by the user.
- Do not run deployments or modify hosting/DNS configuration unless explicitly requested.
