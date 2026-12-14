#!/usr/bin/env node
/*
 * stage-rc.js — TAM OS NEXT release-candidate staging directory (Owner GO 2026-12-01, item 9)
 * ------------------------------------------------------------------------------------------
 * Assembles the file-based deployment candidate the Owner uploads with WinSCP. It reuses the
 * accepted Office LAN handover layout (TAM-OS-NEXT-OFFICE-LAN.zip, e8980324…): app/public_html is
 * the ONLY web-served directory; app/src, app/bin, app/migrations are private siblings of it.
 *
 *   node tools/deployment/stage-rc.js <output dir> <office-lan zip extract dir>
 *
 * Sources, nothing else:
 *   app/public_html            dist/package/ (run tools/build-package.js first) + the API gateway
 *                              (server/public/api) + the document-root .htaccess rendered by
 *                              tools/hostinger-htaccess.js --production (static header contract)
 *   app/src, app/bin, app/migrations   server/ in this checkout (byte-identical copies)
 *   templates/                 the accepted kit's config-examples and sql-examples, with the lab names
 *                              made neutral (tamos_lan -> tamos, /srv/tamos-lan -> /srv/tamos, LAN_* ->
 *                              SERVER_*); placeholders only, never a value; plus
 *                              tools/deployment/sql/05-bootstrap-recovery-grants.sql (HIGH-01)
 *   PANDUAN-INSTALASI.md, BACKUP.md   tools/deployment/ (the guide) and the kit (backup procedure)
 * Then writes INVENTORY.md, MANIFEST.json (path, bytes, sha256, zone) and SHA256SUMS.txt.
 * Deterministic: the same inputs give byte-identical output (no timestamps, sorted listings).
 * Refuses to write into a non-empty directory. Never touches a server.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const [out, kit] = process.argv.slice(2).map((p) => p && path.resolve(p));
if(!out || !kit) { console.error('usage: node tools/deployment/stage-rc.js <output dir> <office-lan extract dir>'); process.exit(2); }
if(fs.existsSync(out) && fs.readdirSync(out).length) throw new Error('output directory is not empty: ' + out);
if(!fs.existsSync(path.join(kit, 'config-examples')) || !fs.existsSync(path.join(kit, 'sql-examples'))) throw new Error('not an Office LAN kit extract: ' + kit);
const pkgDir = path.join(ROOT, 'dist', 'package');
const manifestPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'package-manifest.json'), 'utf8'));

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const files = new Map();   // rel -> Buffer
const put = (rel, data) => { if(files.has(rel)) throw new Error('duplicate ' + rel); files.set(rel, Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')); };
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if(e.isSymbolicLink()) throw new Error('symbolic link refused: ' + p);
  return e.isDirectory() ? walk(p) : [p];
});
const copyTree = (src, dst, filter) => walk(src).sort().forEach((p) => {
  const rel = path.relative(src, p).split(path.sep).join('/');
  if(filter && !filter(rel)) return;
  put(dst + '/' + rel, fs.readFileSync(p));
});

// 1. Public web root: the built package, exactly as its manifest records it.
const pkgFiles = walk(pkgDir).map((p) => path.relative(pkgDir, p).split(path.sep).join('/')).sort();
const recorded = manifestPkg.files.map((f) => f.path).sort();
if(JSON.stringify(pkgFiles) !== JSON.stringify(recorded)) throw new Error('dist/package does not match dist/package-manifest.json — run node tools/build-package.js');
manifestPkg.files.forEach((f) => { const b = fs.readFileSync(path.join(pkgDir, f.path)); if(sha(b) !== f.sha256) throw new Error('package file changed since the build: ' + f.path); });
copyTree(pkgDir, 'app/public_html');
put('app/public_html/.htaccess', execFileSync(process.execPath, [path.join(ROOT, 'tools', 'hostinger-htaccess.js'), '--production']));
copyTree(path.join(ROOT, 'server', 'public', 'api'), 'app/public_html/api');

// 2. Private application: PHP source, operator CLIs, migrations 0001-0042.
copyTree(path.join(ROOT, 'server', 'src'), 'app/src');
copyTree(path.join(ROOT, 'server', 'bin'), 'app/bin');
copyTree(path.join(ROOT, 'server', 'migrations'), 'app/migrations', (rel) => /^\d{4}_[a-z0-9_]+\.sql$/.test(rel));
// Defence in depth: if a private folder is ever uploaded inside the document root by mistake,
// Apache/LiteSpeed refuses to serve it. (Outside the document root these files do nothing.)
const DENY = '# TAM OS: private application files. This folder must stay OUTSIDE public_html.\nRequire all denied\n';
// No deny file in app/migrations: MigrationSet::load fails closed (migrations_invalid) on any file that is not NNNN_name.sql.
['src', 'bin', 'config'].forEach((d) => put('app/' + d + '/.htaccess', DENY));
put('app/config/README.txt', 'Private configuration folder (outside public_html).\n'
  + 'Create config.local.php here from templates/config/web.php.example (see PANDUAN-INSTALASI.md, Langkah 4).\n'
  + 'This folder is never overwritten by an update upload.\n');

// 3. Sanitized templates from the accepted kit, lab names made neutral.
const neutral = (t) => t
  .replace(/sql-examples\/01-create-lab\.sql/g, 'templates/sql/01-create-database-and-accounts.sql')
  .replace(/sql-examples\/02-lab-table-grants\.sql/g, 'templates/sql/02-table-grants.sql')
  .replace(/sql-examples\/03-create-restore\.sql/g, 'templates/sql/03-create-restore-check.sql')
  .replace(/(sql-examples\/)?04-restore-table-grants\.sql/g, 'templates/sql/04-restore-check-grants.sql')
  .replace(/sql-examples\//g, 'templates/sql/').replace(/config-examples\//g, 'templates/config/').replace(/\bconfig-examples\b/g, 'templates/config')
  .replace(/\/etc\/tamos-lan\/web\/config\.local\.php/g, '/srv/tamos/app/config/config.local.php')
  .replace(/tamos_lan_restore/g, 'tamos_restore_check')
  .replace(/tamos_lan/g, 'tamos')
  .replace(/\/srv\/tamos-lan-copy/g, '/srv/tamos-copy')
  .replace(/\/srv\/tamos-lan/g, '/srv/tamos')
  .replace(/\/etc\/tamos-lan/g, '/etc/tamos')
  .replace(/tamos-lan\.sock/g, 'tamos.sock')
  .replace(/\[tamos-lan\]/g, '[tamos]')
  .replace(/LAN_IPV4/g, 'SERVER_IPV4').replace(/LAN_HOSTNAME/g, 'SERVER_HOSTNAME').replace(/LAN_TLS_CHAIN_PATH/g, 'SERVER_TLS_CHAIN_PATH')
  .replace(/LAN_TLS_KEY_PATH/g, 'SERVER_TLS_KEY_PATH').replace(/LAN_CLIENT_CIDR/g, 'ALLOWED_CLIENT_CIDR')
  .replace(/^# Future isolated test VM only\. Render every SERVER_\* placeholder before nginx -t\./m, '# TEMPLATE. Replace every SERVER_* / ALLOWED_* placeholder, then run nginx -t.')
  .replace(/^# Isolated VM with a dedicated LAN-test database service\./m, '# TEMPLATE. Dedicated TAM OS database service, loopback only.')
  .replace(/^-- Example only\. Apply only under isolated lab authorization and verify the target\./m, '-- TEMPLATE. Review, replace every CHANGE_ME, verify the target server, then apply as the database administrator.')
  .replace(/^-- Apply after migrate\.php apply\. Review metadata visibility and role-specific behavior in the lab\./m, '-- Apply AFTER migrate.php apply (the tables must exist). Least privilege per account.')
  .replace(/^-- Apply after target migration in the disposable restore VM only\./m, '-- Restore check only: apply after migrating the separate, EMPTY restore-check database.');
const T = { 'config-examples': 'templates/config', 'sql-examples': 'templates/sql' };
Object.keys(T).forEach((d) => walk(path.join(kit, d)).sort().forEach((p) => {
  const rel = path.relative(path.join(kit, d), p).split(path.sep).join('/');
  const RENAME = { '01-create-lab.sql': '01-create-database-and-accounts.sql', '02-lab-table-grants.sql': '02-table-grants.sql', '03-create-restore.sql': '03-create-restore-check.sql', '04-restore-table-grants.sql': '04-restore-check-grants.sql' };
  put(T[d] + '/' + (RENAME[rel] || rel), neutral(fs.readFileSync(p, 'utf8')));
}));
// The accepted kit already carries the corrected schema-42 backup grant; refuse a regression.
const grants = files.get('templates/sql/02-table-grants.sql').toString('utf8');
if(!/GRANT SELECT \(absolute_expires_at\) ON `tamos`\.`sessions` TO 'tamos_backup'@'127\.0\.0\.1';/.test(grants) || /sessions[^\n]*\(expires_at\)|\(expires_at\)[^\n]*`sessions`/.test(grants))
  throw new Error('backup grant must read sessions.absolute_expires_at (schema 42), never sessions.expires_at');
// HIGH-01 (UX-OPS-1 cycle): CEO break-glass recovery. reset-credentials runs as tamos_bootstrap and
// UPDATEs users.password_hash, sessions.revoked_at and account_tokens.revoked_at; 02 grants it
// SELECT/INSERT only. The column-level grants ship as their own template (also applied on update).
const RECOVERY = fs.readFileSync(path.join(__dirname, 'sql', '05-bootstrap-recovery-grants.sql'), 'utf8');
['GRANT UPDATE (password_hash, updated_at) ON `tamos`.`users` TO \'tamos_bootstrap\'@\'127.0.0.1\';',
  'GRANT SELECT (user_id, revoked_at), UPDATE (revoked_at) ON `tamos`.`sessions` TO \'tamos_bootstrap\'@\'127.0.0.1\';',
  'GRANT UPDATE (revoked_at) ON `tamos`.`account_tokens` TO \'tamos_bootstrap\'@\'127.0.0.1\';'].forEach((g) => {
  if(RECOVERY.indexOf(g) === -1) throw new Error('05-bootstrap-recovery-grants.sql is missing: ' + g);
});
if(/\bDELETE\b|\bALL\b|\bDROP\b|\bALTER\b|GRANT OPTION/i.test(RECOVERY.replace(/^--.*$/gm, ''))) throw new Error('05-bootstrap-recovery-grants.sql grants more than the three column-level UPDATEs');
put('templates/sql/05-bootstrap-recovery-grants.sql', RECOVERY);
// HIGH-02: one PHP identity everywhere. The pool runs PHP as tamos-web (the socket owned by the web
// server, www-data); the guide must give config.local.php and the web log to that same identity and
// keep the operator (CLI) log separate.
const POOL = files.get('templates/config/php-fpm.conf.example').toString('utf8');
if(!/^user = tamos-web$/m.test(POOL) || !/^group = tamos-web$/m.test(POOL) || !/^listen\.owner = www-data$/m.test(POOL)) throw new Error('php-fpm template identity changed: expected user/group tamos-web, listen.owner www-data');
const GUIDE = fs.readFileSync(path.join(__dirname, 'PANDUAN-INSTALASI.md'), 'utf8');
if(GUIDE.indexOf('PHP_USER=tamos-web') === -1 || GUIDE.indexOf('chown "$DEPLOY:$PHP_USER" config.local.php') === -1
  || /chown [^\n]*:www-data[^\n]*(config|logs)/.test(GUIDE) || GUIDE.indexOf('/srv/tamos/logs/web/application.log') === -1 || GUIDE.indexOf('/srv/tamos/logs/ops/operator.log') === -1
  || GUIDE.indexOf('05-bootstrap-recovery-grants.sql') === -1)
  throw new Error('PANDUAN-INSTALASI.md is inconsistent with the PHP-FPM identity (HIGH-02) or omits the recovery grants (HIGH-01)');

// 4. Documents.
put('PANDUAN-INSTALASI.md', fs.readFileSync(path.join(__dirname, 'PANDUAN-INSTALASI.md')));
put('BACKUP.md', neutral(fs.readFileSync(path.join(kit, 'BACKUP.md'), 'utf8')));
put('LICENSE', fs.readFileSync(path.join(ROOT, 'LICENSE')));

// 5. Inventory, manifest, checksums.
const zone = (rel) => rel.startsWith('app/public_html/') ? 'PUBLIC (served by the web server)'
  : rel.startsWith('app/config/') ? 'PRIVATE configuration folder'
  : rel.startsWith('app/migrations/') ? 'PRIVATE database migrations'
  : rel.startsWith('app/') ? 'PRIVATE application code'
  : rel.startsWith('templates/') ? 'TEMPLATE (do not upload as-is)'
  : 'DOCUMENT (do not upload)';
const head = (() => { try { return execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD']).toString().trim(); } catch(e){ return 'unknown'; } })();
const migrations = [...files.keys()].filter((r) => /^app\/migrations\/\d{4}_/.test(r)).sort();
const entries = () => [...files.keys()].sort().map((r) => ({ path: r, bytes: files.get(r).length, sha256: sha(files.get(r)), zone: zone(r) }));
const counts = {};
entries().forEach((e) => { counts[e.zone] = (counts[e.zone] || 0) + 1; });
const inv = ['# TAM OS NEXT v3.0.0 — Release candidate deployment inventory', '',
  'Source commit (base): ' + head + ' plus the uncommitted Forge candidate on codex/enterprise-session-v3.',
  'Frontend package digest (dist/package-manifest.json): ' + manifestPkg.packageDigest + ' (' + manifestPkg.files.length + ' files).',
  'Migrations: ' + migrations.length + ' (' + path.basename(migrations[0]).slice(0, 4) + '–' + path.basename(migrations[migrations.length - 1]).slice(0, 4) + '), schema head 42.',
  'Layout from the accepted Office LAN handover (TAM-OS-NEXT-OFFICE-LAN.zip, e8980324…).', '',
  '| Zone | Files | Upload to |', '|---|---|---|',
  '| PUBLIC (served by the web server) | ' + counts['PUBLIC (served by the web server)'] + ' | `<APP_DIR>/public_html/` — the web server document root, nothing else |',
  '| PRIVATE application code | ' + counts['PRIVATE application code'] + ' | `<APP_DIR>/src/`, `<APP_DIR>/bin/` (+ one deny rule each) |',
  '| PRIVATE database migrations | ' + counts['PRIVATE database migrations'] + ' | `<APP_DIR>/migrations/` |',
  '| PRIVATE configuration folder | ' + counts['PRIVATE configuration folder'] + ' | `<APP_DIR>/config/` — first install only; never overwrite |',
  '| TEMPLATE (do not upload as-is) | ' + counts['TEMPLATE (do not upload as-is)'] + ' | Copy, fill in, then place the result privately (see the guide) |',
  '| DOCUMENT (do not upload) | ' + counts['DOCUMENT (do not upload)'] + ' + INVENTORY.md, MANIFEST.json, SHA256SUMS.txt | Keep with the installation record |', '',
  'Never web-served: config, logs, backups, keys, migrations, src, bin. Runtime storage (logs, backups) is created on the server, outside public_html.',
  'Not included by design: databases, business records, credentials, tokens, keys, Git or agent metadata, tests, development tools.', '',
  'MANIFEST.json lists every file with its size, SHA-256 and zone; SHA256SUMS.txt is the `sha256sum -c` form.', ''].join('\n');
put('INVENTORY.md', inv);
const list = entries();
const digest = sha(list.map((e) => e.sha256 + '  ' + e.path + '\n').join(''));
put('MANIFEST.json', JSON.stringify({ product: 'TAM OS NEXT', version: '3.0.0', kind: 'release-candidate staging', baseCommit: head,
  frontendPackageDigest: manifestPkg.packageDigest, schemaHead: 42, candidateDigest: digest, files: list }, null, 2) + '\n');
const sums = [...files.keys()].sort().map((r) => sha(files.get(r)) + '  ' + r).join('\n') + '\n';

fs.mkdirSync(out, { recursive: true });
for(const [rel, data] of files){ const p = path.join(out, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); }
fs.writeFileSync(path.join(out, 'SHA256SUMS.txt'), sums);
console.log('staged ' + (files.size + 1) + ' files into ' + out);
console.log('candidate digest (SHA-256 over the sorted payload list, MANIFEST.json excluded from itself): ' + digest);
console.log('SHA256SUMS.txt sha256: ' + sha(Buffer.from(sums)));
