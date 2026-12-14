#!/usr/bin/env node
'use strict';
/*
 * hook-pre-commit.js — staged-secret guard run by .githooks/pre-commit (R-4 / local safeguards).
 * ----------------------------------------------------------------------------------
 * FAILS CLOSED. The commit is refused unless the pinned Gitleaks scanner is configured, is the exact pinned
 * executable (SHA-256 from tools/security/tool-pins.json), reports the pinned version, and then finishes the
 * scan of the staged changes cleanly (exit 0). A leak (exit 1), any other exit code, a signal, a timeout or a
 * missing binary all refuse the commit. There is no override variable.
 *
 * The scanner path comes from repository-local Git config (never global):
 *     git config tamos.gitleaksPath "C:/path/to/gitleaks.exe"
 * or the TAMOS_GITLEAKS environment variable. The hook never downloads anything.
 *
 * LIMITATION: like every client-side hook, it is skipped by `git commit --no-verify`, by a clone where the
 * hooks are not installed, and by edits made in the GitHub web UI. CI is the backstop once approved.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');

function refuse(msg) {
  console.error('pre-commit: REFUSED — ' + msg);
  process.exit(1);
}

function platformKey() {
  if (process.platform === 'win32' && process.arch === 'x64') return 'windows_x64';
  if (process.platform === 'linux' && process.arch === 'x64') return 'linux_x64';
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'darwin_arm64';
  return null;
}

function main() {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
  const pins = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'security', 'tool-pins.json'), 'utf8')).gitleaks;
  let bin = process.env.TAMOS_GITLEAKS || '';
  if (!bin) {
    const r = spawnSync('git', ['config', '--local', '--get', 'tamos.gitleaksPath'], { encoding: 'utf8' });
    bin = r.status === 0 ? r.stdout.trim() : '';
  }
  if (!bin) refuse('the required secret scanner is not configured. Set it with: git config tamos.gitleaksPath <path to pinned gitleaks ' + pins.version + '>');
  if (!fs.existsSync(bin) || !fs.statSync(bin).isFile()) refuse('the configured secret scanner does not exist: ' + bin);
  const key = platformKey();
  if (!key || !pins.executables[key]) refuse('no pinned Gitleaks executable for ' + process.platform + '/' + process.arch);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(bin)).digest('hex');
  if (digest !== pins.executables[key]) refuse('the configured scanner is not the pinned Gitleaks ' + pins.version + ' executable (SHA-256 ' + digest.slice(0, 16) + '…)');
  const ver = spawnSync(bin, ['version'], { encoding: 'utf8', timeout: 20000 });
  if (ver.status !== 0 || ver.stdout.trim() !== pins.version) refuse('the scanner did not report version ' + pins.version);
  const config = path.join(root, '.gitleaks.toml');
  if (!fs.existsSync(config)) refuse('.gitleaks.toml is missing');
  const scan = spawnSync(bin, ['git', '--staged', '--config', config, '--redact=100', '--no-banner', '--exit-code', '1', root],
    { encoding: 'utf8', timeout: 120000, cwd: root });
  const out = ((scan.stdout || '') + (scan.stderr || '')).trim();
  if (scan.error || scan.signal) refuse('the secret scan did not finish (' + (scan.error ? scan.error.message : scan.signal) + ')');
  if (scan.status === 1) { console.error(out); refuse('Gitleaks reported a possible secret in the staged changes (values redacted above).'); }
  if (scan.status !== 0) { console.error(out); refuse('the secret scan failed unexpectedly (exit ' + scan.status + ').'); }
}

try { main(); } catch (e) { refuse('unexpected error: ' + e.message); }
