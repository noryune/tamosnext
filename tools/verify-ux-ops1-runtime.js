#!/usr/bin/env node
'use strict';
/* ============================================================
   UX-OPS-1 — BATCH OPERATIONS RUNTIME VERIFICATION (Owner GO 2026-12-02, OD-2 / OD-3)
   ------------------------------------------------------------
   tools/verify-build.js proves the STRUCTURE of UX-OPS-1. This harness proves the BEHAVIOUR of its
   batch work by executing every production module (module-order.js, the boot included) in the
   dependency-free Node `vm` loader of the SESSION harnesses, with the ONE source line
   `const AUTH_MODE = AUTH_MODES.SESSION;` loaded as SESSION in the concatenated text — the
   committed value is untouched.

   Focused cases (the GO's validation list): partial success; a timeout / 503 that leaves the
   outcome unknown, reconciled before anything else; a retry that re-sends the SAME body and
   idempotency key; a stale version and a changed amount (skipped, nothing sent); a duplicate
   payment (skipped, nothing sent); cancellation after the record in flight; an interrupted batch
   (session loss); an ambiguous overtime creation that is never re-sent; the Employee (no batch)
   and a 403 per record; the 100-record cap; one batch at a time; the Payments queue (conflicting
   records never eligible, one date and method, an acknowledgement); the employee CSV export's
   formula-injection guard; and no browser storage at all.

   F-01 (independent review, 2 December 2026; section R): overlapping overtime worksheet submissions
   against a stateful fabricated overtime server — create-request counts, record counts and the payroll
   overtime each employee is paid once every record is approved, for every pairing of Save as drafts and
   Save and approve, delayed month reads, stale contexts, repaint/navigation, failures, cancellation,
   ambiguous creates and a later legitimate submission.

   F-03 (2 December 2026; section S): "Approve selected" over existing records against the same server —
   several eligible records, mixed non-actionable ones, records moved elsewhere, repeated attempts, concurrency
   with the worksheet, partial failures (refused, lost-after-applied, lost-before-applied) and Cancel; requests
   per record, persisted statuses and payroll overtime.

   F-04 (2 December 2026; section T): possible duplicate overtime — the month list marker, exclusion from
   bulk approval with the conflicting records named, an equivalent saved or approved elsewhere after the
   list or after the proposal, the server's refusal as the last line, resolution by rejection, legitimate
   distinct entries, the record's warning and Approve availability, and payroll paid once. The fabricated
   server refuses an approval while an equivalent record is Approved, as the real server does.

   DETERMINISTIC: fetch is a stub answering by URL from a script (a queue, or a function); the
   page's clock is a fixed instant (2031-04-15T12:00:00Z). Every identity and record is fabricated.
   ============================================================ */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0; const failures = [];
function check(cond, label){
  if(cond){ passed++; console.log('  [PASS] ' + label); }
  else { failures.push(label); console.log('  [FAIL] ' + label); }
}

const root = path.resolve(__dirname, '..');
const CSRF = 'A'.repeat(21) + '_' + 'b'.repeat(21);
const RID = '0123456789abcdef0123456789abcdef';
const ME_CEO = { userId: 'u_ceo_1', membershipId: 'm_ceo_1', role: 'ceo', employeeId: null, csrfToken: CSRF };
const ME_EMP = { userId: 'u_emp_1', membershipId: 'm_emp_1', role: 'employee', employeeId: 'emp_srv_1', csrfToken: CSRF };
const FIXED_NOW = Date.UTC(2031, 3, 15, 12, 0, 0);
const MONTH = '2031-04';

/* ---------- fabricated records ---------- */
const E1 = { id: 'e_1', employeeCode: 'EMP-001', fullName: 'Fabricated Alpha', jobTitle: null, department: null, employmentStatus: 'Active', archived: false, accountState: 'none', accountManageable: true };
const E2 = { id: 'e_2', employeeCode: 'EMP-002', fullName: 'Fabricated Beta', jobTitle: null, department: null, employmentStatus: 'Active', archived: false, accountState: 'none', accountManageable: true };
const hex = (c) => c.repeat(32);
const plan = (id, emp, code, status, version, extra) => Object.assign({ id: id, employeeId: emp, monthKey: MONTH, status: status,
  employeeCode: code, employeeName: 'Fabricated ' + code, department: null, baseSalary: '5000000.00', overtimeAmount: '0.00',
  overtimeHours: '0.00', overtimeCount: 0, totalAmount: '5000000.00', version: version }, extra || {});
const PA = plan(hex('1'), 'e_1', 'EMP-001', 'Draft', 1, { totalAmount: '999.00' });
const PB = plan(hex('2'), 'e_2', 'EMP-002', 'Reviewed', 2);
const PC = plan(hex('3'), 'e_3', 'EMP-003', 'Draft', 1, { totalAmount: '1000.00' });
const PR = plan(hex('4'), 'e_4', 'EMP-004', 'Ready', 3, { totalAmount: '2500000.00' });
const PR2 = plan(hex('5'), 'e_5', 'EMP-005', 'Ready', 2, { totalAmount: '999999999999999.00' });
const PK = plan(hex('6'), 'e_6', 'EMP-006', 'Committed', 4, { totalAmount: '777.00' });
const bumped = (p, status) => Object.assign({}, p, { status: status, version: p.version + 1 });
const one = (p) => ({ payrollPlan: p });
const det = (p) => ({ payrollPlan: p, payrollPlanOvertime: [] });

const LIST = (m) => '/api/payroll-plans?month=' + m;
const DET = (id) => '/api/payroll-plan?id=' + id;
const DRIFT = (id) => '/api/payroll-plan/drift?id=' + id;
const W = { approve: '/api/payroll-plans/approve', commit: '/api/payroll-plans/commit' };
const FIN = (m) => '/api/finance-postings?month=' + m;
const FWP = '/api/finance-postings/payroll-plan';
const EXE = (m) => '/api/finance-executions?month=' + m;
const EXW = '/api/finance-executions/execute';
const RQ = (id) => '/api/finance-request?id=' + id;
const RQPAY = '/api/finance-requests/pay';
const OT = (m) => '/api/overtime-records?month=' + m;
const OTW = { create: '/api/overtime-records/create' };

function resp(status, body){
  return { status: status, headers: { get: (n) => (String(n).toLowerCase() === 'content-type' ? 'application/json; charset=utf-8' : null) },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}
const ok = (data) => resp(200, { ok: true, data: data, requestId: RID });
const err = (status, code) => resp(status, { ok: false, error: { code: code, message: 'server text' }, requestId: RID });
const NETFAIL = () => new TypeError('Failed to fetch');
const driftOk = (id, reasons) => ok({ payrollPlanDrift: { id: id, current: reasons.length === 0, reasons: reasons } });
const finOk = (list) => ok({ financePostings: list });
const exeOk = (list) => ok({ financeExecutions: list });
const posting = (id, src, amount) => ({ id: id, sourceKind: 'payrollPlan', sourceId: src.id, employeeId: src.employeeId, monthKey: MONTH, amount: amount, status: 'Planned' });
const execution = (id, p, date, method) => ({ id: id, financePostingId: p.id, employeeId: p.employeeId, monthKey: p.monthKey, amount: p.amount, executedOn: date, paymentMethod: method });
const U = 'a'.repeat(32), AT = '2031-04-02T01:00:00.000000Z';
const fr = (id, extra) => Object.assign({ id: id, kind: 'paymentRequest', employeeId: null, financialPost: 'GA', category: 'Operasional', description: 'Fabricated supplies',
  amount: '750000.00', payee: 'Fabricated Vendor', documentDate: '2031-04-01', status: 'Approved', statusReason: null, version: 3,
  createdByUserId: U, createdAt: AT, updatedAt: AT, payment: null }, extra || {});
function deferred(){ let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise: promise, resolve: resolve }; }

/* ---------- a recording #app ---------- */
const unescapeHtml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
function mkApp(mkEl){
  let html = '';
  let elements = {};
  const tagOf = (id) => new RegExp('<([a-z]+)[^>]*\\sid="' + id + '"[^>]*>').exec(html);
  function find(sel){
    const m = /^#([A-Za-z0-9_-]+)$/.exec(sel);
    if(!m) return null;
    const id = m[1];
    const tag = tagOf(id);
    if(!tag) return null;
    if(!elements[id]){
      const listeners = {};
      const v = tag[1] === 'input' ? /\svalue="([^"]*)"/.exec(tag[0]) : null;
      elements[id] = { id: id, value: v ? unescapeHtml(v[1]) : '', listeners: listeners, checked: /\schecked(\s|>|=)/.test(tag[0]),
        disabled: /\sdisabled(\s|>|=)/.test(tag[0]), isConnected: true,
        addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
        focus: () => {}, setSelectionRange: () => {}, querySelector: find, getAttribute: () => null };
    }
    return elements[id];
  }
  const app = mkEl();
  app.querySelector = find;
  app.querySelectorAll = () => [];
  app.contains = () => true;
  Object.defineProperty(app, 'innerHTML', { get: () => html, set: (v) => { html = String(v); elements = {}; } });
  app.fire = (id, type) => {
    const el = find('#' + id);
    if(!el) return 'absent';
    if(el.disabled) return 'disabled';
    (el.listeners[type] || []).forEach((fn) => fn.call(el, { preventDefault: () => {} }));
    return 'fired';
  };
  return app;
}

/* ---------- runtime loader ---------- */
// `fallback(url, init)` answers any GET with no scripted route (an empty month, by default).
function defaultFallback(url){
  if(/^\/api\/finance-postings\?month=/.test(url)) return finOk([]);
  if(/^\/api\/finance-executions\?month=/.test(url)) return exeOk([]);
  if(/^\/api\/payroll-plans\?month=/.test(url)) return ok({ payrollPlans: [] });
  if(/^\/api\/supplemental-payrolls\?month=/.test(url)) return ok({ supplementalPayrolls: [] });
  if(/^\/api\/supplemental-payrolls\/eligibility\?month=/.test(url)) return ok({ supplementalEligibility: [] });
  if(/^\/api\/finance-requests\?from=/.test(url)) return ok({ financeRequests: [] });
  if(/^\/api\/overtime-records\?month=/.test(url)) return ok({ overtimeRecords: [] });
  if(url === '/api/employees?archived=1' || url === '/api/employees') return ok({ employees: [E1, E2] });
  return null;
}
function loadRuntime(routes, opts){
  const jsFiles = require(path.join(root, 'tools', 'module-order.js'));
  const parts = jsFiles.map((f) => {
    let src = fs.readFileSync(path.join(root, 'js', f), 'utf8');
    if(f === 'core/constants.js'){
      const assigns = src.match(/const AUTH_MODE = [^;\n]+;/g) || [];
      if(assigns.length !== 1) throw new Error('expected exactly one AUTH_MODE assignment');
      src = src.replace(assigns[0], 'const AUTH_MODE = AUTH_MODES.SESSION;');
    }
    return src;
  });
  const src = parts.join('\n')
    + '\n;window.__TAM__ = { AuthBoot: AuthBoot, AUTH_STATES: AUTH_STATES, render: render,'
    + ' SessionBatch: SessionBatch, SessionPayrollBatch: SessionPayrollBatch, SessionPayrollStore: SessionPayrollStore, SessionPayroll: SessionPayroll,'
    + ' SessionPayments: SessionPayments, SessionPaymentsStore: SessionPaymentsStore, SessionOvertimeBatch: SessionOvertimeBatch,'
    + ' SessionOvertimeSheet: SessionOvertimeSheet, SessionOvertimeStore: SessionOvertimeStore, SessionOvertime: SessionOvertime, SessionEmployeeList: SessionEmployeeList,'
    + ' sessionBatchSum: sessionBatchSum, SESSION_BATCH_MAX: SESSION_BATCH_MAX, FinanceRequestApi: FinanceRequestApi, PayrollDecoders: PayrollDecoders, parse: function(j){ return JSON.parse(j); } };';
  const noop = function(){};
  const access = { local: [], session: [], cookie: [], url: [] };
  const storageOf = (log) => ({ getItem: (k) => { log.push('get:' + k); return null; }, setItem: (k) => { log.push('set:' + k); },
    removeItem: (k) => { log.push('remove:' + k); }, key: () => null, get length(){ return 0; }, clear: () => { log.push('clear'); } });
  const mkEl = () => ({ style:{}, dataset:{}, className:'', textContent:'', innerHTML:'', value:'',
    addEventListener:noop, removeEventListener:noop, appendChild:noop, removeChild:noop, setAttribute:noop, click:noop,
    getAttribute:()=>null, remove:noop, focus:noop, contains:()=>false, querySelector:()=>null, querySelectorAll:()=>[],
    classList:{ add:noop, remove:noop, toggle:noop, contains:()=>false } });
  const els = {};
  els.app = mkApp(mkEl);
  const net = { calls: [], routes: routes || {}, fallback: (opts && opts.fallback) || defaultFallback };
  const fetchStub = function(url, init){
    net.calls.push({ url: url, init: init });
    return new Promise(function(resolve, reject){
      if(init && init.signal) init.signal.addEventListener('abort', function(){ const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
      const q = net.routes[url];
      let next = q ? (q.length > 1 ? q.shift() : q[0]) : undefined;
      if(next === undefined && (!init || !init.method || init.method === 'GET')) next = net.fallback(url, init) || undefined;
      Promise.resolve().then(function(){
        if(next === undefined) return reject(new TypeError('no route'));
        if(next === 'HANG') return;
        if(next && typeof next.then === 'function') return next.then((v) => (v instanceof Error ? reject(v) : resolve(v)));
        const out = typeof next === 'function' ? next(init, url) : next;
        if(out instanceof Error) reject(out); else resolve(out);
      });
    });
  };
  const RealDate = Date;
  function FixedDate(...a){
    if(!new.target) return new RealDate(FIXED_NOW).toString();
    return a.length ? new RealDate(...a) : new RealDate(FIXED_NOW);
  }
  FixedDate.UTC = RealDate.UTC; FixedDate.parse = RealDate.parse; FixedDate.now = () => FIXED_NOW;
  FixedDate.prototype = RealDate.prototype;
  const downloads = [];
  const document = { addEventListener:noop, removeEventListener:noop,
    getElementById: (id) => (els[id] = els[id] || mkEl()),
    querySelector:()=>null, querySelectorAll:()=>[], createElement:()=>mkEl(), contains:()=>false,
    body: mkEl(), documentElement: { dataset:{}, style:{} }, activeElement: null };
  Object.defineProperty(document, 'cookie', { get: () => { access.cookie.push('get'); return ''; }, set: () => { access.cookie.push('set'); } });
  function FakeBlob(partsIn, o){ this.parts = partsIn; this.type = o && o.type; }
  const sandbox = {
    Date: FixedDate, console: { log:noop, warn:noop, error:noop, info:noop }, navigator: { userAgent:'tam-uxops1' },
    setTimeout: function(fn, ms){ if(ms === 10000) return 'api-timer'; return setTimeout(fn, ms); },
    clearTimeout: function(id){ if(id !== 'api-timer') clearTimeout(id); },
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    AbortController: AbortController, fetch: fetchStub, Blob: FakeBlob,
    URL: { createObjectURL: (b) => { downloads.push(b.parts.join('')); return 'blob:x'; }, revokeObjectURL: noop },
    localStorage: storageOf(access.local), sessionStorage: storageOf(access.session),
    addEventListener: noop, removeEventListener: noop, confirm: () => { access.url.push('confirm()'); return true; },
    location: { hash: '#/employees', search: '', pathname: '/', href: 'http://127.0.0.1/#/employees' },
    history: { replaceState: (a, b, u) => { access.url.push(String(u)); if(/^#/.test(String(u))) sandbox.location.hash = String(u); },
      pushState: (a, b, u) => { access.url.push(String(u)); if(/^#/.test(String(u))) sandbox.location.hash = String(u); } },
    matchMedia: ()=>({ matches:false, addEventListener:noop, addListener:noop }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    document: document
  };
  let n = 0;
  sandbox.crypto = { getRandomValues: function(a){ n++; for(let i = 0; i < a.length; i++) a[i] = (n * 37 + i * 11 + 171) & 255; return a; } };
  sandbox.window = sandbox; sandbox.self = sandbox; sandbox.globalThis = sandbox;
  vm.runInContext(src, vm.createContext(sandbox), { filename: 'tam-uxops1-runtime.js' });
  const rt = sandbox.__TAM__;
  rt.net = net; rt.access = access; rt.app = els.app; rt.downloads = downloads;
  rt.html = () => els.app.innerHTML;
  rt.state = () => rt.AuthBoot.snapshot().state;
  rt.run = () => rt.SessionBatch.snapshot().run;
  rt.statuses = () => (rt.run() ? rt.run().items.map((i) => i.status).join() : '');
  return rt;
}
const flush = async (n) => { for(let i = 0; i < (n || 12); i++) await new Promise((r) => setImmediate(r)); };
const posts = (rt, route) => rt.net.calls.filter((c) => c.init && c.init.method === 'POST' && c.url === route);
const bodyOf = (c) => JSON.parse(c.init.body);
function noStorage(rt, label){
  check(rt.access.local.length === 0 && rt.access.session.length === 0 && rt.access.cookie.length === 0
    && rt.access.url.every((u) => /^#\/[a-z]+$/.test(u) || u === '/'), label + ': no localStorage / sessionStorage / cookie use; the URL carries only a route');
}

async function boot(me, routes, opts){
  const rt = loadRuntime(Object.assign({ '/api/auth/me': [ok(me)] }, routes || {}), opts);
  await flush();
  return rt;
}
// The CEO on Payroll with `plans` listed, every plan of `ids` selected.
async function payroll(plans, ids, routes, opts){
  const rt = await boot(ME_CEO, Object.assign({ [LIST(MONTH)]: [ok({ payrollPlans: plans })] }, routes || {}), opts);
  rt.app.fire('swSectionPayroll', 'click'); await flush();
  rt.SessionBatch.selectAll(rt.SessionPayrollBatch.scope(), ids);
  return rt;
}

(async function main(){
  console.log('UX-OPS-1 batch operations runtime verification');

  // A. Bulk approve: partial success — Done, Skipped (amount changed), Failed (409); no confirmation.
  {
    const rt = await payroll([PA, PB, PC], [PA.id, PB.id, PC.id], {
      [DET(PA.id)]: [ok(det(PA))], [DET(PB.id)]: [ok(det(Object.assign({}, PB, { totalAmount: '5000001.00' })))], [DET(PC.id)]: [ok(det(PC))],
      [W.approve]: [ok(one(bumped(PA, 'Ready'))), err(409, 'conflict')]
    });
    check(rt.SessionPayrollBatch.eligible('approve').length === 3 && /id="swpBatchApprove"/.test(rt.html()), 'A. three plans selected; the batch bar offers Approve');
    rt.app.fire('swpBatchApprove', 'click'); await flush(40);
    const run = rt.run();
    check(run && rt.statuses() === 'done,skipped,failed', 'A. Approve runs per record: Done, Skipped, Failed (' + rt.statuses() + ')');
    check(run && /total changed/.test(run.items[1].reason) && /refused it/.test(run.items[2].reason), 'A. each result carries its reason');
    const a = posts(rt, W.approve);
    check(a.length === 2 && bodyOf(a[0]).id === PA.id && bodyOf(a[0]).expectedVersion === 1 && bodyOf(a[1]).id === PC.id,
      'A. only the two unchanged plans were sent, each with its own version (the skipped one never)');
    check(rt.SessionBatch.snapshot().proposal === null && !/id="swbConfirm"/.test(rt.html()), 'A. Approve (reversible) asks no confirmation');
    check(/Finished: 3 of 3/.test(rt.html()) && /id="swbDismiss"(?![^>]*disabled)/.test(rt.html()), 'A. the result card shows 3 of 3 and Close is enabled');
    noStorage(rt, 'A');
  }

  // B. Bulk commit: one confirmation with the authoritative total; a 503 leaves the outcome unknown,
  //    nothing more is sent, and Retry re-sends the SAME body and key after reconciling.
  {
    const rt = await payroll([PR, PR2], [PR.id, PR2.id], {
      [DET(PR.id)]: [ok(det(PR))], [DET(PR2.id)]: [ok(det(PR2))],
      [DRIFT(PR.id)]: [driftOk(PR.id, [])], [DRIFT(PR2.id)]: [driftOk(PR2.id, [])],
      [W.commit]: [err(503, 'unavailable'), ok(one(bumped(PR, 'Committed'))), ok(one(bumped(PR2, 'Committed')))]
    });
    await rt.SessionPayrollBatch.proposeCommit(); await flush();
    const p = rt.SessionBatch.snapshot().proposal;
    check(p && p.eligible.length === 2 && p.total === '1000000002499999.00' && /Commit payroll \(2\)/.test(rt.html()), 'B. one proposal: 2 plans, exact total 1000000002499999.00 (whole cents, no float)');
    check(/not an independent approval/.test(rt.html()) && /checked again just before it is sent/.test(rt.html()), 'B. the proposal carries the OD-1 note and the revalidation note');
    check(posts(rt, W.commit).length === 0, 'B. nothing is sent before Confirm');
    await rt.SessionBatch.confirm(); await flush(40);
    check(rt.statuses() === 'unknown,skipped' && rt.SessionBatch.hasUnknown(), 'B. the 503 leaves the first outcome unknown; the second is not started (' + rt.statuses() + ')');
    check(posts(rt, W.commit).length === 1, 'B. after an unknown outcome nothing further is sent');
    check(rt.SessionBatch.blocking() && !(await rt.SessionPayrollBatch.approve()) && !(await rt.SessionBatch.propose('x', () => ({}))),
      'B. while an outcome is unknown no other batch or proposal can start');
    rt.SessionBatch.dismiss(false);
    check(rt.run() !== null, 'B. Close needs the "I have checked" statement while an outcome is unknown');
    await rt.SessionBatch.retryUnknown(); await flush(40);
    const c = posts(rt, W.commit);
    check(c.length === 2 && c[0].init.body === c[1].init.body && bodyOf(c[1]).idempotencyKey === bodyOf(c[0]).idempotencyKey,
      'B. Retry reconciled, then re-sent exactly the same body and idempotency key (no new key for a timeout)');
    check(rt.run().items[0].status === 'done', 'B. the retried commit is Done');
    noStorage(rt, 'B');
  }

  // C. Stale version and changed amount at send time: Skipped, nothing sent.
  {
    const rt = await payroll([PR, PR2], [PR.id, PR2.id], {
      [DET(PR.id)]: [ok(det(PR)), ok(det(Object.assign({}, PR, { version: 4 })))],
      [DET(PR2.id)]: [ok(det(PR2)), ok(det(Object.assign({}, PR2, { totalAmount: '999999999999998.00' })))],
      [DRIFT(PR.id)]: [driftOk(PR.id, [])], [DRIFT(PR2.id)]: [driftOk(PR2.id, [])],
      [W.commit]: [ok(one(bumped(PR, 'Committed')))]
    });
    await rt.SessionPayrollBatch.proposeCommit(); await flush();
    await rt.SessionBatch.confirm(); await flush(40);
    check(rt.statuses() === 'skipped,skipped' && posts(rt, W.commit).length === 0, 'C. a new version and a changed total are both skipped; no commit is sent');
    check(/changed after you confirmed/.test(rt.run().items[0].reason) && /999[.,]999[.,]999[.,]999[.,]998/.test(rt.run().items[1].reason), 'C. the reason names the change');
  }

  // C2. Drift excluded from the proposal with its reason.
  {
    const rt = await payroll([PR, PR2], [PR.id, PR2.id], {
      [DET(PR.id)]: [ok(det(PR))], [DET(PR2.id)]: [ok(det(PR2))],
      [DRIFT(PR.id)]: [driftOk(PR.id, ['salary_changed'])], [DRIFT(PR2.id)]: [driftOk(PR2.id, [])]
    });
    await rt.SessionPayrollBatch.proposeCommit(); await flush();
    const p = rt.SessionBatch.snapshot().proposal;
    check(p && p.eligible.length === 1 && p.excluded.length === 1 && /salary or approved overtime changed/.test(p.excluded[0].reason) && p.total === '999999999999999.00',
      'C2. a drifted plan is excluded with its reason; the total covers only the eligible plan');
  }

  // D. Post to Finance: a duplicate found at send time is skipped, nothing posted.
  {
    const rt = await payroll([PK], [PK.id], {
      [DET(PK.id)]: [ok(det(PK))],
      [FIN(MONTH)]: [finOk([]), finOk([]), finOk([posting(hex('f'), PK, '777.00')])]
    });
    // The month's postings must be read for the plan to be eligible.
    await flush();
    check(rt.SessionPayrollBatch.eligible('post').length === 1, 'D. a Committed, unposted plan is eligible to post');
    await rt.SessionPayrollBatch.proposePost(); await flush();
    await rt.SessionBatch.confirm(); await flush(40);
    check(rt.statuses() === 'skipped' && /Already posted/.test(rt.run().items[0].reason) && posts(rt, FWP).length === 0,
      'D. a posting that appeared meanwhile is skipped: no duplicate posting is sent');
  }

  // E. Cancel stops after the record in flight.
  {
    const gate = deferred();
    const rt = await payroll([PA, PC, PB], [PA.id, PC.id, PB.id], {
      [DET(PA.id)]: [gate.promise], [DET(PC.id)]: [ok(det(PC))], [DET(PB.id)]: [ok(det(PB))],
      [W.approve]: [ok(one(bumped(PA, 'Ready')))]
    });
    const started = rt.SessionPayrollBatch.approve(); await flush();
    check(rt.SessionBatch.active() && /id="swbCancel"/.test(rt.html()), 'E. while running, Cancel is offered');
    rt.SessionBatch.cancel(); await flush();
    check(/Stopping after this record/.test(rt.html()), 'E. Cancel says it stops after the record in flight');
    gate.resolve(ok(det(PA))); await started; await flush(40);
    check(rt.statuses() === 'done,skipped,skipped' && posts(rt, W.approve).length === 1 && /cancelled/.test(rt.run().items[1].reason),
      'E. the record in flight finished (Done); the rest were not started (' + rt.statuses() + ')');
  }

  // F. Interrupted batch: the session ends mid-batch; nothing more is sent, everything is forgotten.
  {
    const rt = await payroll([PA, PC], [PA.id, PC.id], {
      [DET(PA.id)]: [ok(det(PA))], [DET(PC.id)]: [ok(det(PC))],
      [W.approve]: [err(401, 'unauthenticated')]
    });
    await rt.SessionPayrollBatch.approve(); await flush(40);
    check(rt.state() !== rt.AUTH_STATES.AUTHENTICATED && posts(rt, W.approve).length === 1, 'F. a 401 ends the session; the second record is never sent');
    check(rt.run() === null && rt.SessionBatch.selected(rt.SessionPayrollBatch.scope()).length === 0, 'F. the batch, its intents and the selection are forgotten (memory only)');
    noStorage(rt, 'F');
  }

  // G. One batch at a time; the 100-record cap.
  {
    const gate = deferred();
    const rt = await payroll([PA], [PA.id], { [DET(PA.id)]: [gate.promise], [W.approve]: [ok(one(bumped(PA, 'Ready')))] });
    const first = rt.SessionPayrollBatch.approve(); await flush();
    const second = await rt.SessionBatch.start('approve', 'x', [{ id: 'z', label: 'z' }], { step: async () => ({ status: 'done', reason: '' }) });
    check(second === false, 'G. a second batch cannot start while one runs');
    gate.resolve(ok(det(PA))); await first; await flush(20);
    rt.SessionBatch.dismiss(true);
    const many = Array.from({ length: 101 }, (_, i) => ({ id: 'id' + i, label: 'r' + i }));
    const refused = await rt.SessionBatch.start('approve', 'x', many, { step: async () => ({ status: 'done', reason: '' }) });
    check(refused === false && rt.run() === null, 'G. 101 records are refused (cap ' + rt.SESSION_BATCH_MAX + ')');
    rt.SessionBatch.selectAll('payments', many.map((m) => m.id));
    check(rt.SessionBatch.selected('payments').length === 100, 'G. a selection holds at most 100 records');
  }

  // H. The Employee: no batch, no selection, no Payments reads; a 403 per record is a Failed record.
  {
    const rt = await boot(ME_EMP, { '/api/employee?id=emp_srv_1': [ok({ employee: { id: 'emp_srv_1', employeeCode: 'EMP-777', fullName: 'Fabricated Self', jobTitle: null, department: null,
      employmentStatus: 'Active', joinDate: null, contactEmail: null, phone: null, monthlyBaseSalary: '1000000.00' } })] });
    const started = await rt.SessionBatch.start('approve', 'x', [{ id: 'z', label: 'z' }], { step: async () => ({ status: 'done', reason: '' }) });
    const proposed = await rt.SessionBatch.propose('x', () => ({ eligible: [] }));
    rt.SessionPayments.show(true);
    check(started === false && proposed === false && !rt.SessionPayments.isOpen(), 'H. an Employee can start no batch, no proposal and cannot open Payments');
    check(!/swpPickAll|swbConfirm|swyRecordBtn|swEmpExport/.test(rt.html()) && !rt.net.calls.some((c) => /finance-(postings|executions|requests)/.test(c.url)),
      'H. no batch control is rendered and no Finance read is made for an Employee');
  }
  {
    const rt = await payroll([PA], [PA.id], { [DET(PA.id)]: [ok(det(PA))], [W.approve]: [err(403, 'forbidden')] });
    await rt.SessionPayrollBatch.approve(); await flush(40);
    check(rt.statuses() === 'failed' && /permission/.test(rt.run().items[0].reason) && rt.state() === rt.AUTH_STATES.AUTHENTICATED,
      'H. a 403 on one record is Failed with "no permission"; the session stays');
  }

  // P. Payments: the queue, one date and method, the acknowledgement, a duplicate and an unknown outcome.
  {
    const FP = posting(hex('a'), PK, '777.00');
    const FPX = posting(hex('b'), PA, '123.00');                                  // conflicting: PA is not Committed
    const REQ = fr(hex('c'));
    const reqs = (init, url) => {
      const m = /from=([0-9-]+)&to=([0-9-]+)/.exec(url);
      return ok({ financeRequests: REQ.documentDate >= m[1] && REQ.documentDate <= m[2] ? [REQ] : [] });
    };
    const fallback = (url, init) => (/^\/api\/finance-requests\?from=/.test(url) ? reqs(init, url) : defaultFallback(url));
    const paid = Object.assign({}, REQ, { status: 'Paid', version: 4, payment: { financeTransactionId: hex('9'), paidOn: '2031-04-14', paymentMethod: 'bankTransfer', paidByUserId: U, paidAt: AT } });
    const rt = await boot(ME_CEO, {
      [LIST(MONTH)]: [ok({ payrollPlans: [PA, PK] })],
      [FIN(MONTH)]: [finOk([FP, FPX])],
      [EXE(MONTH)]: [exeOk([])],
      [RQ(REQ.id)]: [ok({ financeRequest: REQ }), ok({ financeRequest: REQ }), ok({ financeRequest: REQ }), ok({ financeRequest: REQ }), ok({ financeRequest: paid })],
      [EXW]: [ok({ financeExecution: execution(hex('d'), FP, '2031-04-14', 'bankTransfer') })],
      [RQPAY]: [NETFAIL(), ok({ financeRequest: paid })]
    }, { fallback: fallback });
    rt.app.fire('swSectionPayments', 'click'); await flush(60);
    const s = rt.SessionPaymentsStore.snapshot();
    const ids = s.rows.map((r) => r.id + ':' + r.eligible).sort().join();
    check(ids === ['fp:' + FP.id + ':true', 'fp:' + FPX.id + ':false', 'fr:' + REQ.id + ':true'].sort().join(),
      'P. the queue lists the posted-unpaid plan and the approved request; a conflicting posting is listed but never eligible');
    check(/Payroll months read/.test(rt.html()) && /does not send money|moves no money|does not send/.test(rt.html()), 'P. the page says it records payments made outside TAM OS');
    rt.SessionBatch.selectAll('payments', s.rows.filter((r) => r.eligible).map((r) => r.id));
    rt.SessionPayments.setDraft('method', '');
    check((await rt.SessionPayments.propose()) === false && rt.SessionPaymentsStore.snapshot().missing.join() === 'method', 'P. no method: nothing is proposed');
    rt.SessionPayments.setDraft('date', '2031-04-16');
    rt.SessionPayments.setDraft('method', 'bankTransfer');
    check((await rt.SessionPayments.propose()) === false, 'P. a date after today (Jakarta) is refused');
    rt.SessionPayments.setDraft('date', '2031-04-14');
    await rt.SessionPayments.propose(); await flush();
    const p = rt.SessionBatch.snapshot().proposal;
    check(p && p.eligible.length === 2 && p.total === '750777.00' && p.needsAck, 'P. one proposal: 2 payments, exact total 750777.00, acknowledgement required');
    check((await rt.SessionBatch.confirm()) === false && posts(rt, EXW).length === 0, 'P. without the acknowledgement nothing is sent');
    rt.SessionBatch.setAck(true);
    await rt.SessionBatch.confirm(); await flush(80);
    // Rows run oldest first: the request (14 days) before the April payroll posting (due at month end).
    check(rt.statuses() === 'unknown,skipped' && /earlier outcome is unknown/.test(rt.run().items[1].reason) && posts(rt, EXW).length === 0,
      'P. the network failure on the request leaves it unknown; the batch stops and the posting is not started (' + rt.statuses() + ')');
    await rt.SessionBatch.retryUnknown(); await flush(80);
    const pay = posts(rt, RQPAY);
    check(pay.length === 2 && pay[0].init.body === pay[1].init.body && rt.run().items[0].status === 'done',
      'P. Retry reconciled, then re-sent exactly the same payment body and key: Done');
    check(rt.run().items[1].status === 'skipped' && posts(rt, EXW).length === 0, 'P. the not-started record is never replayed by Retry (a partial batch is not blindly replayed)');
    rt.SessionBatch.dismiss(true); await flush(60);
    rt.SessionBatch.selectAll('payments', ['fp:' + FP.id]);
    await rt.SessionPayments.propose(); await flush();
    rt.SessionBatch.setAck(true);
    await rt.SessionBatch.confirm(); await flush(80);
    const ex = posts(rt, EXW);
    check(rt.statuses() === 'done' && ex.length === 1 && bodyOf(ex[0]).executedOn === '2031-04-14' && bodyOf(ex[0]).paymentMethod === 'bankTransfer' && bodyOf(ex[0]).expectedAmount === '777.00',
      'P. a new, confirmed batch records the posting with the one date, the one method and its exact amount');
    noStorage(rt, 'P');
  }

  // P2. Duplicate payment: a payment recorded meanwhile is skipped, nothing recorded.
  {
    const FP = posting(hex('a'), PK, '777.00');
    const rt = await boot(ME_CEO, {
      [LIST(MONTH)]: [ok({ payrollPlans: [PK] })],
      [FIN(MONTH)]: [finOk([FP])],
      [EXE(MONTH)]: [exeOk([]), exeOk([]), exeOk([execution(hex('d'), FP, '2031-04-10', 'cash')])]
    });
    rt.app.fire('swSectionPayments', 'click'); await flush(60);
    rt.SessionBatch.selectAll('payments', ['fp:' + FP.id]);
    rt.SessionPayments.setDraft('method', 'bankTransfer');
    await rt.SessionPayments.propose(); await flush();
    rt.SessionBatch.setAck(true);
    await rt.SessionBatch.confirm(); await flush(60);
    check(rt.statuses() === 'skipped' && /already recorded/.test(rt.run().items[0].reason) && posts(rt, EXW).length === 0,
      'P2. a payment recorded meanwhile is skipped: no duplicate payment is sent');
  }

  // O. Overtime worksheet: an ambiguous create is never re-sent; Check again finds it.
  {
    const NEW = { id: hex('e'), employeeId: 'e_1', monthKey: MONTH, overtimeDate: '2031-04-03', hours: '2.50', workDescription: 'Fabricated task', notes: null, status: 'Draft', version: 1 };
    let saved = false;
    const rt = await boot(ME_CEO, {
      [OT(MONTH)]: [() => ok({ overtimeRecords: saved ? [NEW] : [] })],
      '/api/employees?archived=1': [ok({ employees: [E1, E2] })],
      [OTW.create]: [() => { saved = true; return NETFAIL(); }]
    });
    rt.app.fire('swSectionOvertime', 'click'); await flush(30);
    rt.SessionOvertimeSheet.open(MONTH);
    rt.SessionOvertimeSheet.set('e_1', 'hours', '2.50');
    rt.SessionOvertimeSheet.set('e_1', 'overtimeDate', '2031-04-03');
    rt.SessionOvertimeSheet.set('e_1', 'workDescription', 'Fabricated task');
    rt.SessionOvertimeSheet.set('e_2', 'hours', 'abc');
    const bad = await rt.SessionOvertimeBatch.save(false);
    check(bad.started === false && bad.invalid === 1 && posts(rt, OTW.create).length === 0, 'O. an invalid row blocks the save; nothing is sent (row-level validation)');
    rt.SessionOvertimeSheet.set('e_2', 'hours', '');
    saved = false;
    // The create fails on the network AFTER the server stored it: the read-back right away still misses it.
    rt.net.routes[OT(MONTH)] = [ok({ overtimeRecords: [] }), ok({ overtimeRecords: [] }), () => ok({ overtimeRecords: saved ? [NEW] : [] })];
    await rt.SessionOvertimeBatch.save(false); await flush(40);
    check(rt.statuses() === 'unknown' && /never re-sent automatically/.test(rt.run().items[0].reason), 'O. an ambiguous create is Outcome unknown and says it is never re-sent');
    check(!rt.run().retryable && !/id="swbRetry"/.test(rt.html()), 'O. no Retry is offered for an overtime create (it has no key)');
    await rt.SessionBatch.retryUnknown(); await flush(20);
    check(posts(rt, OTW.create).length === 1, 'O. the create was sent exactly once');
    await rt.SessionBatch.recheck(); await flush(40);
    check(rt.statuses() === 'done' && posts(rt, OTW.create).length === 1, 'O. Check again (reads only) finds the saved Draft: Done, still one create');
    noStorage(rt, 'O');
  }

  // R. F-01 (independent review, 2 December 2026): overlapping worksheet submissions. A stateful fabricated
  //    overtime server counts every create, holds the records and values each approval; "payroll overtime"
  //    is the sum of an employee's Approved valuations for the month — what payroll pays (Base + Approved
  //    Overtime). One worksheet intent may send at most ONE create per row.
  {
    const SALARY = { e_1: '6400000.00', e_2: '8000000.00' };   // 40,000.00 and 50,000.00 per hour
    const ROWS = [['e_1', '2.50', '2031-04-03', 'Fabricated task A'], ['e_2', '1.00', '2031-04-04', 'Fabricated task B']];
    const EXPECT = { e_1: '100000.00', e_2: '50000.00' };
    function otServer(){
      const S = { records: [], creates: [], monthReads: 0, gate: null, failRead: null, failCreate: null, seq: 0, steps: [], approves: [], failStep: null, failApprove: null, guarded: [] };
      const view = (r) => ({ id: r.id, employeeId: r.employeeId, monthKey: r.monthKey, overtimeDate: r.overtimeDate, hours: r.hours,
        workDescription: r.workDescription, notes: r.notes, status: r.status, version: r.version });
      const amount = (r) => { const h = r.hours.split('.'); return String(Number(SALARY[r.employeeId].split('.')[0]) / 160 * (+h[0] * 100 + +h[1]) / 100) + '.00'; };
      const valuation = (r) => ({ amount: r.frozen || amount(r), hours: r.hours, id: r.id, kind: r.status === 'Approved' ? 'approved' : 'preview',
        method: 'TAM-OT-1', monthlySalaryBasis: SALARY[r.employeeId], standardMonthlyHours: '160.00' });
      const find = (id) => S.records.filter((r) => r.id === id)[0];
      const monthBody = (m) => ok({ overtimeRecords: S.records.filter((r) => r.monthKey === m).map(view) });
      // `gate` holds the month read number `at` until gate.d resolves; `failRead(n)` answers read n with a 500.
      S.fallback = function(url){
        let m = /^\/api\/overtime-records\?month=(\d{4}-\d{2})$/.exec(url);
        if(m){
          const n = ++S.monthReads;
          if(S.failRead && S.failRead(n)) return err(500, 'internal');
          if(S.gate && n === S.gate.at){ S.gate.held = true; return S.gate.d.promise.then(() => monthBody(m[1])); }
          return monthBody(m[1]);
        }
        m = /^\/api\/overtime-record\?id=([0-9a-f]{32})$/.exec(url);
        if(m){ const r = find(m[1]); return r ? ok({ overtimeRecord: view(r) }) : err(404, 'not_found'); }
        m = /^\/api\/overtime-record\/valuation\?id=([0-9a-f]{32})$/.exec(url);
        if(m){ const r = find(m[1]); return r ? ok({ overtimeValuation: valuation(r) }) : err(404, 'not_found'); }
        return defaultFallback(url);
      };
      // failStep(to, id): 'refuse' (409, unchanged) | a promise (the transition waits for it). F-03.
      const step = (from, to) => [function(init){
        const b = JSON.parse(init.body); const r = find(b.id);
        S.steps.push({ to: to, id: b.id });
        const apply = () => {
          if(!r || r.status !== from || r.version !== b.expectedVersion) return err(409, 'conflict');
          r.status = to; r.version++;
          return ok({ overtimeRecord: view(r) });
        };
        const mode = S.failStep ? S.failStep(to, b.id) : null;
        if(mode === 'refuse') return err(409, 'conflict');
        if(mode && typeof mode.then === 'function') return mode.then(apply);
        return apply();
      }];
      // failCreate(n, body): 'refuse' (409, nothing stored) | 'stored-lost' (stored, the answer lost) | a promise (answer held).
      S.routes = {
        '/api/employees?archived=1': [ok({ employees: [E1, E2] })],
        [OTW.create]: [function(init){
          const b = JSON.parse(init.body); S.creates.push(b);
          const mode = S.failCreate ? S.failCreate(S.creates.length, b) : null;
          if(mode === 'refuse') return err(409, 'conflict');
          S.seq++;
          const r = { id: S.seq.toString(16).padStart(32, '0'), employeeId: b.employeeId, monthKey: b.monthKey, overtimeDate: b.overtimeDate || null,
            hours: b.hours, workDescription: b.workDescription || null, notes: b.notes || null, status: 'Draft', version: 1 };
          S.records.push(r);
          if(mode === 'stored-lost') return NETFAIL();
          if(mode && typeof mode.then === 'function') return mode.then(() => ok({ overtimeRecord: view(r) }));
          return ok({ overtimeRecord: view(r) });
        }],
        '/api/overtime-records/submit': step('Draft', 'Submitted'),
        '/api/overtime-records/review': step('Submitted', 'Reviewed'),
        // failApprove(id): 'refuse' (409) | 'applied-lost' (approved, the answer lost) | 'lost' (not applied, no answer). F-03.
        '/api/overtime-records/approve': [function(init){
          const b = JSON.parse(init.body); const r = find(b.id);
          S.approves.push(b);
          const mode = S.failApprove ? S.failApprove(b.id) : null;
          if(mode === 'refuse' || mode === 'lost') return mode === 'lost' ? NETFAIL() : err(409, 'conflict');
          if(!r || r.status !== 'Reviewed' || r.version !== b.expectedVersion || amount(r) !== b.expectedAmount) return err(409, 'conflict');
          // F-04: as the real server, refused while an equivalent record (employee, month, day, hours) is Approved.
          if(S.records.some((o) => o.id !== r.id && o.status === 'Approved' && o.employeeId === r.employeeId && o.monthKey === r.monthKey && o.hours === r.hours
            && (o.overtimeDate || null) === (r.overtimeDate || null))){ S.guarded.push(b.id); return err(409, 'conflict'); }
          r.status = 'Approved'; r.version++; r.frozen = amount(r);
          if(mode === 'applied-lost') return NETFAIL();
          return ok({ overtimeRecord: view(r), overtimeValuation: valuation(r) });
        }]
      };
      S.count = (emp) => S.records.filter((r) => !emp || r.employeeId === emp).length;
      S.approveRemaining = () => S.records.forEach((r) => { if(r.status !== 'Approved'){ r.frozen = amount(r); r.status = 'Approved'; r.version++; } });
      S.payroll = (emp) => { let c = BigInt(0); S.records.forEach((r) => { if(r.employeeId === emp && r.status === 'Approved') c += BigInt(r.frozen.split('.')[0]) * BigInt(100); });
        const s = c.toString().padStart(3, '0'); return s.slice(0, -2) + '.' + s.slice(-2); };
      S.createsOf = (emp) => S.creates.filter((b) => b.employeeId === emp).length;
      S.arm = (offset) => { S.gate = { at: S.monthReads + offset, d: deferred(), held: false }; return S.gate; };
      S.amount = amount; S.find = find;
      return S;
    }
    function fill(rt, rows){
      rows.forEach((x) => { rt.SessionOvertimeSheet.set(x[0], 'hours', x[1]); rt.SessionOvertimeSheet.set(x[0], 'overtimeDate', x[2]); rt.SessionOvertimeSheet.set(x[0], 'workDescription', x[3]); });
    }
    async function sheet(S, rows){
      const rt = await boot(ME_CEO, S.routes, { fallback: S.fallback });
      rt.app.fire('swSectionOvertime', 'click'); await flush(30);
      rt.SessionOvertimeSheet.open(MONTH);
      fill(rt, rows || ROWS);
      return rt;
    }
    // Settles the month: an open approval proposal is Confirmed through the CEO's own flow; every record
    // still pending is then valued and approved by the fabricated server, as a later approval of entries
    // that look legitimate would be. What payroll then pays for the month is the financial consequence.
    async function settle(rt, S){
      for(let i = 0; i < 4; i++){
        await flush(60);
        if(!rt.SessionBatch.snapshot().proposal) break;
        if(!(await rt.SessionBatch.confirm())) rt.SessionBatch.cancelProposal();
      }
      await flush(40);
      S.approveRemaining();
    }
    const oneEach = (S, label) => {
      check(S.creates.length === 2 && S.createsOf('e_1') === 1 && S.createsOf('e_2') === 1,
        label + ': exactly one create per submitted row (' + S.creates.length + ' creates: e_1 ' + S.createsOf('e_1') + ', e_2 ' + S.createsOf('e_2') + ')');
      check(S.count() === 2 && S.count('e_1') === 1 && S.count('e_2') === 1, label + ': one overtime record per row on the server (' + S.count() + ' records)');
      const b1 = S.creates.filter((b) => b.employeeId === 'e_1')[0], b2 = S.creates.filter((b) => b.employeeId === 'e_2')[0];
      check(!!b1 && !!b2 && b1.monthKey === MONTH && b1.hours === '2.50' && b1.overtimeDate === '2031-04-03' && b1.workDescription === 'Fabricated task A'
        && b2.monthKey === MONTH && b2.hours === '1.00' && b2.overtimeDate === '2031-04-04' && b2.workDescription === 'Fabricated task B',
        label + ': each create carries its own employee, period and worksheet values');
    };
    const money = async (rt, S, label) => {
      await settle(rt, S);
      check(S.payroll('e_1') === EXPECT.e_1 && S.payroll('e_2') === EXPECT.e_2,
        label + ': payroll overtime once every record of the month is approved is exact — e_1 ' + S.payroll('e_1') + ' (expected ' + EXPECT.e_1 + '), e_2 ' + S.payroll('e_2') + ' (expected ' + EXPECT.e_2 + '); no duplicate settlement');
    };
    // Two overlapping submissions: the second's month read is held until the first batch completed and
    // cleared the worksheet (the reviewer's reproduction), then released.
    async function overlap(first, second, label){
      const S = otServer();
      const rt = await sheet(S);
      const gate = S.arm(2);
      const p1 = rt.SessionOvertimeBatch.save(first);
      const p2 = rt.SessionOvertimeBatch.save(second);
      await flush(120);
      gate.d.resolve();
      const r1 = await p1, r2 = await p2;
      await flush(60);
      check(r1.started === true && r2.started === false, label + ': the first submission runs; the overlapping one is refused at once (' + JSON.stringify(r2) + ')');
      oneEach(S, label);
      return { rt: rt, S: S };
    }

    // R1. Overlapping Save as drafts.
    { const x = await overlap(false, false, 'R1 drafts+drafts'); await money(x.rt, x.S, 'R1 drafts+drafts');
      // R8. A legitimate later submission still works: a second entry for e_1, saved and approved.
      fill(x.rt, [['e_1', '1.25', '2031-04-20', 'Fabricated task C']]);
      const r = await x.rt.SessionOvertimeBatch.save(true); await flush(80);
      if(x.rt.SessionBatch.snapshot().proposal){ await x.rt.SessionBatch.confirm(); await flush(80); }
      check(r.started === true && x.S.creates.length === 3 && x.S.count('e_1') === 2 && x.S.payroll('e_1') === '150000.00',
        'R8. a later, legitimate worksheet submission is accepted and approved (3 creates, e_1 payroll overtime ' + x.S.payroll('e_1') + ')');
      noStorage(x.rt, 'R1/R8'); }
    // R2. Overlapping Save and approve.
    { const x = await overlap(true, true, 'R2 approve+approve'); await money(x.rt, x.S, 'R2 approve+approve'); }
    // R3. Save as drafts, then immediately Save and approve.
    { const x = await overlap(false, true, 'R3 drafts+approve'); await money(x.rt, x.S, 'R3 drafts+approve'); }
    // R4. Save and approve, then immediately Save as drafts.
    { const x = await overlap(true, false, 'R4 approve+drafts'); await money(x.rt, x.S, 'R4 approve+drafts'); }

    // R5. Stale submission contexts while the month read is delayed.
    { // (a) the worksheet is replaced (sign-out clears it) during the read: nothing is sent.
      const S = otServer(); const rt = await sheet(S);
      const gate = S.arm(1);
      const p = rt.SessionOvertimeBatch.save(false); await flush(20);
      check(gate.held === true, 'R5a. the submission is waiting for its month read');
      rt.SessionOvertimeSheet.clear();
      gate.d.resolve(); const r = await p; await flush(40);
      check(r.started === false && S.creates.length === 0, 'R5a. a worksheet replaced during the read: the stale submission sends nothing (' + S.creates.length + ' creates)');
    }
    { // (b) the batch state is reset (principal change) during the read: the reservation is gone, nothing is sent.
      const S = otServer(); const rt = await sheet(S);
      const gate = S.arm(1);
      const p = rt.SessionOvertimeBatch.save(true); await flush(20);
      rt.SessionBatch.clear();
      gate.d.resolve(); const r = await p; await flush(40);
      check(r.started === false && S.creates.length === 0, 'R5b. a reset during the read invalidates the submission: nothing is sent (' + S.creates.length + ' creates)');
    }
    { // (c) a value typed while the read is delayed is the value sent — once.
      const S = otServer(); const rt = await sheet(S);
      const gate = S.arm(1);
      const p = rt.SessionOvertimeBatch.save(false); await flush(20);
      rt.SessionOvertimeSheet.set('e_2', 'hours', '1.00');
      gate.d.resolve(); await p; await flush(40);
      oneEach(S, 'R5c delayed read');
    }

    // R6. Repainting and navigation while a submission is active.
    {
      const S = otServer(); const rt = await sheet(S);
      const gate = S.arm(1);
      const p = rt.SessionOvertimeBatch.save(false); await flush(20);
      rt.render(); rt.render(); await flush(5);
      check(rt.SessionBatch.active() === true, 'R6. repainting keeps the submission active (reservation held)');
      rt.app.fire('swSectionPayroll', 'click'); await flush(10);
      check(rt.SessionOvertimeStore.snapshot().open === true && rt.SessionPayrollStore.snapshot().open !== true, 'R6. navigation is refused while the submission is active');
      rt.SessionOvertimeSheet.open('2031-05');
      check(rt.SessionOvertimeSheet.snapshot().month === MONTH, 'R6. the worksheet cannot be replaced by another month meanwhile');
      const again = await rt.SessionOvertimeBatch.save(true);
      check(again.started === false, 'R6. a second submission during the read is refused');
      gate.d.resolve(); await p; await flush(60);
      oneEach(S, 'R6 repaint/navigation');
      check(rt.SessionBatch.active() === false, 'R6. the reservation is released when the batch completes');
    }

    // R7. Failed requests, cancellation and ambiguous creates release the reservation safely.
    { // (a) the month read fails: nothing sent, the reservation released, the next save works.
      const S = otServer(); const rt = await sheet(S);
      const at = S.monthReads + 1; S.failRead = (n) => n === at;
      const r = await rt.SessionOvertimeBatch.save(false); await flush(20);
      check(r.started === false && r.readFailed === true && S.creates.length === 0 && rt.SessionBatch.active() === false, 'R7a. a failed month read sends nothing and releases the reservation');
      S.failRead = null;
      const r2 = await rt.SessionOvertimeBatch.save(false); await flush(60);
      check(r2.started === true, 'R7a. the next save starts');
      oneEach(S, 'R7a after a failed read');
    }
    { // (b) a refused create: that row Failed and kept; a later save sends only it.
      const S = otServer(); const rt = await sheet(S);
      S.failCreate = (n) => (n === 1 ? 'refuse' : null);
      await rt.SessionOvertimeBatch.save(false); await flush(60);
      check(rt.statuses() === 'failed,done' && S.creates.length === 2 && S.count() === 1, 'R7b. a refused create is Failed, the other row Done (' + rt.statuses() + ')');
      await rt.SessionOvertimeBatch.save(false); await flush(60);
      check(S.creates.length === 3 && S.createsOf('e_2') === 1 && S.count() === 2 && S.count('e_1') === 1, 'R7b. the next save sends only the failed row (3 creates, 2 records)');
    }
    { // (c) cancellation: the record in flight finishes, the rest is not started, the next save sends only it.
      const S = otServer(); const rt = await sheet(S);
      const hold = deferred(); S.failCreate = (n) => (n === 1 ? hold.promise : null);
      const p = rt.SessionOvertimeBatch.save(false); await flush(30);
      rt.SessionBatch.cancel(); hold.resolve(); await p; await flush(40);
      check(rt.statuses() === 'done,skipped' && S.creates.length === 1, 'R7c. Cancel stops after the record in flight (' + rt.statuses() + ', ' + S.creates.length + ' create)');
      await rt.SessionOvertimeBatch.save(false); await flush(60);
      oneEach(S, 'R7c after cancel');
    }
    { // (d) an ambiguous create proven by the read-back: Done, never re-sent.
      const S = otServer(); const rt = await sheet(S);
      S.failCreate = (n) => (n === 1 ? 'stored-lost' : null);
      await rt.SessionOvertimeBatch.save(false); await flush(60);
      check(rt.statuses() === 'done,done', 'R7d. a lost answer proven by the month read-back is Done (' + rt.statuses() + ')');
      oneEach(S, 'R7d ambiguous create');
    }
    { // (e) an ambiguous create that cannot be read back: Outcome unknown, the batch stops, nothing re-sent;
      //     a new save is refused until it is checked; after Check again only the unsent row is sent.
      const S = otServer(); const rt = await sheet(S);
      S.failCreate = (n) => (n === 1 ? 'stored-lost' : null);
      const readBack = S.monthReads + 2; S.failRead = (n) => n === readBack;
      await rt.SessionOvertimeBatch.save(false); await flush(60);
      check(rt.statuses() === 'unknown,skipped' && S.creates.length === 1, 'R7e. an unprovable create is Outcome unknown and stops the batch (' + rt.statuses() + ')');
      const refused = await rt.SessionOvertimeBatch.save(false); await flush(20);
      check(refused.started === false && S.creates.length === 1, 'R7e. no new submission while the outcome is unknown; nothing re-sent');
      S.failRead = null;
      await rt.SessionBatch.recheck(); await flush(40);
      check(rt.statuses() === 'done,skipped', 'R7e. Check again proves the record (' + rt.statuses() + ')');
      rt.SessionBatch.dismiss(true);
      await rt.SessionOvertimeBatch.save(false); await flush(60);
      oneEach(S, 'R7e after Check again');
      await money(rt, S, 'R7e');
    }
    // The reservation's structure: taken synchronously before the first await, shared by both worksheet
    // actions and "Approve selected", consumed by the batch start and released on every other exit.
    {
      const ob = fs.readFileSync(path.join(root, 'js', 'core', 'session-overtime-batch.js'), 'utf8');
      const save = ob.slice(ob.indexOf('async save(approveAfter){'), ob.indexOf('async approveSelected(){'));
      check(/^async save\(approveAfter\)\{\s*const token = SessionBatch\.reserve\(\);/.test(save) && save.indexOf('await') > save.indexOf('SessionBatch.reserve()')
        && /\}\s*finally\s*\{\s*SessionBatch\.release\(token\);\s*\}/.test(save) && /SessionBatch\.start\([^;]*, token\)/.test(save),
        'R. save() reserves before its first await, starts with the reservation and releases it in finally');
      const ap = ob.slice(ob.indexOf('async approveSelected(){'));
      check(/SessionBatch\.reserve\(\)/.test(ap) && /finally\s*\{\s*SessionBatch\.release\(token\);\s*\}/.test(ap), 'R. Approve selected shares the same reservation');
    }

    // S. F-03 (2 December 2026): "Approve selected" over existing records. A record's lifecycle status is
    //    domain data the prepare step compares; the batch's own item status is execution state that
    //    SessionBatch.start sets to Waiting — one must never stand in for the other. Every scenario asserts
    //    what reached the fabricated server: transition and approval requests per record, persisted
    //    statuses, and the payroll overtime each employee is paid (the sum of Approved valuations).
    {
      const VER = { Draft: 1, Submitted: 2, Reviewed: 3, Approved: 4, Rejected: 3 };
      const seed = (S, emp, hours, status) => {
        S.seq++;
        const r = { id: S.seq.toString(16).padStart(32, '0'), employeeId: emp, monthKey: MONTH, overtimeDate: null, hours: hours,
          workDescription: 'Fabricated seeded entry', notes: null, status: status, version: VER[status] };
        if(status === 'Approved') r.frozen = S.amount(r);
        S.records.push(r);
        return r;
      };
      const stepsOf = (S, to, id) => S.steps.filter((x) => x.to === to && (!id || x.id === id)).length;
      const approvesOf = (S, id) => S.approves.filter((b) => b.id === id).length;
      const proposalOf = (rt) => rt.SessionBatch.snapshot().proposal;
      async function listed(S){
        const rt = await boot(ME_CEO, S.routes, { fallback: S.fallback });
        rt.app.fire('swSectionOvertime', 'click'); await flush(40);
        return rt;
      }
      // The CEO's own flow: "select every record that needs a decision", then "Approve selected".
      async function pickAll(rt){
        const all = rt.app.querySelector('#swoPickAll');
        if(all){ all.checked = true; rt.app.fire('swoPickAll', 'change'); }
        await flush(10);
      }
      async function approveClick(rt){ const fired = rt.app.fire('swoBatchApprove', 'click'); await flush(150); return fired; }
      const payroll = (S, e1, e2, label) => check(S.payroll('e_1') === e1 && S.payroll('e_2') === e2,
        label + ': payroll overtime exact — e_1 ' + S.payroll('e_1') + ' (expected ' + e1 + '), e_2 ' + S.payroll('e_2') + ' (expected ' + e2 + ')');

      // S1. Several eligible records (Submitted and Reviewed): each is prepared, proposed with its exact
      //     amount and, after Confirm, approved exactly once.
      {
        const S = otServer();
        const a = seed(S, 'e_1', '2.50', 'Submitted'), b = seed(S, 'e_2', '1.00', 'Reviewed'), c = seed(S, 'e_1', '0.50', 'Submitted');
        const rt = await listed(S);
        await pickAll(rt);
        const fired = await approveClick(rt);
        const p = proposalOf(rt);
        check(fired === 'fired' && !!p && p.eligible.length === 3 && p.excluded.length === 0 && p.total === '170000.00',
          'S1. every selected eligible record is prepared and proposed: 3 records, exact total 170000.00 (' + (p ? p.eligible.length + ' eligible, ' + p.excluded.length + ' excluded' + (p.excluded[0] ? ' — ' + p.excluded[0].reason : '') + ', total ' + p.total : 'no proposal') + ')');
        check(S.approves.length === 0, 'S1. nothing is approved before Confirm');
        await rt.SessionBatch.confirm(); await flush(150);
        check(rt.statuses() === 'done,done,done' && S.approves.length === 3 && approvesOf(S, a.id) === 1 && approvesOf(S, b.id) === 1 && approvesOf(S, c.id) === 1,
          'S1. Confirm approves each record exactly once (' + rt.statuses() + '; ' + S.approves.length + ' approve requests)');
        check(S.approves.every((x) => x.expectedAmount === S.amount(S.find(x.id))) && [a, b, c].every((r) => r.status === 'Approved'),
          'S1. each approval carries its own record, version and confirmed amount; all three are Approved on the server');
        check(stepsOf(S, 'Submitted') === 0 && stepsOf(S, 'Reviewed') === 2 && stepsOf(S, 'Reviewed', a.id) === 1 && stepsOf(S, 'Reviewed', c.id) === 1 && stepsOf(S, 'Reviewed', b.id) === 0,
          'S1. the lifecycle is not bypassed: each Submitted record is reviewed once (version-guarded) before approval; the Reviewed one is not re-sent');
        payroll(S, '120000.00', '50000.00', 'S1');
        // S4. Repeated attempts: the selection was consumed; Approve selected and Confirm again send nothing.
        const again = await rt.SessionOvertimeBatch.approveSelected(); await flush(40);
        const again2 = await rt.SessionBatch.confirm(); await flush(20);
        check(again === false && again2 === false && S.approves.length === 3 && S.steps.length === 2,
          'S4. repeating Approve selected or Confirm afterwards sends nothing (no duplicate approval)');
        payroll(S, '120000.00', '50000.00', 'S4');
        noStorage(rt, 'S1');
      }

      // S2. Mixed records: Draft, Approved and Rejected are not actionable — not selectable in the list, and
      //     excluded by Approve selected even from a stale selection naming them; nothing is sent for them.
      {
        const S = otServer();
        const d = seed(S, 'e_1', '1.00', 'Draft'), s = seed(S, 'e_2', '1.00', 'Submitted'), ap = seed(S, 'e_1', '1.00', 'Approved'), x = seed(S, 'e_2', '2.00', 'Rejected');
        const rt = await listed(S);
        const scope = rt.SessionOvertimeBatch.scope();
        await pickAll(rt);
        const picked = rt.SessionBatch.selected(scope);
        check(picked.length === 1 && picked[0] === s.id, 'S2. only the record that needs a decision is selectable (' + picked.length + ' selected)');
        rt.SessionBatch.selectAll(scope, [d.id, s.id, ap.id, x.id]); await flush(5);
        await rt.SessionOvertimeBatch.approveSelected(); await flush(150);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 1 && p.eligible[0].id === s.id && p.excluded.length === 0 && p.total === '50000.00',
          'S2. only the Submitted record is prepared and proposed (' + (p ? p.eligible.length + ' eligible, total ' + p.total : 'no proposal') + ')');
        await rt.SessionBatch.confirm(); await flush(150);
        const other = [d.id, ap.id, x.id];
        check(!S.steps.some((y) => other.indexOf(y.id) !== -1) && !S.approves.some((y) => other.indexOf(y.id) !== -1),
          'S2. no transition or approval request names the Draft, Approved or Rejected record');
        check(s.status === 'Approved' && approvesOf(S, s.id) === 1 && d.status === 'Draft' && d.version === 1 && ap.status === 'Approved' && ap.version === 4 && x.status === 'Rejected' && x.version === 3,
          'S2. the Submitted record is approved once; the others are unchanged on the server');
        payroll(S, '40000.00', '50000.00', 'S2');
      }

      // S3. Records that moved elsewhere: one rejected after the list was shown (skipped before any write),
      //     one approved after the proposal was shown (Already approved at Confirm; no second approval).
      {
        const S = otServer();
        const s1 = seed(S, 'e_1', '2.50', 'Submitted'), s2 = seed(S, 'e_2', '1.00', 'Submitted');
        const rt = await listed(S);
        await pickAll(rt);
        s2.status = 'Rejected'; s2.version++;
        await approveClick(rt);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 1 && p.eligible[0].id === s1.id && p.excluded.length === 1 && /changed since the list was shown/.test(p.excluded[0].reason) && stepsOf(S, 'Reviewed', s2.id) === 0,
          'S3. a record rejected after the list was shown is excluded with its reason; nothing is sent for it');
        s1.status = 'Approved'; s1.version++; s1.frozen = S.amount(s1);
        await rt.SessionBatch.confirm(); await flush(150);
        check(rt.statuses() === 'skipped' && /Already approved/.test(rt.run().items[0].reason) && S.approves.length === 0,
          'S3. a record approved meanwhile is Skipped (Already approved); no approval is sent');
        payroll(S, '100000.00', '0.00', 'S3');
      }

      // S5. Concurrency with the worksheet: each refuses the other while it holds the runner (F-01 reservation).
      { // (a) Approve selected in flight: a worksheet save and a second Approve selected are refused at once.
        const S = otServer();
        const a = seed(S, 'e_1', '2.50', 'Submitted');
        const rt = await listed(S);
        await pickAll(rt);
        const hold = deferred(); S.failStep = (to) => (to === 'Reviewed' ? hold.promise : null);
        const pa = rt.SessionOvertimeBatch.approveSelected(); await flush(30);
        fill(rt, ROWS);
        const busy = await rt.SessionOvertimeBatch.save(false);
        const busy2 = await rt.SessionOvertimeBatch.approveSelected();
        check(busy.started === false && busy.busy === true && busy2 === false && S.creates.length === 0 && stepsOf(S, 'Reviewed') === 1,
          'S5a. while Approve selected runs, a worksheet save and a second Approve selected are refused; nothing extra is sent');
        S.failStep = null; hold.resolve(); await pa; await flush(150);
        await rt.SessionBatch.confirm(); await flush(150);
        check(a.status === 'Approved' && approvesOf(S, a.id) === 1 && S.creates.length === 0, 'S5a. the running approval completes once');
        payroll(S, '100000.00', '0.00', 'S5a');
      }
      { // (b) A worksheet save in flight: Approve selected is refused and sends nothing.
        const S = otServer();
        const r = seed(S, 'e_2', '1.00', 'Reviewed');
        const rt = await listed(S);
        await pickAll(rt);
        rt.SessionOvertimeSheet.open(MONTH); fill(rt, ROWS);
        const gate = S.arm(1);
        const ps = rt.SessionOvertimeBatch.save(false); await flush(20);
        const refused = await rt.SessionOvertimeBatch.approveSelected();
        check(refused === false && S.steps.length === 0 && S.approves.length === 0, 'S5b. while a worksheet save holds the runner, Approve selected is refused; nothing is sent');
        gate.d.resolve(); await ps; await flush(80);
        check(S.creates.length === 2 && r.status === 'Reviewed' && S.approves.length === 0, 'S5b. the worksheet save completes once (2 creates); the Reviewed record is untouched');
      }

      // S6. Partial failures: a refused transition excludes only its record; at Confirm, an approval whose
      //     answer was lost after it was applied is proven Done by the read-back, one lost before it was
      //     applied is Failed (not applied). Neither is re-sent; a later, legitimate attempt approves the rest once.
      {
        const S = otServer();
        const a = seed(S, 'e_1', '2.50', 'Submitted'), b = seed(S, 'e_2', '1.00', 'Submitted'), c = seed(S, 'e_1', '0.50', 'Reviewed');
        S.failStep = (to, id) => (to === 'Reviewed' && id === b.id ? 'refuse' : null);
        const rt = await listed(S);
        await pickAll(rt);
        await approveClick(rt);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 2 && p.excluded.length === 1 && /^Failed/.test(p.excluded[0].reason) && p.total === '120000.00',
          'S6. a refused transition excludes only that record, with its reason (' + (p ? p.eligible.length + ' eligible, total ' + p.total : 'no proposal') + ')');
        S.failApprove = (id) => (id === a.id ? 'applied-lost' : id === c.id ? 'lost' : null);
        await rt.SessionBatch.confirm(); await flush(150);
        check(rt.statuses() === 'done,failed' && /Not applied/.test(rt.run().items[1].reason) && approvesOf(S, a.id) === 1 && approvesOf(S, c.id) === 1,
          'S6. a lost-but-applied approval is Done, a lost-and-not-applied one Failed; neither is re-sent (' + rt.statuses() + ')');
        check(a.status === 'Approved' && c.status === 'Reviewed' && b.status === 'Submitted', 'S6. the server holds exactly the applied outcome');
        payroll(S, '100000.00', '0.00', 'S6');
        S.failStep = null; S.failApprove = null;
        await pickAll(rt);
        await approveClick(rt);
        const p2 = proposalOf(rt);
        check(!!p2 && p2.eligible.length === 2 && p2.total === '70000.00', 'S6. a later attempt proposes the two records still needing a decision (' + (p2 ? p2.total : 'no proposal') + ')');
        await rt.SessionBatch.confirm(); await flush(150);
        check(S.records.every((r) => r.status === 'Approved') && approvesOf(S, a.id) === 1 && approvesOf(S, b.id) === 1 && approvesOf(S, c.id) === 2,
          'S6. every record ends Approved once; the Approved one was never sent again');
        payroll(S, '120000.00', '50000.00', 'S6 after the later attempt');
      }

      // S7. Cancel while preparing: the record in flight finishes, the rest are not started and are listed as
      //     excluded; Confirm approves only the prepared record.
      {
        const S = otServer();
        const a = seed(S, 'e_1', '2.50', 'Submitted'), b = seed(S, 'e_2', '1.00', 'Submitted'), c = seed(S, 'e_1', '0.50', 'Submitted');
        const rt = await listed(S);
        await pickAll(rt);
        const hold = deferred(); S.failStep = (to, id) => (to === 'Reviewed' && id === a.id ? hold.promise : null);
        rt.app.fire('swoBatchApprove', 'click'); await flush(30);
        rt.SessionBatch.cancel(); hold.resolve(); await flush(150);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 1 && p.eligible[0].id === a.id && p.excluded.length === 2 && p.excluded.every((e) => /cancelled/.test(e.reason))
          && stepsOf(S, 'Reviewed', b.id) === 0 && stepsOf(S, 'Reviewed', c.id) === 0,
          'S7. Cancel stops after the record in flight; the others are excluded and nothing is sent for them');
        await rt.SessionBatch.confirm(); await flush(150);
        check(a.status === 'Approved' && b.status === 'Submitted' && b.version === 2 && c.status === 'Submitted' && c.version === 2 && S.approves.length === 1,
          'S7. only the prepared record is approved');
        payroll(S, '100000.00', '0.00', 'S7');
      }

      // The separation itself: the record's lifecycle status travels as recordStatus, never as the batch
      // item's status (which SessionBatch.start owns).
      {
        const ob = fs.readFileSync(path.join(root, 'js', 'core', 'session-overtime-batch.js'), 'utf8');
        const ap = ob.slice(ob.indexOf('async approveSelected(){'));
        const items = ap.slice(ap.indexOf('.map('), ap.indexOf('if(!items.length)'));
        check(/recordStatus: r\.status/.test(items) && !/[{,]\s*status:/.test(items) && /rec\.status !== it\.recordStatus/.test(ob) && !/it\.status\b/.test(ob),
          'S. Approve selected carries the record status as recordStatus; the overtime steps never read the batch item status');
      }
    }

    // T. F-04 (2 December 2026): possible duplicate overtime. A possible duplicate is another record, not
    //    Rejected, of the same employee, month, day and hours. The page marks it, excludes it from bulk
    //    approval with the conflicting records named, re-checks before each approval, and explains the
    //    server's refusal; it never merges, deletes or changes a record. The fabricated server refuses an
    //    approval while an equivalent record is Approved, as the real one does (OvertimeService::approve).
    {
      const VER = { Draft: 1, Submitted: 2, Reviewed: 3, Approved: 4, Rejected: 3 };
      const seed = (S, emp, hours, status, date) => {
        S.seq++;
        const r = { id: S.seq.toString(16).padStart(32, '0'), employeeId: emp, monthKey: MONTH, overtimeDate: date || null, hours: hours,
          workDescription: 'Fabricated seeded entry', notes: null, status: status, version: VER[status] };
        if(status === 'Approved') r.frozen = S.amount(r);
        S.records.push(r);
        return r;
      };
      const approvesOf = (S, id) => S.approves.filter((b) => b.id === id).length;
      const proposalOf = (rt) => rt.SessionBatch.snapshot().proposal;
      const marks = (rt) => (rt.html().match(/<span class="ux-muted">Possible duplicate<\/span>/g) || []).length;
      async function listed(S){
        const rt = await boot(ME_CEO, S.routes, { fallback: S.fallback });
        rt.app.fire('swSectionOvertime', 'click'); await flush(40);
        return rt;
      }
      async function pickAll(rt){ const all = rt.app.querySelector('#swoPickAll'); if(all){ all.checked = true; rt.app.fire('swoPickAll', 'change'); } await flush(10); }
      async function approveClick(rt){ const fired = rt.app.fire('swoBatchApprove', 'click'); await flush(150); return fired; }
      async function opened(rt, id){ rt.SessionOvertime.openDetail(id); await flush(60); return rt.html(); }
      const payroll = (S, e1, e2, label) => check(S.payroll('e_1') === e1 && S.payroll('e_2') === e2,
        label + ': payroll overtime exact — e_1 ' + S.payroll('e_1') + ' (expected ' + e1 + '), e_2 ' + S.payroll('e_2') + ' (expected ' + e2 + ')');

      // T1. Two equivalent records and one distinct one: the list marks the pair; the proposal holds only the
      //     distinct record and lists the pair as excluded, each naming the other; nothing is approved for them.
      {
        const S = otServer();
        const a = seed(S, 'e_1', '2.50', 'Submitted', MONTH + '-03');
        const p1 = seed(S, 'e_2', '1.00', 'Reviewed', MONTH + '-10'), p2 = seed(S, 'e_2', '1.00', 'Submitted', MONTH + '-10');
        const rt = await listed(S);
        check(marks(rt) === 2, 'T1. the month list marks exactly the two equivalent records "Possible duplicate" (' + marks(rt) + ')');
        await pickAll(rt);
        await approveClick(rt);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 1 && p.eligible[0].id === a.id && p.total === '100000.00',
          'T1. only the distinct record is proposed (' + (p ? p.eligible.length + ' eligible, total ' + p.total : 'no proposal') + ')');
        check(!!p && p.excluded.length === 2 && p.excluded.every((x) => /^Possible duplicate — the same employee, day and hours as another record \(2031-04-10, 1\.00 h, (Reviewed|Submitted)\)/.test(x.reason)),
          'T1. both equivalents are excluded, each naming the conflicting record (day, hours, status)');
        await rt.SessionBatch.confirm(); await flush(150);
        check(a.status === 'Approved' && approvesOf(S, p1.id) + approvesOf(S, p2.id) === 0 && p1.status === 'Reviewed' && p2.status === 'Reviewed',
          'T1. the distinct record is approved once; no approval is sent for either equivalent; both are preserved (moved on to Reviewed only)');
        check(S.records.length === 3, 'T1. no record is deleted or merged');
        payroll(S, '100000.00', '0.00', 'T1');
      }

      // T2. An equivalent saved in another session AFTER the list was shown: the proposal reads the month again
      //     and excludes the record.
      {
        const S = otServer();
        const r = seed(S, 'e_2', '1.00', 'Submitted', MONTH + '-12');
        const rt = await listed(S);
        await pickAll(rt);
        const late = seed(S, 'e_2', '1.00', 'Draft', MONTH + '-12');
        await approveClick(rt);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 0 && p.excluded.length === 1 && /^Possible duplicate/.test(p.excluded[0].reason) && /Draft/.test(p.excluded[0].reason),
          'T2. a record saved elsewhere after the list was shown makes the selected one a possible duplicate: excluded, the new Draft named');
        check(await rt.SessionBatch.confirm() === false && S.approves.length === 0 && late.status === 'Draft', 'T2. nothing can be confirmed; nothing is sent');
        payroll(S, '0.00', '0.00', 'T2');
      }

      // T3. An equivalent approved elsewhere between the proposal and Confirm: the step reads the month again
      //     and Skips the record with the reason; no approval is sent.
      {
        const S = otServer();
        const r = seed(S, 'e_2', '2.00', 'Reviewed', MONTH + '-14'), other = seed(S, 'e_1', '1.00', 'Reviewed', MONTH + '-14');
        const rt = await listed(S);
        await pickAll(rt);
        await approveClick(rt);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 2 && p.total === '140000.00', 'T3. both distinct records are proposed (' + (p ? p.total : 'no proposal') + ')');
        const twin = seed(S, 'e_2', '2.00', 'Approved', MONTH + '-14');
        await rt.SessionBatch.confirm(); await flush(150);
        const it = rt.run().items.filter((i) => i.id === r.id)[0];
        check(it && it.status === 'skipped' && /^Possible duplicate/.test(it.reason) && /Nothing was sent/.test(it.reason) && approvesOf(S, r.id) === 0,
          'T3. the record is Skipped as a possible duplicate of the record approved meanwhile; no approval is sent');
        check(other.status === 'Approved' && approvesOf(S, other.id) === 1 && r.status === 'Reviewed' && twin.status === 'Approved', 'T3. the other record is approved once; nothing else changes');
        payroll(S, '40000.00', '100000.00', 'T3 (the work is paid once, by the record approved elsewhere)');
      }

      // T4. The server's guard as the last line: the equivalent is approved after the step's own month read. The
      //     page reports the refusal as Failed and never re-sends; the work is paid once.
      {
        const S = otServer();
        const r = seed(S, 'e_2', '1.50', 'Reviewed'), twin = seed(S, 'e_2', '1.50', 'Rejected');
        const rt = await listed(S);
        await pickAll(rt);
        await approveClick(rt);
        check(!!proposalOf(rt) && proposalOf(rt).eligible.length === 1, 'T4. a Rejected equivalent never makes a record a possible duplicate: proposed');
        S.failApprove = (id) => { if(id === r.id){ twin.status = 'Approved'; twin.version = 4; twin.frozen = S.amount(twin); } return null; };
        await rt.SessionBatch.confirm(); await flush(150);
        check(rt.statuses() === 'failed' && S.guarded.length === 1 && S.guarded[0] === r.id && approvesOf(S, r.id) === 1 && r.status === 'Reviewed',
          'T4. the server refuses the approval (409); the page reports Failed and sends it once only (' + rt.statuses() + ')');
        payroll(S, '0.00', '75000.00', 'T4 (once)');
        S.failApprove = null;
      }

      // T5. Resolution: the CEO rejects the extra record; the other is then proposed and approved once.
      {
        const S = otServer();
        const p1 = seed(S, 'e_1', '1.00', 'Reviewed', MONTH + '-20'), p2 = seed(S, 'e_1', '1.00', 'Reviewed', MONTH + '-20');
        const rt = await listed(S);
        p2.status = 'Rejected'; p2.version++;
        await rt.SessionOvertime.reloadMonth(); await flush(40);
        check(marks(rt) === 0, 'T5. once the extra record is rejected, nothing is marked');
        await pickAll(rt);
        await approveClick(rt);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 1 && p.eligible[0].id === p1.id && p.excluded.length === 0, 'T5. the remaining record is proposed');
        await rt.SessionBatch.confirm(); await flush(150);
        check(p1.status === 'Approved' && approvesOf(S, p1.id) === 1, 'T5. and approved once');
        payroll(S, '40000.00', '0.00', 'T5');
      }

      // T6. Legitimate distinct entries are never marked or excluded: the same day with other hours, the same hours
      //     on another day, a whole-month record next to a dated one, another employee.
      {
        const S = otServer();
        const rs = [seed(S, 'e_1', '1.00', 'Submitted', MONTH + '-05'), seed(S, 'e_1', '2.00', 'Submitted', MONTH + '-05'), seed(S, 'e_1', '1.00', 'Submitted', MONTH + '-06'),
          seed(S, 'e_1', '1.00', 'Submitted'), seed(S, 'e_2', '1.00', 'Submitted', MONTH + '-05')];
        const rt = await listed(S);
        check(marks(rt) === 0, 'T6. no distinct entry is marked');
        await pickAll(rt);
        await approveClick(rt);
        const p = proposalOf(rt);
        check(!!p && p.eligible.length === 5 && p.excluded.length === 0 && p.total === '250000.00', 'T6. all five are proposed (' + (p ? p.total : 'no proposal') + ')');
        await rt.SessionBatch.confirm(); await flush(200);
        check(rs.every((x) => x.status === 'Approved' && approvesOf(S, x.id) === 1), 'T6. each is approved once');
        payroll(S, '200000.00', '50000.00', 'T6');
      }

      // T7. The record itself: a warning names the equivalents; while one is approved, Approve is not offered and
      //     nothing is sent; while none is, Approve stays available (the first approval of the work).
      {
        const S = otServer();
        const done = seed(S, 'e_2', '1.00', 'Approved', MONTH + '-22'), r = seed(S, 'e_2', '1.00', 'Reviewed', MONTH + '-22');
        const q1 = seed(S, 'e_1', '0.50', 'Reviewed'), q2 = seed(S, 'e_1', '0.50', 'Submitted');
        const rt = await listed(S);
        let html = await opened(rt, r.id);
        const btn = /<button[^>]*id="swoApproveBtn"[^>]*>/.exec(html);
        check(/id="swoDuplicate"[^>]*>Possible duplicate — this employee has another record this month with the same day and hours \(2031-04-22, 1\.00 h\)\. One of them is already final/.test(html),
          'T7. the record warns that an equivalent record is already final and names its day and hours');
        check(!!btn && /\sdisabled/.test(btn[0]), 'T7. Approve is not offered');
        rt.SessionOvertime.openPanel('approve'); await flush(20);
        check(rt.SessionOvertimeStore.snapshot().panel === null && approvesOf(S, r.id) === 0 && done.version === 4, 'T7. no approval panel opens; nothing is sent; nothing changes');
        rt.SessionOvertime.back(); await flush(40);
        html = await opened(rt, q1.id);
        const btn2 = /<button[^>]*id="swoApproveBtn"[^>]*>/.exec(html);
        check(/id="swoDuplicate"[^>]*>Possible duplicate — [^<]*\(Whole month \(no day recorded\), 0\.50 h\)\. Equal entries are not always the same work/.test(html) && !!btn2 && !/\sdisabled/.test(btn2[0]),
          'T7. with no equivalent approved, the warning asks to compare, and Approve stays available');
      }

      // T8. A stale page: the equivalent is approved elsewhere while the record is open. The server refuses (409);
      //     the page says why, does not re-send, and the work is paid once.
      {
        const S = otServer();
        const a = seed(S, 'e_1', '3.00', 'Reviewed', MONTH + '-25'), b = seed(S, 'e_1', '3.00', 'Reviewed', MONTH + '-25');
        const rt = await listed(S);
        await opened(rt, b.id);
        a.status = 'Approved'; a.version = 4; a.frozen = S.amount(a);
        rt.SessionOvertime.openPanel('approve'); await flush(10);
        await rt.SessionOvertime.confirmPanel(); await flush(80);
        check(S.guarded.length === 1 && approvesOf(S, b.id) === 1 && b.status === 'Reviewed', 'T8. the server refused the approval; it was sent once');
        check(/id="swoMutationMessage"[^>]*>TAM OS did not approve the record: another record of this employee with the same day and hours is already approved \(possible duplicate\)/.test(rt.html()),
          'T8. the page explains the refusal as a possible duplicate of an approved record');
        await flush(40);
        check(approvesOf(S, b.id) === 1, 'T8. nothing is re-sent');
        payroll(S, '120000.00', '0.00', 'T8 (once)');
        noStorage(rt, 'T8');
      }
    }
  }

  // X. Employee CSV export: formula injection neutralised; no account or security fields.
  {
    const EV = { id: 'e_9', employeeCode: '-2+3', fullName: '=HYPERLINK("http://x")', jobTitle: '+cmd', department: '@SUM(A1)', employmentStatus: 'Active',
      archived: false, accountState: 'active', accountManageable: true };
    const D = Object.assign({}, EV, { joinDate: null, contactEmail: 'x@example.test', phone: '0812', notes: 'secret note', monthlyBaseSalary: '7500000.00', version: 2 });
    const rt = await boot(ME_CEO, { '/api/employees': [ok({ employees: [EV] })], '/api/employee?id=e_9': [ok({ employee: D })] });
    check(/id="swEmpExport"/.test(rt.html()), 'X. the CEO sees Export CSV');
    rt.app.fire('swEmpExport', 'click'); await flush(30);
    const csv = rt.downloads[0] || '';
    const cells = csv.split('\r\n')[1] || '';
    check(rt.downloads.length === 1 && !/(^|,)"?[=+\-@]/.test(cells), 'X. no exported cell starts with = + - or @ (' + JSON.stringify(cells) + ')');
    const HEADER = String.fromCharCode(0xfeff) + 'Employee code,Full name,Job title,Department,Employment status,Archived,Monthly base salary';
    check(/7500000\.00/.test(cells) && csv.split('\r\n')[0] === HEADER
      && !/example\.test|0812|secret note|accountState|accountManageable|token|csrf|session/i.test(csv),
      'X. the salary is exported; no email, phone, notes, account state or security metadata');
    noStorage(rt, 'X');
  }

  // Y. Compact refinement (Owner GO 2026-12-02): arrow month controls keep their accessible names, ids and
  // order; each page's actions share one toolbar row; expanded navigation hides icons only via CSS, the
  // collapsed desktop rail shows them; controls are 32px on desktop and 44px at 768px and below.
  {
    const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    for(const [f, p] of [['js/ui/session-payroll-view.js', 'swp'], ['js/ui/session-overtime-view.js', 'swo'], ['js/ui/session-audit-view.js', 'swau']]){
      const s = src(f);
      check(new RegExp('id="' + p + 'PrevMonth" aria-label="Previous month" title="Previous month"').test(s)
        && new RegExp('id="' + p + 'NextMonth" aria-label="Next month" title="Next month"').test(s)
        && s.indexOf('id="' + p + 'PrevMonth"') < s.indexOf('id="' + p + 'Month"') && s.indexOf('id="' + p + 'Month"') < s.indexOf('id="' + p + 'NextMonth"'),
        'Y. ' + p + ': Previous and Next month are labelled arrow buttons around the month input');
    }
    check(/'<div class="ux-toolbar">' \+ sessionPayrollMonthBarHTML\(w, dis\)/.test(src('js/ui/session-payroll-view.js'))
      && /'<div class="ux-toolbar">' \+ sessionOvertimeMonthBarHTML\(w, dis\)/.test(src('js/ui/session-overtime-view.js'))
      && /'<div class="ux-toolbar">' \+ sessionAuditMonthBarHTML\(w\) \+ \(ready \? sessionAuditExportHTML\(\) : ''\)/.test(src('js/ui/session-audit-view.js'))
      && /'<div class="ux-toolbar">' \+ sessionLedgerPostFilterHTML\(w, dis\)/.test(src('js/ui/session-ledger-view.js')),
      'Y. Payroll, Overtime, Activity Log and Transactions each use one toolbar row (filters left, actions / Export CSV right)');
    const css = src('css/components.css');
    check(/\.sidebar \.nav \.ic\{display:none;\}/.test(css) && /\.sidebar\.collapsed \.nav \.ic\{display:inline-block;\}/.test(css)
      && /#app > \.main:has\(#authTitle\) \.btn\{\s*min-height:32px;/.test(css)
      && /@media\(max-width:768px\)\{\s*#app > \.main:has\(#authTitle\) \.btn,\s*#app > \.main:has\(#authTitle\) \.table-wrap td \.btn\{min-height:44px;/.test(css),
      'Y. CSS: label-only expanded navigation, icons in the collapsed desktop rail, 32px desktop controls, 44px touch targets at 768px and below');
  }

  // Z. Final sidebar icons (Owner GO 2026-12-02): each CEO item carries one embedded 20px line SVG (stroke
  // currentColor, decorative, not focusable, no external reference), all nine distinct; the text label and the
  // title stay the accessible name and tooltip; the collapsed rail sizes them at 20px; LOCAL keeps its glyphs.
  {
    const rt = await boot(ME_CEO);
    const h = rt.html();
    const items = [['swSectionHome', 'Home'], ['swSectionMain', 'Employees'], ['swSectionFinance', 'Overview'], ['swSectionPayroll', 'Payroll'],
      ['swSectionOvertime', 'Overtime'], ['swSectionTransactions', 'Transactions'], ['swSectionRequests', 'Finance Requests'],
      ['swSectionPayments', 'Payments'], ['swSectionAudit', 'Activity Log']];
    const svgs = [];
    for(const [id, label] of items){
      const m = new RegExp('<button class="nav-item[^"]*" type="button" id="' + id + '"[^>]* title="' + label + '"><span class="ic" aria-hidden="true">'
        + '(<svg class="nav-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">(?:<(?:path d="[-0-9 .,a-zA-Z]+"|circle cx="[0-9.]+" cy="[0-9.]+" r="[0-9.]+"|rect x="[0-9.]+" y="[0-9.]+" width="[0-9.]+" height="[0-9.]+" rx="[0-9.]+")/>)+</svg>)'
        + '</span><span class="nav-label">' + label + '</span></button>').exec(h);
      check(!!m, 'Z. ' + label + ': one 20px currentColor line SVG (aria-hidden, not focusable, only path/circle/rect), then the text label; titled "' + label + '"');
      if(m) svgs.push(m[1]);
    }
    check(svgs.length === 9 && new Set(svgs).size === 9, 'Z. the nine navigation icons are all different');
    const nav = (h.match(/<nav class="nav"[\s\S]*?<\/nav>/) || [''])[0];
    check(!/[◆☺▣৳⏱≡⚡∼☰]/.test(nav) && !/https?:|xlink|<use|<image|style=|<script/i.test(nav), 'Z. no Unicode glyph icon and no external reference, image, script or inline style in the SESSION navigation');
    const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'components.css'), 'utf8');
    check(/\.sidebar\.collapsed \.nav \.ic\{width:20px;height:20px;line-height:0;\}/.test(css) && /\.sidebar\.collapsed \.nav \.ic \.nav-svg\{display:block;width:20px;height:20px;\}/.test(css),
      'Z. CSS: the collapsed rail draws each icon at 20 × 20px');
    check(/<span class="ic" aria-hidden="true">\$\{n\.ic\}<\/span>/.test(fs.readFileSync(path.join(__dirname, '..', 'js', 'ui', 'shell-render.js'), 'utf8')),
      'Z. the LOCAL shell still renders its NAV_GROUPS glyphs (unchanged)');
  }

  // M. Final motion polish (Owner GO 2026-12-02). The motion functions are taken from the shipped source and run
  // in their own sandbox with a controllable clock, the real CSS token values and fake elements, so the rules are
  // proved: page entry only after a route change; a repaint inside the window continues (never restarts); after it,
  // content renders settled (no replay on table updates, filters, input or background loads); panels likewise;
  // reduced motion adds nothing; the code holds no delay, request or render of its own.
  {
    const wsSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'ui', 'session-workspace-view.js'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'components.css'), 'utf8');
    const motionSrc = wsSrc.slice(wsSrc.indexOf('const SESSION_MOTION_PANELS'), wsSrc.indexOf('\n}\n', wsSrc.indexOf('function sessionMotionApply')) + 3);
    const tokenBlock = (css.match(/:root\{\s*--motion-ease:[^}]*\}/) || [''])[0];
    const tok = (n) => ((tokenBlock.match(new RegExp('--motion-' + n + ':([^;]+);')) || [])[1] || '').trim();
    check(tok('ease') === 'cubic-bezier(.2,0,0,1)' && tok('fast') === '120ms' && tok('dialog') === '150ms' && tok('page') === '170ms'
      && tok('panel') === '200ms' && tok('shift') === '5px', 'M. tokens: one easing; 120ms hover/menu, 150ms panels, 170ms page, 200ms sidebar/drawer; 5px page travel');
    check(/@media\(prefers-reduced-motion:reduce\)\{\s*:root\{--motion-fast:0ms;--motion-dialog:0ms;--motion-page:0ms;--motion-panel:0ms;--motion-shift:0px;\}\s*\}/.test(css)
      && /@media\(prefers-reduced-motion:reduce\)\{\s*#app > \.main\.sw-page-enter > :not\(\.breadcrumb\),#app > \.main:has\(#authTitle\) \.sw-dialog-enter,\s*#app:has\(> \.main #authTitle\) \.sidebar-profile-menu\.sw-menu-enter,#app:has\(> \.main #authTitle\) > \.sidebar\.sw-drawer-leave\{animation:none;\}\s*#app:has\(> \.main #authTitle\) > \.sidebar\{transition:none;\}/.test(css),
      'M. reduced motion: every duration 0, no entry / panel / menu / drawer animation, no sidebar transition');
    const frames = css.match(/@keyframes sw-[a-z-]+\{[^@]*?\}\}/g) || [];
    check(frames.length === 3 && frames.every((k) => !/(?:^|[{;])\s*(?!opacity|transform)[a-z-]+:/.test(k.replace(/@keyframes sw-[a-z-]+\{/, '').replace(/(from|to)\{/g, '{'))),
      'M. the three keyframes (page entry, pop, drawer slide-out) move only opacity and transform (no layout property)');
    check(!/--motion/.test(fs.readFileSync(path.join(__dirname, '..', 'css', 'tokens.css'), 'utf8')), 'M. css/tokens.css is not touched (motion tokens live in the SESSION layer)');
    check(motionSrc.length > 500 && !/setTimeout|setInterval|requestAnimationFrame|fetch|await|Promise|render\(|\.focus\(|innerHTML|\.style\b|['"]style['"]|style=/.test(motionSrc),
      'M. the motion code has no timer, request, await, render, focus change, markup or inline style: it never delays or touches a mutation');
    check(/app\.innerHTML = sessionWorkspaceHTML\(auth, SessionEmployeeStore\.snapshot\(\)\);\s*const model = [^\n]+\n\s*if\(model\) bindSessionShell\(app, model\);[^\n]*\n\s*if\(model\) sessionMotionApply\(app\);/.test(wsSrc),
      'M. the paint applies motion right after rendering and binding the shell, before any focus decision');

    // The sandbox.
    let now = 1000;
    let tokens = { '--motion-fast': '120ms', '--motion-dialog': '150ms', '--motion-page': '170ms', '--motion-panel': '200ms' };
    const mk = (id, attrs) => {
      const cls = new Set(); const anims = [];
      return { id: id || '', cls: cls, anims: anims, attrs: attrs || {},
        classList: { add: (c) => { cls.add(c); anims.push({ animationName: c === 'sw-page-enter' || c === 'sw-drawer-leave' ? c : 'sw-pop', currentTime: 0 }); },
          toggle: (c, on) => { if(on) cls.add(c); else cls.delete(c); }, contains: (c) => cls.has(c) },
        getAttribute: (n) => (n in (attrs || {}) ? attrs[n] : null), getAnimations: () => anims, hidden: true };
    };
    let drawerMode = false; const drawerState = { open: false };
    const ctx = vm.createContext({ sidebarIsDrawerMode: () => drawerMode, SessionShellDrawer: drawerState, Date: { now: () => now }, document: { documentElement: {} }, Object: Object, isFinite: isFinite, parseFloat: parseFloat, String: String,
      getComputedStyle: () => ({ getPropertyValue: (n) => tokens[n] || '' }) });
    vm.runInContext(motionSrc + '\n;this.M = { apply: sessionMotionApply, state: SessionMotion, ms: sessionMotionMs };', ctx);
    const M = ctx.M;
    let lastSidebar = null;
    const paint = (route, panels) => { const main = mk('main'); main.querySelectorAll = () => panels || []; const sb = lastSidebar = mk('sidebar');
      M.apply({ querySelector: (q) => q === '#main' ? main : (q === '#sidebar' ? sb : (q === '#sidebar [aria-current="page"]' ? { id: route } : null)) }); return main; };
    let m = paint('swSectionHome');
    check(m.cls.has('sw-page-enter') && m.anims[0].currentTime === 0, 'M. first paint of a page: the entry animation starts');
    now += 60; m = paint('swSectionHome');
    check(m.cls.has('sw-page-enter') && m.anims[0].currentTime === 60, 'M. a repaint 60ms later (data arrived) continues the same entry at 60ms — no restart, no flicker');
    now += 140; m = paint('swSectionHome');
    check(!m.cls.has('sw-page-enter') && m.anims.length === 0, 'M. a repaint after the entry (table update, filter, input, background load) renders settled — nothing replays');
    now += 5; m = paint('swSectionPayroll');
    check(m.cls.has('sw-page-enter') && m.anims[0].currentTime === 0, 'M. a navigation to another module starts a fresh entry');
    now += 30; m = paint('swSectionPayments');
    check(m.cls.has('sw-page-enter') && m.anims[0].currentTime === 0 && M.state.route === 'swSectionPayments', 'M. rapid navigation: the newest page enters from its own start (no stale entry carried over)');
    // Panels.
    now += 500; const p1 = () => mk('', { 'aria-labelledby': 'swpPanelTitle' });
    let p = p1(); paint('swSectionPayments', [p]);
    check(p.cls.has('sw-dialog-enter') && p.anims[0].animationName === 'sw-pop', 'M. a confirmation panel fades and scales in when it first appears');
    now += 50; p = p1(); paint('swSectionPayments', [p]);
    check(p.cls.has('sw-dialog-enter') && p.anims[0].currentTime === 50, 'M. a repaint while the panel enters continues it (50ms)');
    now += 400; p = p1(); paint('swSectionPayments', [p]);
    check(!p.cls.has('sw-dialog-enter'), 'M. the open panel never replays on later repaints (e.g. ticking the acknowledgement)');
    now += 10; paint('swSectionPayments', []); now += 10; p = p1(); paint('swSectionPayments', [p]);
    check(p.cls.has('sw-dialog-enter') && p.anims[0].currentTime === 0, 'M. a panel closed and opened again enters again');
    // Mobile drawer: closed by a navigation tap, the repainted (closed) sidebar slides out, continuing; never on desktop.
    drawerMode = true; now += 1000; M.state.drawerClosedAt = now; paint('swSectionOvertime');
    check(lastSidebar.cls.has('sw-drawer-leave') && lastSidebar.anims[0].currentTime === 0, 'M. mobile: a drawer closed by a navigation tap slides out on the repainted sidebar');
    now += 80; paint('swSectionOvertime');
    check(lastSidebar.cls.has('sw-drawer-leave') && lastSidebar.anims.find((a) => a.animationName === 'sw-drawer-leave').currentTime === 80, 'M. a repaint during the slide-out continues it (80ms)');
    now += 300; paint('swSectionOvertime');
    check(!lastSidebar.cls.has('sw-drawer-leave'), 'M. after the slide-out the drawer stays closed without motion');
    drawerState.open = true; M.state.drawerClosedAt = now; paint('swSectionOvertime');
    check(!lastSidebar.cls.has('sw-drawer-leave'), 'M. an open drawer never slides out');
    drawerState.open = false; drawerMode = false; paint('swSectionOvertime');
    check(!lastSidebar.cls.has('sw-drawer-leave'), 'M. desktop: the sidebar never gets the drawer slide-out');
    check(/SessionShellDrawer\.open = false; SessionShellDrawer\.ret = null;\s*if\(wasOpen\) SessionMotion\.drawerClosedAt = Date\.now\(\);/.test(wsSrc), 'M. closing an open drawer records the time (the slide-out window)');
    // Reduced motion: zero durations, nothing added.
    tokens = { '--motion-fast': '0ms', '--motion-dialog': '0ms', '--motion-page': '0ms', '--motion-panel': '0ms' };
    now += 1000; m = paint('swSectionAudit', [p = p1()]);
    check(!m.cls.has('sw-page-enter') && !p.cls.has('sw-dialog-enter') && M.ms('--motion-page') === 0, 'M. reduced motion: no entry class, no animation, nothing waits');
    // The profile menu animates only when the user opens it.
    check(/menu\.classList\.toggle\('sw-menu-enter', open && menu\.hidden && sessionMotionMs\('--motion-fast'\) > 0\);\s*if\(menu\) menu\.hidden = !open;/.test(wsSrc),
      'M. the profile menu fades and scales in only on opening (a repaint renders it settled)');
  }

  console.log('\n' + passed + ' passed, ' + failures.length + ' failed');
  if(failures.length){ failures.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
