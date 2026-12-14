'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const code = (file) => fs.readFileSync(path.join(root, 'js', file), 'utf8');

function runtime(extra = {}){
  const context = vm.createContext(extra);
  for(const file of ['core/utils.js', 'transport/api-client.js', 'core/payroll-api.js', 'core/session-payroll.js', 'ui/session-payroll-view.js', 'ui/session-workspace-view.js', 'core/session-batch.js']){
    vm.runInContext(code(file), context, { filename: file });
  }
  return context;
}

test('a full supplemental execution cannot appear unpaid or offer a second payment', () => {
  const rt = runtime();
  const result = vm.runInContext(`
    const month = '2026-11';
    const doc = { status: 'Committed', id: 'supp', monthKey: month, employeeId: 'employee', overtimeAmount: '1093750.00' };
    const posting = { id: 'posting', sourceId: doc.id, sourceKind: 'supplementalPayroll', employeeId: doc.employeeId, monthKey: month, amount: doc.overtimeAmount };
    const receipt = { financePostingId: posting.id, employeeId: doc.employeeId, monthKey: month, amount: posting.amount, executedOn: '2026-11-28', paymentMethod: 'bankTransfer' };
    const data = { fin: [posting], finMonth: month, finStatus: 'ready', exec: [receipt], execMonth: month, execStatus: 'ready' };
    const badge = (s, row = doc) => sessionPayrollPaymentBadge(s, 'supplementalPayroll', row);
    const html = (s) => sessionFinanceHTML(s, 'supplementalPayroll', doc, '');
    ({
      settled: html(data),
      unpaid: html({ ...data, exec: [] }),
      loading: badge({ ...data, execStatus: 'loading' }),
      cancelled: badge(data, { ...doc, status: 'Cancelled' }),
      duplicate: html({ ...data, exec: [receipt, receipt] }),
      mismatch: html({ ...data, exec: [{ ...receipt, amount: '1093750.01' }] }),
      duplicatePosting: html({ ...data, fin: [posting, posting] }),
      precise: moneyDisplay('1093750.25')
    })
  `, rt);
  assert.match(result.settled, /Payment recorded/);
  assert.match(result.settled, /Bank transfer/);
  assert.match(result.settled, />Paid<\/span>/);
  assert.match(result.settled, /Outstanding<\/dt><dd><data class="ux-money" value="0\.00">Rp0<\/data>/);   // F-05
  assert.doesNotMatch(result.settled, /not paid|swpSuppPayRecordBtn/);
  assert.match(result.unpaid, /Outstanding.*value="1093750\.00"/s);
  assert.match(result.loading, /Checking/);
  assert.doesNotMatch(result.loading, /Unpaid|Paid/);
  assert.equal(result.cancelled, '—');
  for(const fault of [result.duplicate, result.mismatch, result.duplicatePosting]){
    assert.match(fault, /role="alert"/);
    assert.doesNotMatch(fault, /Payment recorded|Outstanding|swpSuppPayRecordBtn|swpSuppFinPostBtn/);
  }
  assert.equal(result.precise, '1.093.750,25');
});

test('the router paints only the chosen landing and accepts browser history routes', () => {
  const routes = { home: 'home', main: 'employees', payroll: 'payroll', overtime: 'overtime' };
  const items = Object.entries(routes).map(([id, hash]) => ({ id, hash, hashes: [hash] }));
  const model = { groups: [{ items }] };
  const location = { hash: '#/employees' };
  let detail = 'previous employee';
  let payrollOpen = true;
  let landing = 0;
  let overtimeMonth;
  const overtimeFilter = { decision: true };
  let pending = false;
  let paints = 0;
  let rt;
  const empty = { snapshot: () => ({ open: false, mutation: {} }) };
  const intermediate = () => {
    vm.runInContext('renderSessionWorkspace(null, null)', rt);
  };
  rt = runtime({
    location, history: { replaceState(_s,_t,url){ location.hash = url; } }, model,
    AuthBoot: { snapshot: () => ({ state: 'authenticated', principal: {} }), allowsWorkspace: () => true },
    AUTH_STATES: { AUTHENTICATED: 'authenticated' },
    SESSION_MUTATION_STATUS: { PENDING: 'pending' },
    SESSION_OVERTIME_MUTATION_STATUS: { PENDING: 'pending' },
    SESSION_LEDGER_MUTATION_STATUS: { PENDING: 'pending' },
    SESSION_REQUESTS_MUTATION_STATUS: { PENDING: 'pending' },
    SessionEmployeeStore: { snapshot: () => ({ mutation: { status: pending ? 'pending' : 'idle' } }), closeForm(){} },
    SessionOvertimeStore: { ...empty, closeForm(){} }, SessionOvertimeFilter: overtimeFilter,
    SessionAuditStore: empty, SessionLedgerStore: empty, SessionRequestsStore: empty,
    SessionWorkspace: { back(){ detail = null; intermediate(); } },
    SessionHome: { setOpen(){}, load(){} },
    SessionOvertime: { back: intermediate, show: intermediate, setMonth(month){ overtimeMonth = month; intermediate(); } },
    SessionAudit: { show: intermediate }, SessionLedger: { show: intermediate }, SessionRequests: { show: intermediate },
    SessionPayments: { show: intermediate },   // UX-OPS-1: the CEO's Payments page closes on every other route
    render(){ paints++; }
  });
  const actualStore = vm.runInContext('SessionPayrollStore', rt);
  vm.runInContext(`
    sessionNavModel = () => model;
  `, rt);
  const overrides = {
    show(value){ payrollOpen = value; intermediate(); },
    back(){ actualStore.closeDetail(); intermediate(); },
    landing(){ actualStore.closeDetail(); landing++; }
  };
  rt.overrides = overrides;
  // Supply the scoped collaborators to the real router while keeping the store's sequence behavior.
  const route = vm.runInContext('(function(SessionPayroll){ return ' + vm.runInContext('sessionGoTo.toString()', rt) + '; })(overrides)', rt);
  rt.route = route;
  const old = actualStore.begin('detail', 'old payroll detail');
  assert.equal(route('main'), true);
  assert.equal(detail, null);
  assert.equal(payrollOpen, false);
  assert.equal(route('payroll'), true);
  assert.equal(landing, 1);
  assert.equal(actualStore.applyDetail(old, { plan: { id: 'old payroll detail' } }), false);
  assert.equal(paints, 2);
  pending = true;
  assert.equal(route('main'), false);
  assert.equal(paints, 2);
  pending = false;
  rt.route = route;
  vm.runInContext("sessionGoTo = route; SessionRouter.current = 'payroll';", rt);
  location.hash = '#/employees';
  vm.runInContext('sessionRouteOnHash()', rt);
  assert.equal(paints, 3);
  assert.equal(route('overtime', false, '2026-11'), true);
  assert.equal(overtimeMonth, '2026-11');
  assert.equal(overtimeFilter.decision, false);
  assert.equal(paints, 4);
});

// Owner GO 2026-12-01 (4.1-4.3): the sidebar profile menu and the remembered preferences.
test('the profile menu escapes the account, keeps one Sign out and remembers only allowed preferences', () => {
  const stored = [];
  const root = { dataset: { theme: 'light' } };
  const rt = runtime({
    document: { documentElement: root },
    PRINCIPAL_TYPES: Object.freeze({ CEO: 'ceo', EMPLOYEE: 'employee' }),   // as js/core/identity.js
    TamUiPrefs: Object.freeze({ get: (n) => (n === 'sidebar' ? 'collapsed' : null), set: (n, v) => { stored.push(n + '=' + v); if(n === 'theme') root.dataset.theme = v; return true; } })
  });
  const out = vm.runInContext(`
    const PT = PRINCIPAL_TYPES;
    const evil = { displayName: '<img src=x onerror=alert(1)>', principalType: PT.CEO };
    const closed = sessionProfileMenuHTML({ busy: false, account: {} }, evil);
    SessionShellNav.profile = true;
    const open = sessionProfileMenuHTML({ busy: false, account: {} }, { displayName: 'Norman', principalType: PT.CEO });
    const busy = (SessionShellNav.profile = false, sessionProfileMenuHTML({ busy: true, account: {} }, { displayName: 'CEO', principalType: PT.CEO }));
    sessionThemeChoose('dark'); sessionThemeChoose('system'); sessionThemeChoose('<x>');
    ({ closed, open, busy, rail: SessionShellNav.collapsed, theme: sessionThemeCurrent() })
  `, rt);
  assert.doesNotMatch(out.closed, /<img/);
  assert.match(out.closed, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(out.closed, /id="swProfileMenu" role="group" aria-label="Account" hidden>/);
  assert.match(out.closed, /aria-expanded="false"/);
  assert.match(out.open, /aria-expanded="true"/);
  assert.doesNotMatch(out.open, /swProfileMenu"[^>]*hidden/);
  assert.match(out.open, /<span class="sidebar-profile-role">CEO<\/span>/);
  assert.equal((out.open.match(/id="authSignOutBtn"/g) || []).length, 1);
  assert.match(out.busy, /aria-label="Account">/);                       // a running sign-out stays visible
  assert.match(out.busy, /disabled aria-busy="true">Signing out…/);
  assert.doesNotMatch(out.busy, /sidebar-profile-role/);                // name "CEO": the role tag is not repeated
  assert.equal(out.rail, true);                                         // the rail starts as remembered
  assert.deepEqual(stored, ['theme=dark']);                             // only the allowed value reached the store
  assert.equal(out.theme, 'dark');
});

test('a detached confirmation button cannot submit the current panel', () => {
  const rt = runtime();
  let confirmed = 0;
  let click;
  const button = { isConnected: true, addEventListener(type, handler){ assert.equal(type, 'click'); click = handler; } };
  rt.app = { querySelector(selector){ return selector === '#swpPanelConfirm' ? button : null; }, querySelectorAll(){ return []; } };
  rt.confirm = () => { confirmed++; };
  const bind = vm.runInContext('(function(SessionPayroll){ return ' + vm.runInContext('bindSessionPayroll.toString()', rt) + '; })({ confirmPanel: confirm })', rt);
  bind(rt.app);
  click.call(button);
  assert.equal(confirmed, 1);
  button.isConnected = false;
  click.call(button);
  assert.equal(confirmed, 1);
});
