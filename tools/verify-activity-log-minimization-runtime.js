#!/usr/bin/env node
'use strict';
/* ============================================================
   G-M2B — ACTIVITY LOG DATA MINIMIZATION RUNTIME VERIFICATION (CodeQL #1)
   ------------------------------------------------------------
   Executes the REAL LOCAL production modules (same dependency-free `vm` loader as the
   other LOCAL harnesses) against an in-memory localStorage and proves:
     A. new records keep event facts only (no name, description, amount, reason, extra field);
     B. an older build's records are redacted — facts, order and count kept — idempotently,
        and a storage failure is never reported as success;
     C. Start Fresh writes a structured reset event through the same writer;
     D. legacy text cannot come back through any supported writer, and no restore path
        carries the audit store;
     E. the table data, search, filters, payroll timeline and CSV export work, missing records
        show a neutral fallback, and nothing resolved for display is written back.
   Every value is fabricated; ZQX markers stand for personal or free text that must vanish.
   Nothing is written to disk and no repository file is modified.
   ============================================================ */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const AFI5_DEV_IDENTITY = fs.readFileSync(path.join(__dirname, 'dev', 'local-identity-fixture.js'), 'utf8');
function afi5LocalSource(f, src){
  if(f === 'core/constants.js'){
    const assigns = src.match(/const AUTH_MODE = [^;\n]+;/g) || [];
    if(assigns.length !== 1) throw new Error('expected exactly one AUTH_MODE assignment');
    return src.replace(assigns[0], 'const AUTH_MODE = AUTH_MODES.LOCAL;');
  }
  return f === 'core/identity.js' ? src + '\n' + AFI5_DEV_IDENTITY : src;
}
const AFI5_LOCAL_INSTALL = '\n;setIdentityProviderForTesting(LocalIdentityProvider); window.LocalIdentityProvider = LocalIdentityProvider;';

let passed = 0; const failures = [];
function check(cond, label){
  if(cond){ passed++; console.log('  [PASS] ' + label); }
  else { failures.push(label); console.log('  [FAIL] ' + label); }
}

const KEY = 'tam_audit_log_v1';
const MARK = /ZQX/;
const ALLOWED = ['ts','type','module','entityId','refs'];
const REF_KEYS = ['monthKey','employeeId','payrollPlanId','contractId','transactionId','importBatchId','supplementalId','executionId','companyAccountId'];

function loadRuntime(){
  const root = path.resolve(__dirname, '..');
  const jsFiles = require(path.join(root,'tools','module-order.js')).filter(f => f !== 'core/app-bootstrap.js');
  const src = jsFiles.map(f => afi5LocalSource(f, fs.readFileSync(path.join(root,'js',f),'utf8'))).join('\n') + AFI5_LOCAL_INSTALL;
  const noop = function(){};
  const memStore = {};
  // rereadFailKeys (G-M2BR2, R5): the first read succeeds; a second read before the next write fails.
  const ctl = { failKeys:new Set(), dropKeys:new Set(), readFailKeys:new Set(), rereadFailKeys:new Set(), readsSinceWrite:{}, writes:[] };
  const memStorage = {
    getItem: (k)=>{
      if(ctl.readFailKeys.has(k)){ const e = new Error('storage access denied'); e.name = 'SecurityError'; throw e; }
      ctl.readsSinceWrite[k] = (ctl.readsSinceWrite[k] || 0) + 1;
      if(ctl.rereadFailKeys.has(k) && ctl.readsSinceWrite[k] > 1){ const e = new Error('transient read failure'); e.name = 'SecurityError'; throw e; }
      return Object.prototype.hasOwnProperty.call(memStore,k) ? memStore[k] : null; },
    setItem: (k,v)=>{ ctl.writes.push(k); ctl.readsSinceWrite[k] = 0;
      if(ctl.failKeys.has(k)){ const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
      if(ctl.dropKeys.has(k)) return; // a write the browser silently did not keep
      memStore[k] = String(v); },
    removeItem: (k)=>{ delete memStore[k]; },
    key: (i)=> Object.keys(memStore)[i] || null,
    get length(){ return Object.keys(memStore).length; }
  };
  const el = () => ({ style:{}, dataset:{}, className:'', textContent:'', innerHTML:'', value:'',
    addEventListener:noop, removeEventListener:noop, appendChild:noop, setAttribute:noop, click:noop,
    remove:noop, querySelector:()=>null, querySelectorAll:()=>[] });
  const downloads = [];
  const sandbox = {
    console: { log:noop, warn:noop, error:noop }, navigator: { userAgent:'tam-g-m2b' },
    setTimeout: (fn)=>0, clearTimeout: noop,
    localStorage: memStorage, storage: undefined, location: { reload: noop },
    addEventListener: noop, removeEventListener: noop, confirm: ()=>true, prompt: ()=>'DELETE ALL TAM DATA',
    matchMedia: ()=>({ matches:false, addEventListener:noop, addListener:noop }),
    URL: { createObjectURL: ()=>'blob:x', revokeObjectURL: noop },
    Blob: function(parts, opts){ this.parts = parts; this.type = opts && opts.type; },
    document: { addEventListener:noop, removeEventListener:noop, getElementById:()=>el(),
      querySelector:()=>null, querySelectorAll:()=>[], createElement:()=>el(),
      body:{ appendChild:noop, removeChild:noop }, documentElement:{ dataset:{} } }
  };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src, ctx, { filename: 'tam-g-m2b-runtime.js' });
  vm.runInContext('downloadBlob = function(c, f, m){ window.__downloads.push({ content:String(c), filename:f, mime:m }); }; toast = function(){}; showSuccess = function(){}; showWarning = function(){}; render = function(){}; closeModal = function(){};', ctx);
  sandbox.__downloads = downloads;
  const run = (code)=> vm.runInContext(code, ctx);
  return { run, w:sandbox, memStore, ctl, downloads };
}
const stored = (rt)=> JSON.parse(rt.memStore[KEY] || '[]');
const factsOnly = (list)=> Array.isArray(list) && list.every((r)=> r && Object.keys(r).every((k)=> ALLOWED.includes(k))
  && (r.refs === undefined || (typeof r.refs === 'object' && Object.keys(r.refs).every((k)=> REF_KEYS.includes(k) && typeof r.refs[k] === 'string'))));

const T1 = '2026-03-01T08:00:00.000Z', T2 = '2026-02-01T08:00:00.000Z', T3 = '2026-01-15T08:00:00.000Z', T4 = '2026-01-01T08:00:00.000Z';
// What an older build stored: rich records with names, amounts and reasons, a legacy reset, and junk.
const LEGACY = [
  { ts:T1, type:'payroll.override', module:'Payroll', entity:'ZQX Budi Santoso', entityId:'pay_abc12345k1x2', desc:'Salary overridden to Rp9.999.999 — ZQX reason',
    refs:{ employeeId:'emp_e1aaaaaaq1w2', payrollPlanId:'pay_abc12345k1x2', monthKey:'2026-03', note:'ZQX nested', contractId:{ x:'ZQX obj' } }, extra:'ZQX extra' },
  null,
  'ZQX loose string',
  { ts:T2, type:'employee.delete', module:'Employees', entity:'ZQX Siti', entityId:'emp_gone0000z9z9', desc:'Employee "ZQX Siti" deleted', refs:{ employeeId:'emp_gone0000z9z9' } },
  { ts:'not-a-date ZQX', type:'Bad Type ZQX', module:'Payroll', desc:'ZQX' },
  { event:'reset', ts:T3, note:'Start Fresh — ZQX note' },
  { ts:T4, type:'payroll.lock', module:'Payroll', entity:'January 2026', entityId:'2026-01', desc:'Payroll period locked', refs:{ monthKey:'2026-01' } },
  { ts:T4, type:'bankaccount.edit', module:'ZQX Module', entity:'ZQX Acct', entityId:'ZQX Name With Spaces', refs:{ companyAccountId:'ZQXword' } },
];

(async function main(){
  console.log('== G-M2B ACTIVITY LOG DATA MINIMIZATION — RUNTIME VERIFICATION ==');

  console.log('-- A. new records keep event facts only --');
  {
    const rt = loadRuntime();
    const shapes = [
      { type:'payroll.override', module:'Payroll', entity:'ZQX Name', entityId:'pay_abc12345k1x2', desc:'Salary overridden to Rp1 — ZQX reason', refs:{ employeeId:'emp_e1aaaaaaq1w2', payrollPlanId:'pay_abc12345k1x2', contractId:'ct_c1aaaaaaq1w2', monthKey:'2026-03' } },
      { type:'overtime.approved', module:'Overtime', entity:'ZQX Name', entityId:'ot_o1aaaaaaq1w2', desc:'ZQX: overtime Approved', refs:{ employeeId:'emp_e1aaaaaaq1w2', monthKey:'2026-03' } },
      { type:'finance.execute', module:'Finance', entity:'ZQX uraian', entityId:'txn_t1aaaaaaq1w2', desc:'Executed Rp1 via ZQX', refs:{ transactionId:'txn_t1aaaaaaq1w2', employeeId:null, payrollPlanId:null, monthKey:null } },
      { type:'import.commit', module:'Import', entity:'ZQX file.xlsx', entityId:'imp_b1aaaaaaq1w2', desc:'Committed — ZQX', refs:{ importBatchId:'imp_b1aaaaaaq1w2' } },
      { type:'bankaccount.status', module:'Bank Accounts', entity:'ZQX label', entityId:'acct_a1aaaaaaq1w2', desc:'Company account ZQX → Inactive', refs:{ companyAccountId:'acct_a1aaaaaaq1w2' } },
      { type:'supplemental.execute', module:'Supplemental Payroll', entity:'ZQX Name', entityId:'sup_s1aaaaaaq1w2', desc:'ZQX', refs:{ employeeId:'emp_e1aaaaaaq1w2', supplementalId:'sup_s1aaaaaaq1w2', transactionId:'txn_t1aaaaaaq1w2', executionId:'exe_x1aaaaaaq1w2' } },
      { type:'payroll.generate', module:'Payroll', entity:'ZQX March', entityId:'2026-03', desc:'Generated payroll — ZQX', refs:{ monthKey:'2026-03' } },
      { type:'test', module:'System', desc:'ZQX', refs:{ employeeId:'ZQX free text with spaces', monthKey:'2026-13', payrollPlanId:['pay_1'], extraRef:'pay_1' }, entityId:'ZQXname', note:'ZQX', amount:1 },
    ];
    for(const sh of shapes) rt.run('logActivity(' + JSON.stringify(sh) + ')');
    const s = stored(rt);
    check(s.length === shapes.length && !MARK.test(rt.memStore[KEY]) && factsOnly(s),
      'every caller shape is stored as facts only (ts, type, module, entityId, allowlisted refs) and no ZQX marker reaches storage');
    check(s[s.length - 1].refs.payrollPlanId === 'pay_abc12345k1x2' && s[s.length - 1].refs.monthKey === '2026-03' && s[s.length - 1].entityId === 'pay_abc12345k1x2',
      'valid ids and period keys are kept');
    check(s[0].type === 'test' && s[0].entityId === undefined && s[0].refs === undefined,
      'a free-text or bare-word id, an invalid period, an array and an unknown ref key are dropped (value validation, not only key names)');
    check(s[2].refs && s[2].refs.transactionId === 'txn_t1aaaaaaq1w2' && !('employeeId' in s[5].refs),
      'null references are not stored');
    const before = rt.memStore[KEY];
    rt.run('logActivity(null); logActivity("x"); logActivity({ type:"Bad Type", module:"Payroll" });');
    check(rt.memStore[KEY] === before, 'an invalid entry is ignored without throwing and without touching the store');
    rt.ctl.failKeys.add(KEY);
    let threw = false;
    rt.ctl.failKeys.delete(KEY);
    rt.run('logActivity({ type:"employee.delete", module:"Employees", entity:"ZQX Siti", entityId:"emp_gone0000z9z9", desc:"ZQX", refs:{ employeeId:"emp_gone0000z9z9" } })');
    check(JSON.stringify(stored(rt)[0]).indexOf('emp_gone0000z9z9') < 0 && Object.keys(stored(rt)[0]).join() === 'ts,type,module',
      'an employee.delete event is stored with no id of the deleted person, even if a caller passes one');
    const beforeFail = rt.memStore[KEY];
    rt.ctl.failKeys.add(KEY); try{ rt.run('logActivity({ type:"payroll.lock", module:"Payroll", refs:{ monthKey:"2026-03" } })'); }catch(e){ threw = true; }
    check(!threw && rt.memStore[KEY] === beforeFail, 'a storage failure never breaks the business action (best-effort, no throw)');
  }

  console.log('-- B. historical redaction --');
  {
    const rt = loadRuntime();
    rt.memStore[KEY] = JSON.stringify(LEGACY);
    rt.ctl.failKeys.add(KEY);
    const failed = rt.run('migrateAuditLog()');
    check(failed.ok === false && failed.status === 'failed' && rt.memStore[KEY] === JSON.stringify(LEGACY),
      'a failed write reports failed (never success) and leaves the store as it was, to be retried');
    rt.ctl.failKeys.delete(KEY);
    rt.ctl.dropKeys.add(KEY);
    const dropped = rt.run('migrateAuditLog()');
    check(dropped.ok === false && dropped.status === 'failed' && rt.memStore[KEY] === JSON.stringify(LEGACY),
      'a write that does not read back reports failed (the write is verified, never assumed)');
    rt.ctl.dropKeys.delete(KEY);
    const r1 = rt.run('migrateAuditLog()');
    const s = stored(rt);
    check(r1.ok === true && r1.status === 'redacted' && !MARK.test(rt.memStore[KEY]) && factsOnly(s),
      'legacy records are redacted: no ZQX marker, only allowlisted facts remain');
    check(s.length === 5 && JSON.stringify(s.map((x)=>x.ts)) === JSON.stringify([T1, T2, T3, T4, T4])
      && JSON.stringify(s.map((x)=>x.type)) === JSON.stringify(['payroll.override','employee.delete','reset','payroll.lock','bankaccount.edit']),
      'every valid event is kept with its timestamp, type and order; only the 3 unrecognisable entries are dropped');
    check(JSON.stringify(s[2]) === JSON.stringify({ ts:T3, type:'reset', module:'System' }), 'the legacy reset becomes a structured reset event');
    check(s[0].refs && s[0].refs.employeeId === 'emp_e1aaaaaaq1w2' && s[0].refs.monthKey === '2026-03' && !('contractId' in s[0].refs) && s[4].module === 'System' && s[4].entityId === undefined && s[4].refs === undefined,
      'identifiers are preserved, a nested object, a free-text id and an unknown module are not');
    check(JSON.stringify(s[1]) === JSON.stringify({ ts:T2, type:'employee.delete', module:'Employees' }) && !rt.memStore[KEY].includes('emp_gone0000z9z9'),
      'a legacy employee.delete event keeps its time and type but no id of the deleted person');
    const snap = rt.memStore[KEY]; const writes = rt.ctl.writes.length;
    const r2 = rt.run('migrateAuditLog()');
    check(r2.ok === true && r2.status === 'clean' && rt.memStore[KEY] === snap && rt.ctl.writes.length === writes, 'a second run changes nothing and writes nothing (idempotent)');
    const big = Array.from({ length: 520 }, (_, i) => ({ ts:T1, type:'payroll.lock', module:'Payroll', entity:'ZQX', refs:{ monthKey:'2026-01' } }));
    rt.memStore[KEY] = JSON.stringify(big);
    const r3 = rt.run('migrateAuditLog()');
    check(r3.status === 'redacted' && stored(rt).length === 500, 'the 500-record retention is kept');
    rt.memStore[KEY] = 'not json ZQX Budi';
    const r4 = rt.run('migrateAuditLog()');
    check(r4.status === 'failed' && r4.ok === false && rt.memStore[KEY] === 'not json ZQX Budi' && !Object.keys(rt.memStore).some((k)=>/^tam_corrupt_/.test(k)),
      'an unreadable store is reported failed and left byte-for-byte unchanged, without a recovery copy');
    const rt2 = loadRuntime();
    rt2.memStore[KEY] = JSON.stringify(LEGACY);
    await rt2.run('loadState()');
    check(!MARK.test(rt2.memStore[KEY]) && stored(rt2).length === 5, 'the LOCAL start (loadState) runs the redaction');
  }

  console.log('-- C. Start Fresh --');
  {
    const rt = loadRuntime();
    rt.run('window.LocalIdentityProvider.selectPrincipal("user_ceo_fixture")');
    rt.memStore[KEY] = JSON.stringify(LEGACY);
    await rt.run('startFresh()');
    const s = stored(rt);
    check(s[0] && s[0].type === 'reset' && s[0].module === 'System' && /Z$/.test(s[0].ts) && Object.keys(s[0]).length === 3 && !MARK.test(rt.memStore[KEY]) && s.length === 6,
      'Start Fresh stores a structured reset event, and the earlier events through the same sanitizing writer');
    const last = rt.run('lastResetAudit()');
    check(last && last.type === 'reset' && last.ts === s[0].ts, 'lastResetAudit() finds the structured reset event');
  }

  console.log('-- D. no reintroduction --');
  {
    const rt = loadRuntime();
    rt.memStore[KEY] = JSON.stringify(LEGACY); // e.g. written by an older build after the last redaction
    rt.run('logActivity({ type:"payroll.lock", module:"Payroll", entityId:"2026-04", refs:{ monthKey:"2026-04" } })');
    check(!MARK.test(rt.memStore[KEY]) && stored(rt).length === 6 && stored(rt)[0].refs.monthKey === '2026-04',
      'any new write re-sanitizes the whole store, so legacy text never survives a write');
    const root = path.resolve(__dirname, '..');
    const jsDir = path.join(root, 'js'); const writers = [];
    const walk = (d)=> fs.readdirSync(d, { withFileTypes:true }).forEach((e)=>{ const p = path.join(d, e.name);
      if(e.isDirectory()) return walk(p); if(/\.js$/.test(e.name)){ const t = fs.readFileSync(p, 'utf8'); t.split('\n').forEach((line, i)=>{ if(/(setItem|removeItem)\s*\(\s*(['"`]tam_audit_log_v1|AUDIT_LOG_KEY)/.test(line) || /AUDIT_LOG_KEY\s*=/.test(line)) writers.push(path.relative(root, p).split(path.sep).join('/') + ':' + (i + 1)); }); } });
    walk(jsDir);
    check(writers.length === 2 && writers.every((w)=>w.startsWith('js/ui/activity-log.js:')) && (fs.readFileSync(path.join(jsDir, 'ui', 'activity-log.js'), 'utf8').match(/localStorage\.setItem\(/g) || []).length === 1,
      'the audit key is defined and written only in js/ui/activity-log.js, by exactly one setItem (the sanitizing writer)' + (writers.length !== 2 ? ' >> ' + writers.join(', ') : ''));
    const backup = rt.run('JSON.stringify(buildCompleteBackup())');
    check(!/tam_audit_log_v1|auditLog/.test(backup), 'the Complete Backup carries no audit store, so no restore path can bring legacy records back');
  }

  console.log('-- E. presentation, search, filters, timeline, CSV --');
  {
    const rt = loadRuntime();
    rt.run('State.employees = [{ id:"emp_e1aaaaaaq1w2", fullName:"=SAMPLE <b>Alpha</b>, Jr" }]; State.contracts = []; State.txns = []; State.companyAccounts = []; State.importBatches = []; State.payrollPlans = [];');
    rt.memStore[KEY] = JSON.stringify(LEGACY);
    const pre = JSON.stringify(rt.run('getAuditEvents()'));
    check(!MARK.test(pre) && rt.memStore[KEY] === JSON.stringify(LEGACY), 'records not yet redacted never display their legacy text (sanitized at read), and reading does not write');
    rt.run('migrateAuditLog()');
    const snap = rt.memStore[KEY]; const writes = rt.ctl.writes.length;
    const ev = rt.run('getAuditEvents()');
    const ov = ev.find((e)=>e.type === 'payroll.override'); const del = ev.find((e)=>e.type === 'employee.delete'); const lock = ev.find((e)=>e.type === 'payroll.lock');
    check(ov.entity === '=SAMPLE <b>Alpha</b>, Jr (current)' && ov.desc === 'Period 2026-03', 'a referenced employee is shown by its current name, marked (current); the description is only the stored period');
    check(del.entity === 'Employee (deleted)' && del.desc === '', 'a deleted employee shows a neutral label; nothing historical is reconstructed');
    rt.run('State.employees = [];');
    const gone = rt.run('getAuditEvents()').find((e)=>e.type === 'payroll.override');
    check(gone.entity === 'Employee …aaaaq1w2 (unavailable)' || /^Employee .+ \(unavailable\)$/.test(gone.entity), 'an event whose employee no longer exists shows a neutral fallback with the id');
    rt.run('State.employees = [{ id:"emp_e1aaaaaaq1w2", fullName:"=SAMPLE <b>Alpha</b>, Jr" }];');
    check(lock.entity === 'Payroll period 2026-01', 'a payroll-period event shows its stored period');
    const row = rt.run('activityRowHTML(getAuditEvents().find(function(e){ return e.type === "payroll.override"; }))');
    check(row.includes('&lt;b&gt;Alpha&lt;/b&gt;') && !row.includes('<b>Alpha'), 'table cells keep HTML escaping of resolved names');
    rt.run('State.activityFilter = { search:"alpha", module:"all", type:"all", period:"all" }; __activityCache = getAuditEvents();');
    check(rt.run('activityFiltered().length') === 1, 'search finds an event by the current name');
    rt.run('State.activityFilter = { search:"e1aaaaaa", module:"all", type:"all", period:"all" };');
    check(rt.run('activityFiltered().length') === 1, 'search finds an event by id');
    rt.run('State.activityFilter = { search:"", module:"Payroll", type:"all", period:"all" };');
    check(rt.run('activityFiltered().length') === 2, 'module filter works');
    rt.run('State.activityFilter = { search:"", module:"all", type:"reset", period:"all" };');
    check(rt.run('activityFiltered().length') === 1, 'type filter works');
    const tl = rt.run('buildPayrollPeriodTimeline("2026-01")');
    check(Array.isArray(tl) && tl.length === 1 && tl[0].label === 'Payroll Period Locked' && tl[0].ts === T4, 'the payroll period timeline still lists the lock event');
    rt.run('State.activityFilter = { search:"", module:"all", type:"all", period:"all" }; exportActivityCsv();');
    const csv = rt.downloads[rt.downloads.length - 1];
    const lines = csv ? csv.content.split('\n') : [];
    check(csv && lines[1] === 'Timestamp,Module,Event Type,Event,Entity,Description,Month,Employee ID,Payroll ID,Contract ID,Transaction ID,Import ID'
      && lines.length === 7 && csv.content.includes('"=SAMPLE <b>Alpha</b>, Jr (current)"') && !MARK.test(csv.content),
      'CSV export keeps its columns and quoting, carries resolved labels and no legacy text');
    check(rt.memStore[KEY] === snap && rt.ctl.writes.length === writes, 'reading, searching, timelines and CSV export never write resolved values back');
  }

  console.log('-- F. non-destructive reads (G-M2BR) --');
  {
    const keyWrites = (rt)=> rt.ctl.writes.filter((k)=>k === KEY).length;
    const VALID = JSON.stringify([{ ts:T1, type:'payroll.lock', module:'Payroll', refs:{ monthKey:'2026-01' } }, { ts:T2, type:'reset', module:'System' }]);
    const BAD = [
      ['truncated JSON containing recoverable events', JSON.stringify(LEGACY).slice(0, -7), 'parse'],
      ['invalid JSON', 'ZQX not json at all', 'parse'],
      ['a non-array root (object)', '{"events":[{"ts":"2026-01-01T00:00:00Z","type":"reset"}]}', 'root'],
      ['a non-array root (null)', 'null', 'root'],
    ];
    {
      const rt = loadRuntime();
      rt.run('logActivity({ type:"payroll.lock", module:"Payroll", refs:{ monthKey:"2026-02" } })');
      check(stored(rt).length === 1 && stored(rt)[0].refs.monthKey === '2026-02', 'absent audit key: a new valid event is recorded');
      rt.memStore[KEY] = VALID;
      rt.run('logActivity({ type:"payroll.unlock", module:"Payroll", refs:{ monthKey:"2026-01" } })');
      check(stored(rt).length === 3 && JSON.stringify(stored(rt).slice(1)) === VALID, 'valid existing array: the history is preserved and the new event prepended');
    }
    for(const [label, bytes, reason] of BAD){
      const rt = loadRuntime();
      rt.memStore[KEY] = bytes;
      const m = rt.run('migrateAuditLog()');
      rt.run('logActivity({ type:"payroll.lock", module:"Payroll", refs:{ monthKey:"2026-03" } })');
      check(m.ok === false && m.status === 'failed' && m.reason === reason && rt.memStore[KEY] === bytes && keyWrites(rt) === 0,
        label + ': migration reports failure, append makes no write, original bytes unchanged');
    }
    {
      const rt = loadRuntime();
      rt.memStore[KEY] = VALID;
      rt.ctl.readFailKeys.add(KEY);
      let threw = false;
      try{ rt.run('logActivity({ type:"payroll.lock", module:"Payroll", refs:{ monthKey:"2026-03" } })'); }catch(e){ threw = true; }
      const m = rt.run('migrateAuditLog()');
      check(!threw && rt.memStore[KEY] === VALID && keyWrites(rt) === 0 && m.status === 'failed' && m.reason === 'access',
        'transient read failure: append makes no audit overwrite and does not throw; migration reports failure');
      rt.ctl.readFailKeys.delete(KEY);
      rt.run('logActivity({ type:"payroll.lock", module:"Payroll", refs:{ monthKey:"2026-03" } })');
      check(stored(rt).length === 3 && JSON.stringify(stored(rt).slice(1)) === VALID, 'after the read recovers, append is permitted and keeps the history');
    }
    {
      const rt = loadRuntime();
      rt.memStore[KEY] = VALID;
      rt.ctl.readsSinceWrite[KEY] = 0; rt.ctl.rereadFailKeys.add(KEY);
      rt.run('logActivity({ type:"payroll.unlock", module:"Payroll", refs:{ monthKey:"2026-01" } })');
      check(stored(rt).length === 3 && JSON.stringify(stored(rt).slice(1)) === VALID && stored(rt)[0].type === 'payroll.unlock',
        'R5: append uses the one validated read; a transient failure of any second read cannot drop the two prior events');
    }
    {
      const rt = loadRuntime();
      rt.run('window.LocalIdentityProvider.selectPrincipal("user_ceo_fixture")');
      rt.memStore[KEY] = VALID; rt.memStore.tam_txns_v1 = '[]';
      rt.ctl.readFailKeys.add(KEY);
      let threw = false;
      try{ await rt.run('startFresh()'); }catch(e){ threw = true; }
      check(!threw && rt.memStore[KEY] === VALID && keyWrites(rt) === 0 && !('tam_txns_v1' in rt.memStore),
        'transient read failure during Start Fresh: no audit overwrite, and the reset itself continues');
    }
    for(const [label, bytes] of BAD.slice(0, 3)){
      const rt = loadRuntime();
      rt.run('window.LocalIdentityProvider.selectPrincipal("user_ceo_fixture")');
      rt.memStore[KEY] = bytes; rt.memStore.tam_txns_v1 = '[]';
      await rt.run('startFresh()');
      check(rt.memStore[KEY] === bytes && keyWrites(rt) === 0 && !('tam_txns_v1' in rt.memStore), 'Start Fresh over ' + label + ': no audit write, reset continues');
    }
    {
      const rt = loadRuntime();
      rt.memStore[KEY] = 'ZQX not json';
      check(rt.run('migrateAuditLog()').status === 'failed', 'a parse failure is reported');
      rt.memStore[KEY] = JSON.stringify(LEGACY);
      const m = rt.run('migrateAuditLog()');
      check(m.status === 'redacted' && !MARK.test(rt.memStore[KEY]) && stored(rt).length === 5, 'a later successful read permits safe redaction');
    }
  }

  console.log('-- G. Smart Import labels and Last Data Reset (G-M2BR) --');
  {
    const rt = loadRuntime();
    rt.run('State.employees = []; State.contracts = []; State.txns = []; State.companyAccounts = []; State.payrollPlans = [];'
      + 'State.importBatches = [{ batchId:"imp_b1aaaaaaq1w2", fileName:"SAMPLE-batch-one.xlsx", ts:"' + T1 + '", mode:"smart" }, { batchId:"imp_b2bbbbbbq1w2", fileName:"SAMPLE-batch-two.xlsx", ts:"' + T2 + '", mode:"smart", undone:true }];');
    rt.memStore[KEY] = JSON.stringify([
      { ts:T3, type:'import.undo', module:'Import', entity:'ZQX old', entityId:'imp_b2bbbbbbq1w2', desc:'ZQX', refs:{ importBatchId:'imp_b2bbbbbbq1w2' } },
      { ts:T2, type:'import.commit', module:'Import', entityId:'imp_b1aaaaaaq1w2', refs:{ importBatchId:'imp_b1aaaaaaq1w2' } },
      { ts:T1, type:'import.commit', module:'Import', entityId:'imp_gone0000q1w2', refs:{ importBatchId:'imp_gone0000q1w2' } },
    ]);
    const before = rt.memStore[KEY]; const w0 = rt.ctl.writes.length;
    const all = rt.run('getAuditEvents()'); const byId = (id)=> all.find((e)=>e.entityId === id);
    const ev = [byId('imp_b2bbbbbbq1w2'), byId('imp_b1aaaaaaq1w2'), byId('imp_gone0000q1w2')];
    check(ev[1].type === 'import.commit' && ev[1].entity === 'SAMPLE-batch-one.xlsx (current)', 'an existing import.commit batch resolves its current filename');
    check(ev[0].type === 'import.undo' && ev[0].entity === 'SAMPLE-batch-two.xlsx (current)', 'an existing import.undo batch resolves its current filename');
    check(ev[2].entity === 'Import batch …aaq1w2 (unavailable)' || /^Import batch .+ \(unavailable\)$/.test(ev[2].entity), 'a missing import batch shows a neutral fallback');
    const row = rt.run('__activityCache = getAuditEvents(); activityRowHTML(__activityCache.find(function(e){ return e.entityId === "imp_b1aaaaaaq1w2"; }))');
    check(row.includes('SAMPLE-batch-one.xlsx (current)'), 'the Activity Log row renders the current filename');
    rt.run('State.activityFilter = { search:"sample-batch-two", module:"all", type:"all", period:"all" };');
    check(rt.run('activityFiltered().length') === 1, 'search finds an import event by its current filename');
    rt.run('State.activityFilter = { search:"", module:"all", type:"all", period:"all" }; exportActivityCsv();');
    const csv = rt.downloads[rt.downloads.length - 1].content;
    check(csv.includes('SAMPLE-batch-one.xlsx (current)') && csv.includes('SAMPLE-batch-two.xlsx (current)') && !MARK.test(csv), 'CSV export carries the correct current filenames');
    check(rt.memStore[KEY] === before && rt.ctl.writes.length === w0 && !/SAMPLE-batch/.test(rt.memStore[KEY]), 'resolved filenames are never written to the audit store');

    const resetCell = (stored)=>{
      if(stored === undefined) delete rt.memStore[KEY]; else rt.memStore[KEY] = JSON.stringify(stored);
      const main = { innerHTML:'', querySelector:()=>null, querySelectorAll:()=>[], addEventListener:()=>{}, appendChild:()=>{} };
      rt.w.__main = main;
      rt.run('renderSettings(window.__main)');
      const m = /Last Data Reset<\/[^>]+>\s*<[^>]+>([\s\S]*?)<\/(?:td|div|span)>/.exec(main.innerHTML) || [];
      return { html: main.innerHTML, cell: m[1] || '' };
    };
    const fmt = (ts)=> rt.run('new Date(' + JSON.stringify(ts) + ').toLocaleString("id-ID")');
    const R = (ts)=> ts === undefined ? { type:'reset', module:'System' } : { ts, type:'reset', module:'System' };
    const LOCK = { ts:T2, type:'payroll.lock', module:'Payroll', refs:{ monthKey:'2026-02' } };
    const isUnknown = (c)=> /unknown date/.test(c.cell) && !/never|1970|Invalid Date|NaN|20[0-9][0-9]/.test(c.cell);
    const shows = (c, ts)=> c.cell.includes(fmt(ts)) && !/unknown|never/.test(c.cell);
    const w1 = rt.ctl.writes.length;
    const none = resetCell(undefined);
    check(/Last Data Reset/.test(none.html) && /never/.test(none.cell), 'Settings: no reset event shows never');
    const none2 = resetCell([LOCK]);
    check(/never/.test(none2.cell), 'Settings: a history without a reset event shows never');
    check(shows(resetCell([LOCK, R(T3)]), T3), 'Settings: a valid latest reset shows its formatted date');
    check(isUnknown(resetCell([R(undefined)])), 'Settings: a missing latest reset timestamp shows unknown date');
    check(isUnknown(resetCell([R('ZQX not a time')])), 'Settings: an invalid latest reset timestamp shows unknown date');
    check(isUnknown(resetCell([R(undefined), LOCK, R(T3)])), 'Settings: latest reset unknown, older reset valid -> unknown date (no fallback)');
    check(isUnknown(resetCell([R('2026-13-45T25:61:61Z'), R(T3)])), 'Settings: latest reset invalid, older reset valid -> unknown date (no fallback)');
    check(isUnknown(resetCell([R('2026-02-30T08:15:00Z')])), 'Settings: 30 February 2026 shows unknown date, not 2 March');
    check(isUnknown(resetCell([R('2027-02-29T08:15:00Z')])), 'Settings: 29 February in a non-leap year shows unknown date');
    check(shows(resetCell([R('2028-02-29T08:15:00Z')]), '2028-02-29T08:15:00Z'), 'Settings: 29 February in a leap year shows its formatted date');
    check(shows(resetCell([R('2026-03-01T08:15:00.123Z')]), '2026-03-01T08:15:00.123Z') && shows(resetCell([R('2026-03-01T08:15:00.5Z')]), '2026-03-01T08:15:00.5Z'),
      'Settings: a valid fractional-second timestamp shows its formatted date');
    check(shows(resetCell([R(T4), R(T1)]), T4), 'Settings: stored order is authoritative when timestamps run the other way');
    check(shows(resetCell([{ ts:T3, event:'reset', entity:'ZQX', desc:'ZQX legacy reset' }]), T3), 'Settings: the supported legacy reset format is recognized');
    const last = rt.run('lastResetAudit()');
    check(last && last.ts === T3 && !MARK.test(JSON.stringify(last)), 'lastResetAudit() returns only sanitized facts');
    check(rt.ctl.writes.filter((k)=>k === KEY).length === 0 && rt.ctl.writes.length === w1, 'Settings rendering performs no audit-storage writes');
  }

  console.log('');
  if(failures.length){ console.log('RUNTIME VERIFICATION FAILED -- ' + failures.length + ' failure(s), ' + passed + ' passed'); process.exit(1); }
  console.log('RUNTIME VERIFICATION PASSED -- ' + passed + ' checks OK.');
})().catch((e)=>{ console.log('RUNTIME VERIFICATION FAILED -- ' + (e && e.stack || e)); process.exit(1); });
