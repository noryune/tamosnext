#!/usr/bin/env node
'use strict';
/*
 * ci-select.js — decides whether the database suite (Backend › backend-db) must run for a change set.
 * ----------------------------------------------------------------------------------------------
 * DENY BY DEFAULT. The suite is skipped only when EVERY changed file is in a verified skip-safe class and
 * none of them is a backend dependency. Anything unknown, any read failure, an empty or unreadable diff,
 * a missing base, or any doubt => RUN. The selector never weakens what runs on a change it cannot classify.
 *
 * Backend dependencies (always RUN):
 *   - server/**, backend.yml (and any workflow whose text names server/, PHP, MariaDB/MySQL, the backend or
 *     this selector, or that is deleted/unreadable), this selector, the boundary tool and the shared header contract;
 *   - every repository path the backend names: server/** and backend.yml are scanned on every run for
 *     repo-relative paths (js/…, tools/…, css/…, dist/…, docs/…), so a test that reads a front-end file
 *     (e.g. js/domain/payroll-lifecycle-aggregate.js, js/core/authz.js) makes that file a dependency
 *     automatically — the list cannot drift from the code;
 *   - shared contracts mirrored by the server: js/domain/**, js/core/authz.js, js/core/workspace.js,
 *     js/core/*-api.js (the API client), tools/authz-action-oracle.js;
 *   - every other path not matched by a skip-safe class below (tools/deployment, tools/dev, tools/fixtures,
 *     .gitattributes, package files, …).
 *
 * Skip-safe classes (the server neither reads nor executes them; checked against the scan above):
 *   Markdown outside server/; css/; assets/; vendor/; dist/; index.html and the frozen single-file HTML;
 *   js/** (other than the contracts above); tools/browser-qa/; tools/security/; front-end-only tools
 *   (verify-*-runtime.js, verify-build.js, build-package.js, build-single-file.js, verify-doc-status.js,
 *   release-publish.js, module-order.js, app-version.js, serve-*.js, session-shell-chrome.js,
 *   integration-surface-manifest.js, test-enterprise-session.js, ux-money-oracle.js, hostinger-htaccess.js,
 *   install-hooks.js, check-commit-attribution.js); .github/ISSUE_TEMPLATE/, .github/*.md, .github/dependabot.yml;
 *   LICENSE.
 *
 * Usage:
 *   node tools/ci-select.js --base <sha> --head <sha>     pull_request: diff merge-base...head
 *   node tools/ci-select.js --push --base <before> --head <after>   push: diff before..after, then the duplicate-run check
 *   node tools/ci-select.js --files a b c                 classify an explicit list (tests, review)
 *   node tools/ci-select.js --selftest                    run the built-in cases (fails loudly)
 * Writes run=true|false and reason=… to $GITHUB_OUTPUT when set, and a summary to $GITHUB_STEP_SUMMARY.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');

const ALWAYS_RUN = [
  /^server\//,
  /^\.github\/workflows\/backend\.yml$/,
  /^tools\/ci-select\.js$/,
  /^tools\/verify-backend-boundary\.js$/,
  /^tools\/package-headers\.js$/,
  /^tools\/authz-action-oracle\.js$/,
  /^js\/domain\//,
  /^js\/core\/authz\.js$/,
  /^js\/core\/workspace\.js$/,
  /^js\/core\/[a-z-]+-api\.js$/,
];

const SKIP_SAFE = [
  [/^(?!server\/)[^/].*\.md$/, 'documentation (Markdown outside server/)'],
  [/^css\/[a-z0-9-]+\.css$/, 'stylesheet'],
  [/^assets\/(fonts|branding|screenshots|social)\/[^/]+$/, 'static asset'],
  [/^vendor\/sheetjs\/[^/]+$/, 'vendored front-end parser (SESSION never calls it; LOCAL only)'],
  [/^dist\/(package-manifest\.json|[a-z0-9.-]+\.html)$/, 'deployment-package record or frozen release'],
  [/^index\.html$/, 'front-end page'],
  [/^tam-intelligence-os-v[0-9.]+\.html$/, 'frozen single-file release'],
  [/^js\/[a-z0-9/-]+\.js$/, 'front-end module (PHP reads only the js/ files it names)'],
  [/^tools\/browser-qa\/[^/]+$/, 'browser QA tooling'],
  [/^tools\/security\/[^/]+$/, 'security scanning and hook tooling'],
  [/^tools\/verify-[a-z0-9-]+-runtime\.js$/, 'front-end runtime verifier'],
  [/^tools\/(verify-build|build-package|build-single-file|verify-doc-status|release-publish|module-order|app-version|session-shell-chrome|integration-surface-manifest|test-enterprise-session|ux-money-oracle|hostinger-htaccess|install-hooks|check-commit-attribution)\.js$/, 'front-end build/verify tool'],
  [/^tools\/serve-[a-z0-9-]+\.js$/, 'local development server'],
  [/^\.github\/ISSUE_TEMPLATE\/[^/]+$/, 'issue template'],
  [/^\.github\/[^/]+\.md$/, 'GitHub documentation'],
  [/^\.github\/dependabot\.yml$/, 'Dependabot configuration'],
  [/^LICENSE$/, 'licence text'],
];
// Backend dependencies of the database jobs, computed on every run from the code itself.
//
// What backend-db executes: PHP only — server/tests/run.php, PHP workers it spawns, and inline PHP that requires
// server/src/bootstrap.php. All of server/ is already RUN. PHP can reach a file outside server/ only through a
// path that climbs to the repository root (dirname(__DIR__, n) at or above the root). So:
//   1. every such root-reaching expression must be followed by a string literal naming the file; one that is
//      not (a computed path) makes the selector refuse to classify => RUN;
//   2. every repo-relative path literal anywhere in server/ or backend.yml (comments included) is a dependency,
//      and a bare directory literal ('/js/') makes the whole directory one;
//   3. backend-db must not run Node, npm or npx; if it ever does, the files it runs would need their own
//      require/read closure, so the selector refuses to classify => RUN.
// Files reached this way are read by PHP as data (e.g. a test compares js/domain/payroll-lifecycle-aggregate.js
// text), not executed, so nothing they reference is itself a dependency. Returns { files, dirs }.
const DEP_TOP = 'js|tools|css|dist|docs|assets|vendor';
function backendDependencies(root) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', 'server', '.github/workflows/backend.yml'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(Boolean).filter((f) => !f.startsWith('server/vendor/'));
  if (!tracked.some((f) => f.startsWith('server/'))) throw new Error('no backend files found — cannot compute dependencies');
  const files = new Set(); const dirs = new Set();
  // A path literal starts at a non-path character, or right after a quote and a slash ('/js/…' after dirname()).
  const reLiteral = /(?:^|[^A-Za-z0-9_.\/-]|['"]\/)((?:js|tools|css|dist|docs|assets|vendor)\/[A-Za-z0-9_.\/-]*[A-Za-z0-9_-])/g;
  const reDir = new RegExp("['\"]\/?(" + DEP_TOP + ")\/?['\"]", 'g');
  const reClimb = /dirname\(\s*__DIR__\s*,\s*(\d+)\s*\)([^;]{0,200})/g;
  for (const f of tracked) {
    let text;
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { throw new Error('cannot read ' + f + ': ' + e.message); }
    let m;
    reLiteral.lastIndex = 0; while ((m = reLiteral.exec(text))) files.add(m[1].replace(/\/+$/, ''));
    reDir.lastIndex = 0; while ((m = reDir.exec(text))) dirs.add(m[1]);
    if (f.endsWith('.php')) {
      const depth = f.split('/').length - 1; // directories between the repository root and the file
      reClimb.lastIndex = 0;
      while ((m = reClimb.exec(text))) {
        if (Number(m[1]) < depth) continue; // stays inside server/
        if (!/^\s*\.\s*'\/[A-Za-z0-9_.\/-]+'/.test(m[2])) throw new Error(f + ' reaches the repository root with a computed path — cannot classify');
      }
    }
  }
  const wf = fs.readFileSync(path.join(root, '.github', 'workflows', 'backend.yml'), 'utf8');
  const at = wf.indexOf('\n  ' + DB_MATRIX_JOB + ':');
  if (at < 0) throw new Error(DB_MATRIX_JOB + ' job not found — cannot classify');
  const next = wf.slice(at + 1).search(/\n  [A-Za-z0-9_-]+:/);
  const dbJob = next < 0 ? wf.slice(at) : wf.slice(at, at + 1 + next);
  if (/(^|[\s;&|(])(node|npm|npx)\s/m.test(dbJob.replace(/^\s*#.*$/gm, ''))) throw new Error('backend-db runs Node — its file closure is not analysed');
  return { files, dirs };
}

function classify(files, root) {
  if (!Array.isArray(files) || files.length === 0) {
    return { run: true, reason: 'no changed-file list (empty or unknown diff) — running by default', detail: [] };
  }
  const deps = backendDependencies(root || ROOT);
  const detail = [];
  for (const f of files) {
    if (typeof f !== 'string' || !f || f.includes('..') || f.startsWith('/')) {
      detail.push([f, 'RUN', 'unusable path']); continue;
    }
    if (ALWAYS_RUN.some((r) => r.test(f))) { detail.push([f, 'RUN', 'backend source, workflow or shared contract']); continue; }
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(f)) {
      // Another workflow is skip-safe only if its current text exists and names nothing backend-related.
      let wf = null;
      try { wf = fs.readFileSync(path.join(root || ROOT, f), 'utf8'); } catch (e) { /* deleted or unreadable => RUN */ }
      if (wf === null || /server\/|php|mariadb|mysql|backend|ci-select/i.test(wf)) { detail.push([f, 'RUN', 'workflow that is or may be backend-related']); continue; }
      detail.push([f, 'skip-safe', 'workflow that names nothing backend-related']); continue;
    }
    const dep = deps.files.has(f) ? f : [...deps.dirs].find((d) => f.startsWith(d + '/'));
    if (dep) { detail.push([f, 'RUN', 'backend dependency, direct or transitive (' + dep + ')']); continue; }
    const safe = SKIP_SAFE.find(([r]) => r.test(f));
    if (safe) { detail.push([f, 'skip-safe', safe[1]]); continue; }
    detail.push([f, 'RUN', 'not in a verified skip-safe class (deny by default)']);
  }
  const blockers = detail.filter((d) => d[1] === 'RUN');
  if (blockers.length) {
    return { run: true, reason: blockers.length + ' changed file(s) can affect the backend, e.g. ' + blockers[0][0] + ' (' + blockers[0][2] + ')', detail };
  }
  const classes = [...new Set(detail.map((d) => d[2]))];
  return { run: false, reason: 'all ' + files.length + ' changed file(s) are skip-safe: ' + classes.join('; '), detail };
}

// pull_request: the PR's own changes (merge-base...head). push: before..after, only when before is an ancestor
// of after (a force-push or unknown history returns null, which means RUN).
function diffFiles(base, head, mode) {
  const sha = /^[0-9a-f]{40}$/;
  if (!sha.test(base || '') || !sha.test(head || '') || /^0+$/.test(base)) return null;
  try {
    execFileSync('git', ['cat-file', '-e', base + '^{commit}'], { cwd: ROOT, stdio: 'ignore' });
    execFileSync('git', ['cat-file', '-e', head + '^{commit}'], { cwd: ROOT, stdio: 'ignore' });
    let range;
    if (mode === 'push') {
      execFileSync('git', ['merge-base', '--is-ancestor', base, head], { cwd: ROOT, stdio: 'ignore' });
      range = base + '..' + head;
    } else {
      range = base + '...' + head;
    }
    return execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', range], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch (e) {
    return null;
  }
}

// Duplicate-run check for a push to main. The database suite is skipped only when a pull_request run of THIS
// workflow for the merged PR head (the push commit's second parent) passed every database job (both MariaDB
// versions), AND each of those jobs recorded — in a step named "Tested tree <sha>" that compares the checkout it
// actually tested (the pull_request merge ref, not the PR head) — exactly the tree of the pushed commit, and that
// step succeeded. Identical tree => identical code, tests, migrations and workflow. Any API failure, missing or
// unrecorded tree, skipped, cancelled or failed database job, or a different tree => null (RUN both jobs).
const TESTED_TREE_STEP = /^Tested tree ([0-9a-f]{40})$/;
// The database jobs (G-CI1): exactly these two check names, both required as evidence. The required check
// `backend-db` is the aggregate job and is never database evidence; runs with older job names never match.
const DB_MATRIX_JOB = 'backend-db-mariadb';
const DB_JOBS = ['backend-db (MariaDB 10.11.19)', 'backend-db (MariaDB 11.8.9)'];

// The required-check decision (Backend › backend-db, G-CI1/G-CI1R). Inputs: selectorResult = needs.changes.result,
// selectorRun = needs.changes.outputs.run, dbResult = needs.backend-db-mariadb.result (the matrix summary), and
// evidence = dbEvidence() over the current run attempt's individual jobs. PASS only for
//   (A) a selector job that SUCCEEDED and answered exactly 'false', with the database jobs skipped, or
//   (B) a successful matrix summary AND positive evidence that both MariaDB jobs of this run attempt executed the
//       database suite successfully on the aggregate's own tree. The summary alone is never enough.
// Anything else fails: a failed/cancelled/skipped selector cannot authorise a skip, a skip without that answer is
// unexpected, and a failed, cancelled, missing or unverifiable database job is never accepted.
function dbGate(selectorResult, selectorRun, dbResult, evidence) {
  if (dbResult === 'success') {
    if (evidence && evidence.ok === true) return { pass: true, reason: evidence.reason };
    return { pass: false, reason: 'the matrix summary is success but the individual job evidence is not: '
      + (evidence && typeof evidence.reason === 'string' ? evidence.reason : 'no evidence') };
  }
  if (dbResult === 'skipped' && selectorResult === 'success' && selectorRun === 'false') {
    return { pass: true, reason: 'the selector succeeded and established a skip-safe change set; the database jobs were skipped on purpose' };
  }
  if (dbResult === 'skipped') {
    return { pass: false, reason: 'the database jobs were skipped without a valid skip decision (selector result '
      + JSON.stringify(String(selectorResult)) + ', answer ' + JSON.stringify(String(selectorRun)) + ')' };
  }
  return { pass: false, reason: 'the database jobs did not all pass (result ' + JSON.stringify(String(dbResult)) + ')' };
}

// Individual database-job evidence (G-CI1R) from the CURRENT workflow run attempt only — never another run, an older
// attempt, a manual dispatch or the matrix summary. Requires: the run's id and current attempt; a complete, bounded,
// paginated job listing; exactly one job record per MariaDB name (and no other "backend-db (" job); each record from
// this run and attempt on the run's head SHA, completed and successful; exactly one successful "Tested tree <sha>"
// step naming the aggregate's own checkout tree; exactly one completed, successful database-suite step. Any API
// failure, malformed or incomplete response, missing, duplicated or mismatched record => not ok.
const DB_SUITE_STEP = 'Backend tests including the database suite';
const JOB_PAGE = 100;
const JOB_PAGES = 5;
async function dbEvidence(api, runId, attempt, tree) {
  const fail = (why) => ({ ok: false, reason: why });
  if (!/^[1-9][0-9]{0,18}$/.test(String(runId || '')) || !/^[1-9][0-9]{0,5}$/.test(String(attempt || ''))) return fail('no valid workflow run id and attempt');
  if (!/^[0-9a-f]{40}$/.test(tree || '')) return fail('the aggregate checkout tree is unknown');
  const id = Number(runId); const at = Number(attempt);
  try {
    const run = await api('/actions/runs/' + id);
    if (!run || run.id !== id || run.run_attempt !== at || !/^[0-9a-f]{40}$/.test(run.head_sha || '')) return fail('the workflow run identity or current attempt does not match');
    const jobs = []; let total = null;
    for (let p = 1; p <= JOB_PAGES; p++) {
      const r = await api('/actions/runs/' + id + '/attempts/' + at + '/jobs?per_page=' + JOB_PAGE + '&page=' + p);
      if (!r || !Array.isArray(r.jobs) || !Number.isInteger(r.total_count) || (total !== null && r.total_count !== total)) return fail('malformed job listing');
      total = r.total_count; jobs.push(...r.jobs);
      if (jobs.length >= total || r.jobs.length < JOB_PAGE) break;
    }
    if (total === null || jobs.length !== total) return fail('incomplete job listing (' + jobs.length + ' of ' + total + ')');
    if (jobs.some((j) => !j || typeof j.name !== 'string')) return fail('malformed job record');
    if (jobs.some((j) => j.name.startsWith('backend-db (') && !DB_JOBS.includes(j.name))) return fail('an unexpected database job name is present');
    for (const name of DB_JOBS) {
      const m = jobs.filter((j) => j.name === name);
      if (m.length !== 1) return fail(name + ': ' + m.length + ' job records in this attempt (exactly 1 required)');
      const j = m[0];
      if (j.run_id !== id || j.run_attempt !== at || j.head_sha !== run.head_sha) return fail(name + ': the record is not from this run attempt');
      if (j.status !== 'completed' || j.conclusion !== 'success') return fail(name + ': ' + String(j.status) + '/' + String(j.conclusion));
      const steps = Array.isArray(j.steps) ? j.steps : [];
      const tt = steps.filter((x) => x && TESTED_TREE_STEP.test(x.name || ''));
      if (tt.length !== 1 || tt[0].name !== 'Tested tree ' + tree || tt[0].conclusion !== 'success') return fail(name + ': its tested tree is not verified as the aggregate checkout tree');
      const suite = steps.filter((x) => x && x.name === DB_SUITE_STEP);
      if (suite.length !== 1 || suite[0].status !== 'completed' || suite[0].conclusion !== 'success') return fail(name + ': the database-suite step did not complete successfully');
    }
    return { ok: true, reason: 'both MariaDB jobs of run ' + id + ' attempt ' + at + ' ran the database suite successfully on tree ' + tree };
  } catch (e) {
    return fail('job evidence unavailable (' + (e && /^GitHub API status \d{3}$/.test(e.message) ? e.message : 'request failed') + ')');
  }
}

// Read-only GitHub REST client for the gate. The token is sent only as a header and never printed; responses are
// never echoed. Base URL: the runner's GITHUB_API_URL (https), or a loopback server in the selftest.
function githubApi(env) {
  const base = env.GITHUB_API_URL || 'https://api.github.com';
  if (!/^https:\/\/[A-Za-z0-9.-]+$/.test(base) && !/^http:\/\/127\.0\.0\.1:[0-9]{2,5}$/.test(base)) return async () => { throw new Error('bad API base'); };
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(env.GITHUB_REPOSITORY || '') || !env.GITHUB_TOKEN) return async () => { throw new Error('no repository or token'); };
  return async (url) => {
    const r = await fetch(base + '/repos/' + env.GITHUB_REPOSITORY + url, { redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { authorization: 'Bearer ' + env.GITHUB_TOKEN, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } });
    if (!r.ok) throw new Error('GitHub API status ' + r.status);
    return r.json();
  };
}
async function testedTree(head, opts) {
  const sha = /^[0-9a-f]{40}$/;
  if (!sha.test(head || '') || !opts.repo || !opts.token) return null;
  let parents, tree;
  try {
    parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', head], { cwd: ROOT, encoding: 'utf8' }).trim().split(' ').slice(1);
    if (parents.length !== 2) return null;
    tree = execFileSync('git', ['rev-parse', head + '^{tree}'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (e) { return null; }
  const api = opts.api || (async (url) => {
    const r = await fetch('https://api.github.com/repos/' + opts.repo + url, { headers: { authorization: 'Bearer ' + opts.token, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' } });
    if (!r.ok) throw new Error('GitHub API ' + r.status);
    return r.json();
  });
  return matchTestedTree(api, opts.workflow, parents[1], tree, opts.dbJobs);
}

async function matchTestedTree(api, workflow, prHead, tree, dbJobs) {
  try {
    const runs = await api('/actions/workflows/' + encodeURIComponent(workflow) + '/runs?event=pull_request&head_sha=' + prHead + '&per_page=20');
    for (const run of (runs.workflow_runs || []).filter((r) => r.head_sha === prHead && r.event === 'pull_request' && r.conclusion === 'success')) {
      const jobs = (await api('/actions/runs/' + run.id + '/jobs?per_page=100')).jobs || [];
      const db = jobs.filter((j) => DB_JOBS.includes(j.name));
      const treeOf = (j) => {
        const s = (j.steps || []).find((x) => TESTED_TREE_STEP.test(x.name || ''));
        return s && s.conclusion === 'success' ? TESTED_TREE_STEP.exec(s.name)[1] : null;
      };
      if (db.length === DB_JOBS.length && DB_JOBS.every((n) => db.filter((j) => j.name === n).length === 1)
        && db.every((j) => j.conclusion === 'success' && treeOf(j) === tree)) {
        return { run: run.id, head: prHead, tree, jobs: db.map((j) => j.name) };
      }
    }
  } catch (e) { return null; }
  return null;
}

function emit(result) {
  const reason = result.reason.replace(/[\r\n]+/g, ' ');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'run=' + result.run + '\nreason=' + reason + '\n');
  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = ['### Database suite: ' + (result.run ? 'RUN' : 'SKIPPED'), '', '- ' + reason, ''];
    for (const [f, v, why] of result.detail.slice(0, 40)) lines.push('- `' + f + '`: ' + v + ' — ' + why);
    if (result.detail.length > 40) lines.push('- … ' + (result.detail.length - 40) + ' more');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
  console.log('ci-select: run=' + result.run + ' — ' + reason);
}

async function selftest() {
  const cases = [
    [[], true], [['README.md'], false], [['docs/STATUS.md', 'css/app.css'], false],
    [['server/src/Api/Router.php'], true], [['server/README.md'], true],
    [['.github/workflows/backend.yml'], true], [['.github/workflows/security.yml'], true] /* names .php */, [['.github/workflows/ci.yml'], false],
    [['.github/workflows/gone.yml'], true], [['tools/ci-select.js'], true],
    [['js/domain/payroll-lifecycle-aggregate.js'], true], [['js/domain/commands.js'], true], [['js/core/request-api.js'], true], [['js/core/authz.js'], true], [['js/core/payroll-api.js'], true],
    [['js/people/overtime.js'], true],              // named by a server file (found by the scan, not by a list)
    [['js/core/constants.js'], true],               // named by a server file
    [['js/ui/navigation.js', 'docs/x.md'], false], [['tools/verify-build.js', 'dist/package-manifest.json'], false],
    [['tools/verify-session-audit-runtime.js'], true], // named by a server file
    [['tools/fixtures/anything.json'], true], [['tools/dev/x.js'], true], [['tools/deployment/x.md'], false],
    [['tools/deployment/kit.ps1'], true], [['.gitattributes'], true], [['composer.json'], true],
    [['README.md', 'server/src/x.php'], true], [['../etc/passwd'], true], [['unknown.file'], true],
    // narrowed classes: anything outside the exact skip-safe shapes runs
    [['dist/package/index.html'], true], [['dist/other/x.json'], true], [['vendor/other/x.js'], true], [['assets/new/x.png'], true],
    [['tam-other.html'], true], [['js/core/x.json'], true], [['css/sub/x.css'], true], [['tools/security/sub/x.js'], true],
  ];
  let total = 0; let bad = 0;
  const expect = (ok, name) => { total++; if (!ok) { bad++; console.error('SELFTEST FAIL: ' + name); } };
  for (const [files, want] of cases) {
    const got = classify(files).run;
    expect(got === want, JSON.stringify(files) + ' run=' + got + ' expected ' + want);
  }
  expect(diffFiles('0'.repeat(40), 'a'.repeat(40)) === null, 'zero base must give no diff');
  expect(diffFiles('not-a-sha', 'a'.repeat(40)) === null, 'bad sha must give no diff');

  // Dependency analysis on disposable repositories: how PHP reaches outside server/.
  const os = require('os');
  const scratch = (filesMap) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-select-'));
    for (const [p, text] of Object.entries(filesMap)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), text); }
    execFileSync('git', ['init', '-q'], { cwd: dir }); execFileSync('git', ['-c', 'core.autocrlf=false', 'add', '-A'], { cwd: dir, stdio: 'ignore' });
    return dir;
  };
  const wfOk = 'jobs:\n  backend-db-mariadb:\n    steps:\n      - run: php server/tests/run.php --require-db\n'
    + '  backend-db:\n    steps:\n      - run: node tools/ci-select.js --gate\n';
  const throwsOn = (dir, files) => { try { classify(files, dir); return false; } catch (e) { return true; } };
  const dirs = [];
  try {
    let d = scratch({ 'server/tests/Unit/T.php': "<?php $s = file_get_contents(dirname(__DIR__, 3) . '/js/a/b.js');", '.github/workflows/backend.yml': wfOk });
    dirs.push(d);
    expect(classify(['js/a/b.js'], d).run === true, 'a file PHP reads through a root-reaching literal runs');
    expect(classify(['js/a/c.js'], d).run === false, 'a sibling PHP never names is skip-safe');
    d = scratch({ 'server/tests/Unit/T.php': '<?php $s = file_get_contents(dirname(__DIR__, 3) . $name);', '.github/workflows/backend.yml': wfOk });
    dirs.push(d);
    expect(throwsOn(d, ['js/a/c.js']), 'a computed root-reaching path refuses to classify (=> RUN)');
    d = scratch({ 'server/tests/Unit/T.php': "<?php $s = file_get_contents(dirname(__DIR__, 2) . $name);", '.github/workflows/backend.yml': wfOk });
    dirs.push(d);
    expect(classify(['js/a/c.js'], d).run === false, 'a computed path that stays inside server/ is fine');
    d = scratch({ 'server/src/L.php': "<?php $p = $root . '/js/' . $n;", '.github/workflows/backend.yml': wfOk });
    dirs.push(d);
    expect(classify(['js/a/c.js'], d).run === true, 'a bare directory literal makes the whole directory a dependency');
    d = scratch({ 'server/src/L.php': '<?php', '.github/workflows/backend.yml': wfOk.replace('--require-db\n', '--require-db\n      - run: node tools/x.js\n') });
    dirs.push(d);
    expect(throwsOn(d, ['js/a/c.js']), 'the database job running Node refuses to classify (=> RUN)');
    d = scratch({ 'server/src/L.php': '<?php', '.github/workflows/backend.yml': wfOk });
    dirs.push(d);
    expect(classify(['js/a/c.js'], d).run === false, 'the aggregate job running Node (the gate) is not database-job code');
    d = scratch({ 'server/src/L.php': '<?php', '.github/workflows/backend.yml': 'jobs:\n  backend-db:\n    steps:\n      - run: php server/tests/run.php\n' });
    dirs.push(d);
    expect(throwsOn(d, ['js/a/c.js']), 'no database matrix job in backend.yml refuses to classify (=> RUN)');
  } finally {
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  }

  // Duplicate-run detection: only an exact, recorded, successful tested tree on every database job counts.
  const T = 'a'.repeat(40); const H = 'b'.repeat(40);
  const job = (name, tree, conclusion = 'success', stepConclusion = 'success') => ({ name, conclusion,
    steps: tree ? [{ name: 'Tested tree ' + tree, conclusion: stepConclusion }] : [] });
  const api = (runs, jobs) => async (url) => {
    if (url === 'THROW') throw new Error('x');
    if (/\/runs\?/.test(url)) return { workflow_runs: runs };
    return { jobs };
  };
  const okRun = [{ id: 1, head_sha: H, event: 'pull_request', conclusion: 'success' }];
  const both = [job(DB_JOBS[0], T), job(DB_JOBS[1], T), job('backend-verify', null)];
  expect(!!(await matchTestedTree(api(okRun, both), 'backend.yml', H, T, 2)), 'both jobs tested the pushed tree => duplicate');
  expect(await matchTestedTree(api(okRun, both), 'backend.yml', H, 'c'.repeat(40), 2) === null, 'a different tree => RUN');
  expect(await matchTestedTree(api(okRun, [job(DB_JOBS[0], T), job(DB_JOBS[1], null)]), 'backend.yml', H, T, 2) === null, 'an unrecorded tree => RUN');
  expect(await matchTestedTree(api(okRun, [job(DB_JOBS[0], T), job(DB_JOBS[1], T, 'skipped')]), 'backend.yml', H, T, 2) === null, 'a skipped database job => RUN');
  expect(await matchTestedTree(api(okRun, [job(DB_JOBS[0], T), job(DB_JOBS[1], T, 'success', 'failure')]), 'backend.yml', H, T, 2) === null, 'a failed tree check => RUN');
  expect(await matchTestedTree(api(okRun, [job(DB_JOBS[0], T)]), 'backend.yml', H, T, 2) === null, 'only one MariaDB job => RUN');
  expect(await matchTestedTree(api([{ ...okRun[0], conclusion: 'failure' }], both), 'backend.yml', H, T, 2) === null, 'a failed run => RUN');
  expect(await matchTestedTree(api([{ ...okRun[0], head_sha: 'c'.repeat(40) }], both), 'backend.yml', H, T, 2) === null, 'a run for another head => RUN');
  expect(await matchTestedTree(async () => { throw new Error('API down'); }, 'backend.yml', H, T, 2) === null, 'an API failure => RUN');
  const agg = job('backend-db', null);
  expect(!!(await matchTestedTree(api(okRun, both.concat([agg])), 'backend.yml', H, T, 2)), 'the aggregate backend-db job beside both database jobs is ignored (not evidence) => duplicate');
  expect(await matchTestedTree(api(okRun, [job(DB_JOBS[0], T), { ...agg, steps: [{ name: 'Tested tree ' + T, conclusion: 'success' }] }]), 'backend.yml', H, T, 2) === null, 'the aggregate cannot stand in for a missing MariaDB job => RUN');
  expect(await matchTestedTree(api(okRun, [job('backend-db', T), job('backend-db (MariaDB 11.8.9)', T)]), 'backend.yml', H, T, 2) === null, 'a run with the pre-G-CI1 job names => RUN (fresh database run)');
  expect(await matchTestedTree(api(okRun, [job(DB_JOBS[0], T), job(DB_JOBS[0], T), job(DB_JOBS[1], T)]), 'backend.yml', H, T, 2) === null, 'a duplicated database job name => RUN');
  expect(await matchTestedTree(api([{ ...okRun[0], event: 'workflow_dispatch' }], both), 'backend.yml', H, T, 2) === null, 'manual-dispatch evidence is not reused => RUN');

  // Required-check decision (the same function the workflow's backend-db job runs through --gate).
  const G = [
    ['docs-only: selector success, run=false, database skipped', 'success', 'false', 'skipped', true],
    ['backend change: both MariaDB jobs passed', 'success', 'true', 'success', true],
    ['MariaDB 10.11 failed (combined result failure)', 'success', 'true', 'failure', false],
    ['MariaDB 11.8 failed (combined result failure)', 'success', 'true', 'failure', false],
    ['database jobs cancelled', 'success', 'true', 'cancelled', false],
    ['selector failed before any output, database skipped', 'failure', '', 'skipped', false],
    ['selector emitted false then failed, database skipped', 'failure', 'false', 'skipped', false],
    ['selector cancelled, database skipped', 'cancelled', 'false', 'skipped', false],
    ['selector failed, database then ran and passed', 'failure', '', 'success', true],
    ['missing selector answer, database skipped', 'success', '', 'skipped', false],
    ['malformed selector answer, database skipped', 'success', 'False', 'skipped', false],
    ['selector answered true but database skipped (unexpected)', 'success', 'true', 'skipped', false],
    ['unknown database result', 'success', 'true', '', false],
    ['undefined inputs', undefined, undefined, undefined, false],
  ];
  const EV_OK = { ok: true, reason: 'fixture evidence' };
  for (const [name, sr, run, db, want] of G) expect(dbGate(sr, run, db, db === 'success' ? EV_OK : null).pass === want, 'gate: ' + name + ' => ' + (want ? 'PASS' : 'FAIL'));
  expect(!dbGate('success', 'true', 'success', null).pass, 'gate: matrix summary success without individual evidence => FAIL');
  expect(!dbGate('success', 'true', 'success', { ok: false, reason: 'x' }).pass, 'gate: matrix summary success with failed evidence => FAIL');
  expect(!dbGate('success', 'true', 'success', { ok: 'true', reason: 'x' }).pass, 'gate: evidence that is not exactly ok:true => FAIL');

  // Individual job evidence (G-CI1R): disposable fixtures of the current run attempt's job listing.
  const RID = 4242; const AT = 2; const TR = 'd'.repeat(40); const HS = 'e'.repeat(40);
  const dbj = (name, o = {}) => ({ name, run_id: RID, run_attempt: AT, head_sha: HS, status: 'completed', conclusion: 'success',
    steps: [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'success' }], ...o });
  const other = (name) => ({ name, run_id: RID, run_attempt: AT, head_sha: HS, status: 'completed', conclusion: 'success', steps: [] });
  const pad = (n) => Array.from({ length: n }, (_, i) => other('other ' + i));
  const okJobs = () => [other('changes'), other('backend-verify'), dbj(DB_JOBS[0]), dbj(DB_JOBS[1]), other('backend-db')];
  const runApi = (jobs, o = {}) => async (url) => {
    if (o.throwRun && url === '/actions/runs/' + RID) throw new Error('GitHub API status 502');
    if (o.throwAt && url.includes(o.throwAt)) throw new Error('GitHub API status 502');
    if (url === '/actions/runs/' + RID) return o.run || { id: RID, run_attempt: AT, head_sha: HS };
    const m = /\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs\?per_page=(\d+)&page=(\d+)$/.exec(url);
    if (!m || Number(m[1]) !== RID || Number(m[2]) !== AT) throw new Error('GitHub API status 404');
    if (o.listing) return o.listing(Number(m[4]));
    const per = o.per || Number(m[3]); const page = Number(m[4]);
    return { total_count: o.total !== undefined ? o.total : jobs.length, jobs: jobs.slice((page - 1) * per, page * per) };
  };
  const ev = (jobs, o, runId = RID, at = AT, tree = TR) => dbEvidence(runApi(jobs, o), runId, at, tree);
  const swap = (i, j) => { const x = okJobs(); x[i] = j; return x; };
  const step = (name, steps) => dbj(name, { steps });
  const E = [
    ['both individual jobs executed successfully', okJobs(), {}, true],
    ['10.11 job cancelled', swap(2, dbj(DB_JOBS[0], { conclusion: 'cancelled' })), {}, false],
    ['11.8 job cancelled', swap(3, dbj(DB_JOBS[1], { conclusion: 'cancelled' })), {}, false],
    ['10.11 job missing', okJobs().filter((j) => j.name !== DB_JOBS[0]), {}, false],
    ['11.8 job missing', okJobs().filter((j) => j.name !== DB_JOBS[1]), {}, false],
    ['10.11 job failed', swap(2, dbj(DB_JOBS[0], { conclusion: 'failure' })), {}, false],
    ['11.8 job skipped', swap(3, dbj(DB_JOBS[1], { conclusion: 'skipped' })), {}, false],
    ['11.8 job still in progress', swap(3, dbj(DB_JOBS[1], { status: 'in_progress', conclusion: null })), {}, false],
    ['duplicate 10.11 job record', okJobs().concat([dbj(DB_JOBS[0])]), {}, false],
    ['an unexpected extra database job name', okJobs().concat([dbj('backend-db (MariaDB 11.4.0)')]), {}, false],
    ['a job record from another run', swap(2, dbj(DB_JOBS[0], { run_id: RID + 1 })), {}, false],
    ['a job record from an older attempt (partial rerun carry-over)', swap(3, dbj(DB_JOBS[1], { run_attempt: AT - 1 })), {}, false],
    ['a job record on another head SHA', swap(2, dbj(DB_JOBS[0], { head_sha: 'f'.repeat(40) })), {}, false],
    ['the run reports a newer attempt (stale attempt)', okJobs(), { run: { id: RID, run_attempt: AT + 1, head_sha: HS } }, false],
    ['the run id in the response does not match', okJobs(), { run: { id: RID + 1, run_attempt: AT, head_sha: HS } }, false],
    ['a mismatched tested tree', swap(3, step(DB_JOBS[1], [{ name: 'Tested tree ' + 'c'.repeat(40), status: 'completed', conclusion: 'success' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'success' }])), {}, false],
    ['an unrecorded tested tree', swap(2, step(DB_JOBS[0], [{ name: 'Tested tree unrecorded', status: 'completed', conclusion: 'success' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'success' }])), {}, false],
    ['a failed tested-tree step', swap(2, step(DB_JOBS[0], [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'failure' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'success' }])), {}, false],
    ['two tested-tree steps', swap(2, step(DB_JOBS[0], [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }, { name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'success' }])), {}, false],
    ['a missing database-suite step', swap(3, step(DB_JOBS[1], [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }])), {}, false],
    ['a skipped database-suite step', swap(3, step(DB_JOBS[1], [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'skipped' }])), {}, false],
    ['a failed database-suite step', swap(2, step(DB_JOBS[0], [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'failure' }])), {}, false],
    ['steps absent from the record', swap(2, dbj(DB_JOBS[0], { steps: undefined })), {}, false],
    ['an API failure on the run', okJobs(), { throwRun: true }, false],
    ['an API failure on the job listing', okJobs(), { throwAt: '/jobs?' }, false],
    ['an incomplete listing (total larger than returned)', okJobs(), { total: 9 }, false],
    ['a malformed listing (no jobs array)', okJobs(), { listing: () => ({ total_count: 5 }) }, false],
    ['a malformed job record', okJobs().concat([null]), {}, false],
    ['a listing whose total changes between pages', pad(100).concat(okJobs()), { listing: (p) => ({ total_count: p === 1 ? 200 : 105, jobs: pad(100).concat(okJobs()).slice((p - 1) * 100, p * 100) }) }, false],
    ['a paginated listing (105 jobs, 2 pages) is read completely', pad(100).concat(okJobs()), {}, true],
    ['a short page while the total says more is incomplete', okJobs(), { per: 2 }, false],
    ['a listing past the page bound (more than 500 jobs) is incomplete', pad(500).concat(okJobs()), {}, false],
  ];
  for (const [name, jobs, o, want] of E) expect((await ev(jobs, o)).ok === want, 'evidence: ' + name + ' => ' + (want ? 'ok' : 'not ok'));
  expect(/database-suite step/.test((await ev(swap(3, step(DB_JOBS[1], [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }])), {})).reason), 'evidence: a missing database-suite step is reported as such (not as a crash)');
  expect(!(await ev(okJobs(), {}, RID, AT, 'c'.repeat(40))).ok, 'evidence: the aggregate checkout tree differs from the tested tree => not ok');
  expect(!(await ev(okJobs(), {}, RID, AT, null)).ok, 'evidence: an unknown aggregate tree => not ok');
  expect(!(await ev(okJobs(), {}, '', AT)).ok && !(await ev(okJobs(), {}, RID, '0')).ok && !(await ev(okJobs(), {}, 'x1', AT)).ok, 'evidence: a missing or invalid run id / attempt => not ok');
  expect(!(await ev(okJobs(), {}, RID + 1, AT)).ok, 'evidence: another workflow run (identity from a different run id) => not ok');
  expect(!(await ev(okJobs(), {}, RID, AT + 1)).ok, 'evidence: a stale attempt number => not ok');
  expect(await githubApi({ GITHUB_API_URL: 'http://example.invalid', GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 't' })('/x').then(() => '', (e) => e.message) === 'bad API base', 'evidence: a non-https, non-loopback API base is refused before any request');
  expect(!(await dbEvidence(githubApi({ GITHUB_REPOSITORY: 'o/r' }), RID, AT, TR)).ok, 'evidence: no token => not ok (no request made)');

  // The workflow step's exact command against a loopback API: its exit code is the required check's conclusion.
  const http = require('http');
  const headTree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: ROOT, encoding: 'utf8' }).trim();
  let served = okJobs();
  const fixTree = (jobs) => JSON.parse(JSON.stringify(jobs).split(TR).join(headTree));
  const srv = http.createServer((req, res) => {
    const auth = req.headers.authorization === 'Bearer selftest-token';
    const u = req.url.replace(/^\/repos\/o\/r/, '');
    runApi(fixTree(served), {})(u).then((b) => { res.writeHead(auth ? 200 : 401, { 'content-type': 'application/json' }); res.end(JSON.stringify(auth ? b : {})); },
      () => { res.writeHead(404); res.end('{}'); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const cli = (extra) => new Promise((resolve) => {
    const env = { ...process.env, GITHUB_API_URL: 'http://127.0.0.1:' + srv.address().port, GITHUB_REPOSITORY: 'o/r', GITHUB_TOKEN: 'selftest-token',
      GITHUB_RUN_ID: String(RID), GITHUB_RUN_ATTEMPT: String(AT), ...extra };
    delete env.GITHUB_STEP_SUMMARY; delete env.GITHUB_ACTIONS;
    const c = require('child_process').spawn(process.execPath, [__filename, '--gate'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('close', (code) => resolve({ code, out }));
  });
  try {
    const C = [
      ['both individual jobs verified', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'true', DB_RESULT: 'success' }, okJobs(), 0],
      ['failed selector, then both database jobs verified', { SELECTOR_RESULT: 'failure', SELECTOR_RUN: '', DB_RESULT: 'success' }, okJobs(), 0],
      ['valid intentional skip (no API needed)', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'false', DB_RESULT: 'skipped' }, [], 0],
      ['summary success, one job cancelled', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'true', DB_RESULT: 'success' }, swap(3, dbj(DB_JOBS[1], { conclusion: 'cancelled' })), 1],
      ['summary success, one job missing', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'true', DB_RESULT: 'success' }, okJobs().filter((j) => j.name !== DB_JOBS[0]), 1],
      ['summary success, suite step skipped', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'true', DB_RESULT: 'success' }, swap(3, step(DB_JOBS[1], [{ name: 'Tested tree ' + TR, status: 'completed', conclusion: 'success' }, { name: DB_SUITE_STEP, status: 'completed', conclusion: 'skipped' }])), 1],
      ['summary success, wrong run attempt', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'true', DB_RESULT: 'success', GITHUB_RUN_ATTEMPT: '3' }, okJobs(), 1],
      ['summary success, API refuses the token', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'true', DB_RESULT: 'success', GITHUB_TOKEN: 'wrong' }, okJobs(), 1],
      ['summary failure', { SELECTOR_RESULT: 'success', SELECTOR_RUN: 'true', DB_RESULT: 'failure' }, okJobs(), 1],
      ['selector emitted false then failed', { SELECTOR_RESULT: 'failure', SELECTOR_RUN: 'false', DB_RESULT: 'skipped' }, [], 1],
    ];
    for (const [name, env, jobs, want] of C) {
      served = jobs; const r = await cli(env);
      expect(r.code === want && !/selftest-token|wrong/.test(r.out), 'gate command (node tools/ci-select.js --gate): ' + name + ' => exit ' + want + ', got ' + r.code);
    }
  } finally { srv.close(); }
  console.log('ci-select selftest: ' + (total - bad) + '/' + total + ' passed');
  return bad ? 1 : 0;
}

async function gateMain() {
  const env = process.env;
  let evidence = null;
  if (env.DB_RESULT === 'success') {
    let tree = null;
    try { tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch (e) { tree = null; }
    evidence = await dbEvidence(githubApi(env), env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, tree);
  }
  const r = dbGate(env.SELECTOR_RESULT, env.SELECTOR_RUN, env.DB_RESULT, evidence);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### backend-db: ' + (r.pass ? 'PASS' : 'FAIL') + '\n\n- ' + r.reason + '\n');
  console.log('ci-select gate: ' + (r.pass ? 'PASS' : 'FAIL') + ' — ' + r.reason);
  if (!r.pass && process.env.GITHUB_ACTIONS) console.log('::error::backend-db: ' + r.reason);
  return r.pass ? 0 : 1;
}

async function main(argv) {
  if (argv.includes('--selftest')) return selftest();
  if (argv.includes('--gate')) return gateMain();
  const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  const mode = argv.includes('--push') ? 'push' : 'pull_request';
  let files = null;
  const fi = argv.indexOf('--files');
  if (fi >= 0) files = argv.slice(fi + 1);
  else files = diffFiles(arg('--base'), arg('--head'), mode);
  let result;
  try { result = classify(files); } catch (e) {
    result = { run: true, reason: 'selector error (' + e.message + ') — running by default', detail: [] };
  }
  if (result.run && mode === 'push') {
    const t = await testedTree(arg('--head'), { repo: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN, workflow: 'backend.yml', dbJobs: 2 });
    if (t) {
      result = { run: false, reason: 'duplicate run: pushed tree ' + t.tree.slice(0, 12) + ' is the tree PR head ' + t.head.slice(0, 12) + ' was tested on'
        + ', whose run ' + t.run + ' passed every database job (' + t.jobs.join(', ') + ')', detail: result.detail };
    }
  }
  emit(result);
  return 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { console.error('ci-select: ' + e.message); process.exitCode = 1; });
module.exports = { classify, backendDependencies, diffFiles, testedTree, matchTestedTree, dbGate, dbEvidence, githubApi, DB_SUITE_STEP, DB_JOBS, DB_MATRIX_JOB, ALWAYS_RUN, SKIP_SAFE };
