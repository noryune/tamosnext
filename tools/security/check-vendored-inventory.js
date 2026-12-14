'use strict';
/*
 * check-vendored-inventory.js — R-2 vendored dependency inventory guard (offline).
 * ----------------------------------------------------------------------------------
 * Dependabot cannot see vendored files, so tools/security/vendored-inventory.json is the single record of every
 * third-party file under vendor/ and assets/fonts/. This guard, run by tools/verify-build.js, proves that:
 *   - every vendored file is listed, and every listed file exists with exactly the recorded SHA-256;
 *   - every entry names a licence and an upstream, and every open advisory records its reachability per
 *     distribution, an interim control and a planned fix (an open advisory is never silently accepted);
 *   - SheetJS stays unreachable in the SESSION package: no shipped SESSION module references XLSX or a
 *     browser file-reading surface (file input, FileReader, file picker, drop/paste of files).
 * It makes no network request; tools/security/watchlist-check.js does the online advisory comparison.
 *
 * The reachability guard is a conservative source-pattern check over each shipped file's ORIGINAL text — nothing
 * (comments, script elements) is stripped first, so a pattern anywhere in the file counts. It is not a complete HTML
 * or JavaScript reachability analysis.
 *
 * Usage:  node tools/security/check-vendored-inventory.js      (standalone; non-zero on any failure)
 *         node tools/security/check-vendored-inventory.js --selftest   (reachability-guard regression fixtures)
 *         require('./security/check-vendored-inventory.js').verify(root, check)   (from verify-build)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VENDORED_ROOTS = ['vendor', path.join('assets', 'fonts')];
const SESSION_FILE_SURFACE = [
  [/\bXLSX\b/, 'references XLSX'],
  [/type\s*=\s*["']?file\b/i, 'renders a file input'],
  [/\bFileReader\b/, 'uses FileReader'],
  [/\bshowOpenFilePicker\b/, 'uses the file picker API'],
  [/\.readAsArrayBuffer\b|\.readAsBinaryString\b/, 'reads a file'],
  [/dataTransfer\s*\.\s*files|clipboardData\s*\.\s*files/, 'reads dropped or pasted files'],
];

function walk(root, rel) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((d) => {
    const r = path.join(rel, d.name);
    return d.isDirectory() ? walk(root, r) : [r.split(path.sep).join('/')];
  });
}

function verify(root, check) {
  const inv = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'security', 'vendored-inventory.json'), 'utf8'));
  check(inv.format === 'tamos-vendored-inventory/1' && Array.isArray(inv.entries) && inv.entries.length > 0,
    'R-2: vendored inventory is well-formed');
  check(/^\d{4}-\d{2}-\d{2}$/.test(inv.reviewed || '') && /^\d{4}-\d{2}-\d{2}$/.test(inv.nextReview || '')
    && inv.nextReview > inv.reviewed, 'R-2: vendored inventory records a review date and a later next-review date');
  const listed = new Map();
  for (const e of inv.entries) {
    check(typeof e.licence === 'string' && e.licence.length > 0 && typeof e.upstream === 'string' && e.upstream.length > 0,
      `R-2: inventory entry ${e.id} names a licence and an upstream`);
    for (const f of e.files || []) {
      check(!listed.has(f.path), `R-2: ${f.path} is listed once`);
      listed.set(f.path, f.sha256);
    }
    for (const a of e.advisories || []) {
      if (a.status !== 'open') continue;
      check(a.reachability && typeof a.reachability.SESSION === 'string' && typeof a.reachability.LOCAL === 'string'
        && typeof a.interimControl === 'string' && typeof a.plannedFix === 'string',
        `R-2: open advisory ${a.id} (${e.id}) records reachability per distribution, an interim control and a planned fix`);
    }
  }
  const present = VENDORED_ROOTS.flatMap((r) => walk(root, r));
  const unlisted = present.filter((p) => !listed.has(p));
  check(unlisted.length === 0, 'R-2: every vendored file is in the inventory'
    + (unlisted.length ? ' (unlisted: ' + unlisted.join(', ') + ')' : ''));
  const bad = [];
  for (const [p, sha] of listed) {
    const abs = path.join(root, p);
    if (!fs.existsSync(abs)) { bad.push(p + ' missing'); continue; }
    const got = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    if (got !== sha) bad.push(p + ' digest ' + got.slice(0, 12));
  }
  check(bad.length === 0, 'R-2: every inventoried vendored file exists with its recorded SHA-256'
    + (bad.length ? ' (' + bad.join('; ') + ')' : ''));
  // SheetJS reachability guard: the shipped SESSION package must not gain a path to XLSX.read.
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'dist', 'package-manifest.json'), 'utf8'));
  const shipped = manifest.files.map((f) => (typeof f === 'string' ? f : f.path))
    .filter((p) => /\.(js|html)$/.test(p) && !p.startsWith('vendor/'));
  const hits = [];
  for (const p of shipped) {
    const src = fs.readFileSync(path.join(root, p), 'utf8'); // original text: no comment or script stripping (G-M2A)
    for (const [re, what] of SESSION_FILE_SURFACE) if (re.test(src)) hits.push(p + ' ' + what);
  }
  check(shipped.length > 0 && hits.length === 0,
    'R-2: SheetJS stays unreachable in the SESSION package (no shipped module references XLSX or reads a user file)'
    + (hits.length ? ' (' + hits.join('; ') + ')' : ''));
}

// Regression fixtures for the reachability guard, run through verify() itself on a disposable root: the real
// tools/security/vendored-inventory.json plus a package manifest listing only the fixture files.
function selftest() {
  const os = require('os');
  const LABEL = 'R-2: SheetJS stays unreachable';
  const repo = path.resolve(__dirname, '..', '..');
  let total = 0; let bad = 0;
  const reachOk = (files) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tamos-vinv-'));
    try {
      fs.mkdirSync(path.join(root, 'tools', 'security'), { recursive: true });
      fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
      fs.copyFileSync(path.join(repo, 'tools', 'security', 'vendored-inventory.json'), path.join(root, 'tools', 'security', 'vendored-inventory.json'));
      for (const [p, body] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
        fs.writeFileSync(path.join(root, p), body);
      }
      fs.writeFileSync(path.join(root, 'dist', 'package-manifest.json'), JSON.stringify({ files: Object.keys(files).map((p) => ({ path: p })) }));
      let result = null;
      verify(root, (ok, label) => { if (label.startsWith(LABEL)) result = ok; });
      return result;
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  };
  const expect = (cond, name) => { total++; if (!cond) { bad++; console.log('SELFTEST FAIL: ' + name); } };
  const html = (body) => ({ 'index.html': '<!DOCTYPE html><html><head><title>t</title></head><body>' + body + '</body></html>', 'js/app.js': 'var a = 1;\n' });
  const sheet = '<script src="vendor/sheetjs/xlsx.full.min.js" integrity="sha512-x"></script>';

  // 1. The current shipped SESSION package passes on its original text.
  const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'dist', 'package-manifest.json'), 'utf8'));
  const real = {};
  for (const f of manifest.files) {
    const p = typeof f === 'string' ? f : f.path;
    if (/\.(js|html)$/.test(p) && !p.startsWith('vendor/')) real[p] = fs.readFileSync(path.join(repo, p), 'utf8');
  }
  expect(Object.keys(real).length > 0 && reachOk(real) === true, 'the current ' + Object.keys(real).length + ' shipped SESSION files pass unchanged');
  expect(reachOk(html('<p>plain</p>' + sheet)) === true, 'a clean page that loads the SheetJS script element itself passes (the tag names no surface)');

  // 2. A forbidden reference inside an HTML comment is detected.
  expect(reachOk(html('<!-- XLSX.read(data) -->')) === false, 'XLSX inside an HTML comment is detected');
  expect(reachOk(html('<!-- <input type="file"> -->')) === false, 'a file input inside an HTML comment is detected');
  expect(reachOk(html('<!--\nvar r = new FileReader();\n-->')) === false, 'FileReader inside a multi-line comment is detected');

  // 3. Crafted nested or split comments cannot conceal a reference.
  expect(reachOk(html('<!-- a <!-- b --> XLSX.read(x) -->')) === false, 'a nested comment does not conceal XLSX');
  expect(reachOk(html('<!-- --><!-- showOpenFilePicker() -->')) === false, 'adjacent comments do not conceal showOpenFilePicker');
  expect(reachOk(html('<!--<!-- -->-->e.dataTransfer.files')) === false, 'a split comment does not conceal dataTransfer.files');
  expect(reachOk(html('<!--- r.readAsArrayBuffer(f) --->')) === false, 'an extra-dash comment does not conceal readAsArrayBuffer');

  // 4. Script-element handling cannot remove an otherwise detectable reference.
  expect(reachOk(html('<script src="vendor/sheetjs/xlsx.full.min.js" onload="XLSX.read(f)"></script>')) === false, 'XLSX in an attribute of the SheetJS script element is detected');
  expect(reachOk(html('<script src="vendor/sheetjs/a.js" data-x="new FileReader()"></script>')) === false, 'FileReader in an attribute of a SheetJS script element is detected');
  expect(reachOk(html('<script src="vendor/sheetjs/a.js" data-t="type=file"></script>')) === false, 'a file-input marker in a SheetJS script element is detected');

  // 5. Every existing pattern still detects, in a shipped JS module.
  for (const [code, what] of [['XLSX.utils.book_new()', 'XLSX'], ['el.innerHTML = \'<input type=file>\'', 'file input'], ['new FileReader()', 'FileReader'],
    ['await window.showOpenFilePicker()', 'file picker'], ['r.readAsBinaryString(f)', 'readAsBinaryString'], ['e.clipboardData . files', 'pasted files']]) {
    expect(reachOk({ 'index.html': '<p></p>', 'js/m.js': code + ';\n' }) === false, 'the ' + what + ' pattern detects in a shipped module');
  }
  expect(reachOk({ 'index.html': '<p></p>', 'js/m.js': 'var xlsxName = "report.xlsx";\n' }) === true, 'lowercase xlsx text matches no policy pattern (unchanged scope)');
  console.log('check-vendored-inventory selftest: ' + (total - bad) + '/' + total + ' passed');
  return bad ? 1 : 0;
}

module.exports = { verify, selftest };

if (require.main === module && process.argv.includes('--selftest')) {
  process.exitCode = selftest();
} else if (require.main === module) {
  let failed = 0;
  verify(path.resolve(__dirname, '..', '..'), (ok, label) => {
    console.log((ok ? '  [PASS] ' : '  [FAIL] ') + label);
    if (!ok) failed++;
  });
  if (failed) { console.error(`check-vendored-inventory: ${failed} failure(s)`); process.exit(1); }
  console.log('check-vendored-inventory: OK');
}
