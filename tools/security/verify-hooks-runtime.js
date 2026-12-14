#!/usr/bin/env node
'use strict';
/*
 * verify-hooks-runtime.js — exercises the tracked Git hooks in DISPOSABLE repositories only.
 * ----------------------------------------------------------------------------------
 * Creates a temporary work repository and a temporary bare "remote", copies the tracked hooks and their policy
 * files into it, installs them with tools/install-hooks.js, and proves every refuse/allow path of
 * .githooks/commit-msg, .githooks/pre-commit and .githooks/pre-push. It never touches this repository's refs,
 * its remote, main or any real tag. Test-to-break: each guard is shown refusing before it is shown allowing.
 *
 * The secret-scanner cases need the pinned Gitleaks executable: pass it as TAMOS_GITLEAKS. Without it those
 * cases are reported as NOT RUN and the harness exits 2 (incomplete), never 0.
 *
 * Usage:  TAMOS_GITLEAKS=/path/to/gitleaks node tools/security/verify-hooks-runtime.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SRC = path.resolve(__dirname, '..', '..');
const results = [];
const check = (ok, label) => { results.push([ok, label]); console.log((ok ? '  [PASS] ' : '  [FAIL] ') + label); };

function run(cmd, args, cwd, env, input) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', input, env: Object.assign({}, process.env, env || {}) });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
const git = (cwd, args, env, input) => run('git', args, cwd, env, input);

function copy(rel, dstRoot) {
  const s = path.join(SRC, rel), d = path.join(dstRoot, rel);
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.copyFileSync(s, d);
  fs.chmodSync(d, fs.statSync(s).mode);
}

function main() {
  const scanner = process.env.TAMOS_GITLEAKS || '';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tamos-hooks-'));
  const work = path.join(tmp, 'work'), bare = path.join(tmp, 'remote.git');
  try {
    git(tmp, ['init', '-q', '--bare', bare]);
    git(tmp, ['init', '-q', '-b', 'main', work]);
    for (const [k, v] of [['user.name', 'Hook Test'], ['user.email', 'hook-test@example.invalid'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']]) git(work, ['config', k, v]);
    for (const f of ['.githooks/commit-msg', '.githooks/pre-commit', '.githooks/pre-push', '.gitleaks.toml',
      'tools/install-hooks.js', 'tools/check-commit-attribution.js', 'tools/security/tool-pins.json',
      'tools/security/hook-pre-commit.js', 'tools/security/hook-pre-push.js']) copy(f, work);
    git(work, ['remote', 'add', 'origin', bare]);

    // Install exactly as a developer would.
    const inst = run(process.execPath, ['tools/install-hooks.js'], work);
    check(inst.status === 0 && /push-guard proof : direct push to main correctly REFUSED/.test(inst.out),
      'install-hooks installs commit-msg, pre-commit and pre-push and proves the push guard');
    check(git(work, ['config', '--global', '--get', 'core.hooksPath']).out.trim() !== '.githooks',
      'install-hooks leaves global Git configuration untouched');

    // --- pre-commit: fails closed ---
    fs.writeFileSync(path.join(work, 'a.txt'), 'first\n');
    git(work, ['add', '-A']);
    let r = git(work, ['commit', '-q', '-m', 'chore: first'], { TAMOS_GITLEAKS: '' });
    check(r.status !== 0 && /not configured/.test(r.out), 'pre-commit REFUSES when the scanner is not configured');
    r = git(work, ['commit', '-q', '-m', 'chore: first'], { TAMOS_GITLEAKS: path.join(tmp, 'missing-gitleaks') });
    check(r.status !== 0 && /does not exist/.test(r.out), 'pre-commit REFUSES when the configured scanner is missing');
    r = git(work, ['commit', '-q', '-m', 'chore: first'], { TAMOS_GITLEAKS: process.execPath });
    check(r.status !== 0 && /not the pinned Gitleaks/.test(r.out), 'pre-commit REFUSES an executable that is not the pinned scanner (digest mismatch)');

    if (!scanner) {
      console.log('  [NOT RUN] scanner-dependent cases: TAMOS_GITLEAKS is not set — result INCOMPLETE');
      results.push([null, 'scanner-dependent cases not run']);
    } else {
      git(work, ['config', 'tamos.gitleaksPath', scanner]);
      r = git(work, ['commit', '-q', '-m', 'chore: first']);
      check(r.status === 0, 'pre-commit ALLOWS a clean commit with the verified pinned scanner');
      // A fabricated, random token-shaped value (never a real credential) must be refused.
      const fake = 'ghp_' + Array.from({ length: 36 }, (_, i) => 'AbCdEfGhJkMnPqRsTuVwXyZ23456789'[(i * 7 + 3) % 31]).join('');
      fs.writeFileSync(path.join(work, 'cfg.txt'), 'token = "' + fake + '"\n');
      git(work, ['add', 'cfg.txt']);
      r = git(work, ['commit', '-q', '-m', 'chore: add cfg']);
      check(r.status !== 0 && /possible secret/.test(r.out) && !r.out.includes(fake),
        'pre-commit REFUSES a staged token and does not print its value');
      git(work, ['rm', '-q', '--cached', 'cfg.txt']); fs.unlinkSync(path.join(work, 'cfg.txt'));
      // Unexpected scanner failure: a broken configuration must refuse, not pass.
      const cfg = path.join(work, '.gitleaks.toml'); const good = fs.readFileSync(cfg, 'utf8');
      fs.writeFileSync(cfg, 'this is [not valid toml\n');
      fs.writeFileSync(path.join(work, 'b.txt'), 'b\n'); git(work, ['add', 'b.txt']);
      r = git(work, ['commit', '-q', '-m', 'chore: b']);
      check(r.status !== 0 && /REFUSED/.test(r.out), 'pre-commit REFUSES when the scan fails unexpectedly (broken config)');
      fs.writeFileSync(cfg, good);
      // The existing attribution hook is preserved.
      r = git(work, ['commit', '-q', '-m', 'chore: b\n\nCo-authored-by: Claude <noreply@anthropic.com>']);
      check(r.status !== 0, 'commit-msg still REFUSES an AI-attribution trailer (attribution hook preserved)');
      r = git(work, ['commit', '-q', '-m', 'chore: b']);
      check(r.status === 0, 'a clean, unattributed commit is ALLOWED');
    }

    // --- pre-push ---
    const head = git(work, ['rev-parse', 'HEAD']).out.trim();
    if (!/^[0-9a-f]{40}$/.test(head)) { git(work, ['commit', '-q', '--allow-empty', '--no-verify', '-m', 'chore: seed']); }
    r = git(work, ['push', '-q', 'origin', 'main']);
    check(r.status !== 0 && /direct push to main/.test(r.out), 'pre-push REFUSES a direct push to main');
    r = git(work, ['push', '-q', 'origin', 'main'], { TAMOS_NEW_TAG_GO: 'refs/heads/main', TAMOS_OWNER_GO: 'refs/heads/main' });
    check(r.status !== 0, 'pre-push REFUSES a push to main even with override-like variables set');
    // Simulate a merged PR: seed the remote main WITHOUT the hook (as GitHub would after a merge).
    git(work, ['push', '-q', '--no-verify', 'origin', 'main']); git(work, ['fetch', '-q', 'origin']);
    git(work, ['switch', '-q', '-c', 'feature/x']);
    git(work, ['commit', '-q', '--allow-empty', '--no-verify', '-m', 'chore: feature']);
    r = git(work, ['push', '-q', 'origin', 'feature/x']);
    check(r.status === 0, 'pre-push ALLOWS a new feature branch');
    git(work, ['commit', '-q', '--allow-empty', '--no-verify', '-m', 'chore: feature 2']);
    r = git(work, ['push', '-q', 'origin', 'feature/x']);
    check(r.status === 0, 'pre-push ALLOWS a fast-forward of a feature branch');
    git(work, ['commit', '-q', '--amend', '--allow-empty', '--no-verify', '-m', 'chore: rewritten']);
    r = git(work, ['push', '-q', '--force', 'origin', 'feature/x']);
    check(r.status !== 0 && /non-fast-forward/.test(r.out), 'pre-push REFUSES a force-push of a feature branch');
    r = git(work, ['push', '-q', 'origin', ':feature/x']);
    check(r.status !== 0 && /deletion/.test(r.out), 'pre-push REFUSES deleting a branch');
    // Tags
    git(work, ['switch', '-q', 'main']);
    git(work, ['tag', 'v9.9.8']);
    r = git(work, ['push', '-q', 'origin', 'v9.9.8'], { TAMOS_NEW_TAG_GO: 'v9.9.8' });
    check(r.status !== 0 && /not annotated/.test(r.out), 'pre-push REFUSES a lightweight tag even with its GO');
    git(work, ['tag', '-a', '-m', 'release', 'v9.9.9']);
    r = git(work, ['push', '-q', 'origin', 'v9.9.9']);
    check(r.status !== 0 && /without TAMOS_NEW_TAG_GO/.test(r.out), 'pre-push REFUSES a new release tag without its per-tag GO');
    r = git(work, ['push', '-q', 'origin', 'v9.9.9'], { TAMOS_NEW_TAG_GO: '*' });
    check(r.status !== 0, 'pre-push REFUSES a generic wildcard GO');
    r = git(work, ['push', '-q', 'origin', 'v9.9.9'], { TAMOS_NEW_TAG_GO: 'v9.9.9' });
    check(r.status === 0, 'pre-push ALLOWS a NEW annotated release tag on main with exactly its GO');
    git(work, ['switch', '-q', 'feature/x']);
    git(work, ['tag', '-f', '-a', '-m', 'moved', 'v9.9.9']);
    r = git(work, ['push', '-q', '--force', 'origin', 'v9.9.9'], { TAMOS_NEW_TAG_GO: 'v9.9.9' });
    check(r.status !== 0 && /existing tag/.test(r.out), 'pre-push REFUSES moving an existing release tag even with its GO');
    r = git(work, ['push', '-q', 'origin', ':refs/tags/v9.9.9'], { TAMOS_NEW_TAG_GO: 'v9.9.9' });
    check(r.status !== 0 && /deletion/.test(r.out), 'pre-push REFUSES deleting a release tag even with its GO');
    git(work, ['tag', '-a', '-m', 'off main', 'v9.9.7']);
    r = git(work, ['push', '-q', 'origin', 'v9.9.7'], { TAMOS_NEW_TAG_GO: 'v9.9.7' });
    check(r.status !== 0 && /not point at a commit on/.test(r.out), 'pre-push REFUSES a new tag on a commit that is not on main');
    const remoteTag = git(bare, ['rev-parse', 'v9.9.9^{commit}']).out.trim();
    check(remoteTag === git(bare, ['rev-parse', 'main']).out.trim(), 'the remote release tag was not moved by any refused push');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const failed = results.filter(([ok]) => ok === false).length;
  const notRun = results.filter(([ok]) => ok === null).length;
  const passed = results.filter(([ok]) => ok === true).length;
  console.log(`verify-hooks-runtime: ${passed} passed, ${failed} failed, ${notRun} not run`);
  process.exit(failed ? 1 : notRun ? 2 : 0);
}

main();
