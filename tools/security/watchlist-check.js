#!/usr/bin/env node
'use strict';
/*
 * watchlist-check.js — R-2 advisory watchlist (online, read-only).
 * ----------------------------------------------------------------------------------
 * For every vendored inventory entry that maps to an advisory ecosystem, ask the public GitHub Advisory Database
 * which reviewed advisories affect the recorded version, and compare with the advisories the inventory already
 * records. Exit 1 if any advisory is NEW (not in the inventory) or the lookup FAILS — a failed lookup is never
 * reported as "no advisories". Sends only the package name and version; never source or findings.
 *
 * Usage:  node tools/security/watchlist-check.js      (uses GITHUB_TOKEN if set; works unauthenticated)
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

function get(url) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'tamos-watchlist-check', Accept: 'application/vnd.github+json' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    https.get(url, { headers, timeout: 20000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on('timeout', function () { this.destroy(new Error('timeout')); }).on('error', reject);
  });
}

async function main() {
  const root = path.resolve(__dirname, '..', '..');
  const inv = JSON.parse(fs.readFileSync(path.join(root, 'tools', 'security', 'vendored-inventory.json'), 'utf8'));
  let problems = 0;
  for (const e of inv.entries) {
    if (!e.advisoryEcosystem) { console.log(`  [SKIP] ${e.id}: no advisory ecosystem (recorded in inventory)`); continue; }
    const url = 'https://api.github.com/advisories?per_page=100&type=reviewed&ecosystem='
      + encodeURIComponent(e.advisoryEcosystem) + '&affects=' + encodeURIComponent(e.advisoryPackage + '@' + e.version);
    let found;
    try { found = await get(url); } catch (err) {
      console.log(`  [FAIL] ${e.id}: advisory lookup failed (${err.message}) — result unknown, not clean`);
      problems++; continue;
    }
    const known = new Set((e.advisories || []).map((a) => a.id));
    for (const a of found) {
      if (known.has(a.ghsa_id)) {
        console.log(`  [KNOWN] ${e.id}: ${a.ghsa_id} ${a.cve_id || ''} ${a.severity}`);
      } else {
        console.log(`  [NEW] ${e.id}: ${a.ghsa_id} ${a.cve_id || ''} ${a.severity} — add to the inventory with reachability`);
        problems++;
      }
    }
    for (const id of known) {
      if (!found.some((a) => a.ghsa_id === id)) console.log(`  [NOTE] ${e.id}: recorded ${id} no longer returned for ${e.version}`);
    }
  }
  if (problems) { console.error(`watchlist-check: ${problems} item(s) need attention`); process.exit(1); }
  console.log('watchlist-check: no new advisories');
}

main().catch((err) => { console.error('watchlist-check: ' + err.message); process.exit(1); });
