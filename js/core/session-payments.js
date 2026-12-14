/* ============================================================
   SESSION PAYMENTS — the Payment Execution Center (UX-OPS-1, Owner GO 2026-12-02) — js/core/session-payments.js
   ------------------------------------------------------------
   One CEO page listing what is owed and not yet recorded as paid, over EXISTING reads and writes
   only (no new route, no new permission):
     - regular payroll and supplemental payroll POSTED to Finance (FinancePostingApi.month) with no
       recorded payment (FinanceExecutionApi.month), each matched to its own Committed source
       (PayrollApi.month / SupplementalApi.month) at the same amount;
     - Approved, unpaid payment requests and reimbursements (FinanceRequestApi.listApproved — the
       server's own status filter).
   It also counts Committed payroll and supplemental payroll that is NOT yet posted to Finance, with
   a link to Payroll: an obligation, not something to pay from here.

   A row is offered for payment only when its state is verified: a posting whose source does not
   match, a posting with more than one execution, an execution of another amount, or a request read
   with a payment attached is shown as "check" and is never selectable. A month or window whose read
   failed is reported, never guessed.

   Recording (OD-3, confirmed): the CEO selects rows, enters ONE payment date (default: today in the
   company calendar, Asia/Jakarta; editable; the server validates it) and ONE payment method. Rows
   paid on different dates or by different methods are recorded in separate batches. A proposal is
   built from fresh reads (eligible rows, exact total, excluded rows with reasons) and needs the
   acknowledgement that the payments were actually made outside TAM OS. TAM OS moves no money and
   never marks anything paid by itself. Each row is then one existing call — a payroll posting's
   execution (FinanceExecutionApi.record) or a request's payment (FinanceRequestApi.pay) — with its
   own idempotency key, after a fresh read of its own payment status; the server's one-payment-per-
   posting and one-payment-per-request rules stay the final guard against a duplicate payment.

   Window: payroll months from the current company month back SESSION_PAYMENTS_MONTHS months
   ("Show older months" adds as many, up to SESSION_PAYMENTS_MAX_MONTHS); requests dated from
   SESSION_PAYMENTS_REQUEST_DAYS_BACK days ago to the furthest needed-by date the server accepts.

   Memory only (never storage); cleared with the session, like every SESSION store.
   Classic shared global scope; top-level `const` bindings, not on window.
   ============================================================ */

const SESSION_PAYMENTS_MONTHS = 6;
const SESSION_PAYMENTS_MAX_MONTHS = 24;
const SESSION_PAYMENTS_REQUEST_DAYS_BACK = 730;
const SESSION_PAYMENTS_STATUS = Object.freeze({ IDLE: 'idle', LOADING: 'loading', READY: 'ready' });
const SESSION_PAYMENTS_KIND_TEXT = Object.freeze({ payrollPlan: 'Payroll', supplementalPayroll: 'Supplemental payroll', paymentRequest: 'Payment request', reimbursement: 'Reimbursement' });

function sessionPaymentsAddDays(date, days){
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function sessionPaymentsDaysBetween(from, to){
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000);
}
function sessionPaymentsMonthEnd(month){ return month + '-' + String(OvertimeCalendar.daysIn(month)).padStart(2, '0'); }
// The request windows the server accepts (at most 366 days each), oldest first.
function sessionPaymentsRequestWindows(today){
  const out = [];
  let from = sessionPaymentsAddDays(today, -SESSION_PAYMENTS_REQUEST_DAYS_BACK);
  const last = sessionPaymentsAddDays(today, 366);
  while(from <= last){
    const to = sessionPaymentsAddDays(from, 365) < last ? sessionPaymentsAddDays(from, 365) : last;
    out.push({ from: from, to: to });
    from = sessionPaymentsAddDays(to, 1);
  }
  return out;
}

const SessionPaymentsStore = (function(){
  let s;
  function fresh(){ return { open: false, gen: 0, status: SESSION_PAYMENTS_STATUS.IDLE, months: SESSION_PAYMENTS_MONTHS, today: null,
    rows: [], unposted: [], errors: [], draft: { date: '', method: '' }, missing: [] }; }
  s = fresh();
  return Object.freeze({
    snapshot(){ return Object.freeze(Object.assign({}, s)); },
    clear(){ const g = s.gen + 1; s = fresh(); s.gen = g; },
    setOpen(v){ s.open = v === true; },
    begin(){ s.gen++; s.status = SESSION_PAYMENTS_STATUS.LOADING; return s.gen; },
    isCurrent(g){ return g === s.gen; },
    apply(g, data){ if(g !== s.gen) return false; Object.assign(s, data, { status: SESSION_PAYMENTS_STATUS.READY }); return true; },
    moreMonths(){ s.months = Math.min(SESSION_PAYMENTS_MAX_MONTHS, s.months + SESSION_PAYMENTS_MONTHS); },
    setDraft(name, value){ if(name === 'date' || name === 'method') s.draft = Object.assign({}, s.draft, { [name]: String(value) }); s.missing = []; },
    setMissing(m){ s.missing = m.slice(); }
  });
})();

const SessionPayments = (function(){
  function paint(){ if(typeof render === 'function') render(); }
  function ceo(){ return sessionBatchIsCeo(sessionBatchPrincipal()); }

  // Reads one month: postings, executions, plans and supplemental documents.
  async function readMonth(m){
    const [fp, fx, pl, sp] = await Promise.all([FinancePostingApi.month(m), FinanceExecutionApi.month(m), PayrollApi.month(m), SupplementalApi.month(m)]);
    return { month: m, fp: fp, fx: fx, pl: pl, sp: sp };
  }

  // The queue from the reads: rows (eligible or "check"), unposted obligations, read errors.
  function assemble(today, months, reqs, people){
    const rows = [], unposted = [], errors = [];
    months.forEach(function(r){
      const parts = [r.fp, r.fx, r.pl, r.sp];
      if(parts.some(function(x){ return sessionBatchClassify(x) === 'session'; })) return;
      if(!parts.every(function(x){ return x && x.ok; })){ errors.push('Payroll payments of ' + sessionPayrollMonthLabel(r.month) + ' could not be read; none of them is shown.'); return; }
      const sources = { payrollPlan: r.pl.data, supplementalPayroll: r.sp.data };
      ['payrollPlan', 'supplementalPayroll'].forEach(function(kind){
        sources[kind].forEach(function(src){
          if(src.status !== 'Committed') return;
          const posts = r.fp.data.filter(function(f){ return f.sourceKind === kind && f.sourceId === src.id; });
          if(!posts.length) unposted.push({ kind: kind, month: r.month, id: src.id, label: src.employeeName + ' (' + src.employeeCode + ')', amount: financePostingSourceAmount(kind, src) });
        });
      });
      r.fp.data.forEach(function(p){
        const src = (sources[p.sourceKind] || []).filter(function(x){ return x.id === p.sourceId; });
        const ex = r.fx.data.filter(function(e){ return e.financePostingId === p.id; });
        const label = src.length === 1 ? src[0].employeeName + ' (' + src[0].employeeCode + ')' : 'Unknown employee';
        const row = { id: 'fp:' + p.id, kind: p.sourceKind, posting: p, sourceId: p.sourceId, month: p.monthKey, label: label, amount: p.amount,
          ageDays: sessionPaymentsDaysBetween(sessionPaymentsMonthEnd(p.monthKey), today), dateText: sessionPayrollMonthLabel(p.monthKey) };
        if(ex.length === 1 && ex[0].amount === p.amount) return;                       // paid: not in the queue
        if(src.length !== 1 || src[0].status !== 'Committed' || financePostingSourceAmount(p.sourceKind, src[0]) !== p.amount || src[0].employeeId !== p.employeeId){
          rows.push(Object.assign(row, { eligible: false, check: 'Its source does not match this posting. Open it and check it.' })); return;
        }
        if(ex.length) { rows.push(Object.assign(row, { eligible: false, check: 'Its recorded payment does not match the posting. Open it and check it.' })); return; }
        rows.push(Object.assign(row, { eligible: true }));
      });
    });
    reqs.forEach(function(w){
      if(sessionBatchClassify(w.out) === 'session') return;
      if(!w.out.ok){ errors.push('Approved requests dated ' + w.from + ' to ' + w.to + ' could not be read; none of them is shown.'); return; }
      w.out.data.forEach(function(q){
        const who = q.kind === 'reimbursement' ? sessionPaymentsPerson(people, q.employeeId) : q.payee;
        rows.push({ id: 'fr:' + q.id, kind: q.kind, request: q, sourceId: q.id, label: who + ' — ' + q.description, amount: q.amount,
          ageDays: sessionPaymentsDaysBetween(q.documentDate, today), dateText: q.documentDate, eligible: true });
      });
    });
    if(months.some(function(r){ return [r.fp, r.fx, r.pl, r.sp].some(function(x){ return sessionBatchClassify(x) === 'session'; }); })
      || reqs.some(function(w){ return sessionBatchClassify(w.out) === 'session'; })) return null;
    rows.sort(function(a, b){ return b.ageDays - a.ageDays; });
    return { rows: rows, unposted: unposted, errors: errors };
  }

  async function load(){
    if(!ceo()) return;
    const g = SessionPaymentsStore.begin();
    paint();
    const st = SessionPaymentsStore.snapshot();
    const today = financeExecutionToday();
    const current = today.slice(0, 7);
    const monthKeys = [];
    for(let n = 0; n < st.months; n++) monthKeys.push(OvertimeCalendar.shift(current, -n));
    const peopleOut = await EmployeeApi.list({ archived: true });
    if(!SessionPaymentsStore.isCurrent(g)) return;
    if(sessionBatchClassify(peopleOut) === 'session'){ sessionBatchSessionEnd(peopleOut); return; }
    const months = [];
    for(let n = 0; n < monthKeys.length; n++){ months.push(await readMonth(monthKeys[n])); if(!SessionPaymentsStore.isCurrent(g)) return; }
    const reqs = [];
    const windows = sessionPaymentsRequestWindows(today);
    for(let n = 0; n < windows.length; n++){
      reqs.push({ from: windows[n].from, to: windows[n].to, out: await FinanceRequestApi.listApproved(windows[n].from, windows[n].to) });
      if(!SessionPaymentsStore.isCurrent(g)) return;
    }
    const people = peopleOut.ok ? peopleOut.data : null;
    const q = assemble(today, months, reqs, people);
    if(q === null){ AuthBoot.sessionLost(); return; }
    if(!peopleOut.ok) q.errors.push('Employee names could not be read; reimbursements show "Unknown employee".');
    const draft = SessionPaymentsStore.snapshot().draft;
    SessionPaymentsStore.apply(g, Object.assign(q, { today: today, draft: draft.date ? draft : Object.assign({}, draft, { date: today }) }));
    paint();
  }

  function rowOf(id){ return SessionPaymentsStore.snapshot().rows.filter(function(r){ return r.id === id; })[0] || null; }

  /* ---------- one payment per row ---------- */
  async function payPosting(it){
    const p = it.posting;
    const fp = await sessionBatchFresh(function(){ return FinancePostingApi.month(p.monthKey); }, 'the Finance postings');
    if(fp.result) return fp.result;
    const now = fp.data.filter(function(x){ return x.id === p.id; });
    if(now.length !== 1 || now[0].amount !== p.amount) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'The posting changed after you confirmed. Nothing was recorded; check it.');
    const fx = await sessionBatchFresh(function(){ return FinanceExecutionApi.month(p.monthKey); }, 'the recorded payments');
    if(fx.result) return fx.result;
    if(fx.data.some(function(e){ return e.financePostingId === p.id; })) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'A payment is already recorded for it. Nothing more was recorded.');
    const intent = financeExecutionIntent(now[0], it.date, it.method);
    if(intent === null) return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'The payment date or method is not valid, or this browser cannot create the secure request key. Nothing was recorded.');
    return sendPosting(intent);
  }
  async function sendPosting(intent){
    const out = await FinanceExecutionApi.record(intent);
    const c = sessionBatchClassify(out);
    if(c === 'ok') return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Payment recorded: paid ' + intent.executedOn + '.', { intent: Object.freeze({ kind: 'posting', i: intent }) });
    if(c === 'session') return { status: 'session', out: out };
    if(c === 'ambiguous') return reconcilePosting(intent, false);
    return sessionBatchWriteResult(out);
  }
  async function reconcilePosting(i, sendAgain){
    const back = await FinanceExecutionApi.month(i.monthKey);
    const c = sessionBatchClassify(back);
    if(c === 'session') return { status: 'session', out: back };
    const keep = { intent: Object.freeze({ kind: 'posting', i: i }) };
    if(c !== 'ok') return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'The payment may or may not have been recorded, and the payments could not be read back. Check again.', keep);
    const hits = back.data.filter(function(e){ return e.financePostingId === i.financePostingId; });
    if(hits.length === 1 && hits[0].amount === i.amount && hits[0].executedOn === i.executedOn && hits[0].paymentMethod === i.paymentMethod)
      return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Payment recorded (confirmed by reading it back).', keep);
    if(hits.length) return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'A different payment is recorded for this posting. Open it and check it.', { intent: null });
    if(sendAgain) return sendPosting(i);                                    // the same body and key
    return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Not recorded as far as TAM OS can read. Use Retry to send the same payment record again.', keep);
  }

  async function payRequest(it){
    const f = await sessionBatchFresh(function(){ return FinanceRequestApi.get(it.request.id); }, 'the request');
    if(f.result) return f.result;
    const r = f.data;
    if(r.status === 'Paid') return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Already paid. Nothing more was recorded.');
    if(r.status !== 'Approved' || r.version !== it.request.version || r.amount !== it.request.amount) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'It changed after you confirmed (now ' + r.status + '). Nothing was recorded; check it.');
    const key = payrollIdempotencyKey();
    if(key === null) return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'This browser cannot create the secure request key. Nothing was recorded.');
    return sendRequest(Object.freeze({ kind: 'request', r: r, values: Object.freeze({ paidOn: it.date, paymentMethod: it.method }), key: key, today: financeExecutionToday() }));
  }
  async function sendRequest(i){
    const out = await FinanceRequestApi.pay(i.r, i.values, i.key, i.today);
    const c = sessionBatchClassify(out);
    if(c === 'ok') return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Payment recorded: paid ' + i.values.paidOn + '; the expense is in Transactions.', { intent: i });
    if(c === 'session') return { status: 'session', out: out };
    if(c === 'ambiguous') return reconcileRequest(i, false);
    return sessionBatchWriteResult(out);
  }
  async function reconcileRequest(i, sendAgain){
    const back = await FinanceRequestApi.get(i.r.id);
    const c = sessionBatchClassify(back);
    if(c === 'session') return { status: 'session', out: back };
    if(c !== 'ok') return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'The payment may or may not have been recorded, and the request could not be read back. Check again.', { intent: i });
    const r = back.data;
    if(r.status === 'Paid' && r.payment && r.payment.paidOn === i.values.paidOn && r.payment.paymentMethod === i.values.paymentMethod)
      return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Payment recorded (confirmed by reading the request back).', { intent: i });
    if(r.status === 'Approved' && r.version === i.r.version){
      if(sendAgain) return sendRequest(i);                                   // the same body and key
      return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Not recorded as far as TAM OS can read. Use Retry to send the same payment again.', { intent: i });
    }
    return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'The request changed in another way (now ' + r.status + '). Open it and check it.', { intent: null });
  }

  const payDef = Object.freeze({
    step(it){ return it.request ? payRequest(it) : payPosting(it); },
    reconcile(it){
      if(!it.intent) return Promise.resolve(sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Check this payment before acting on it again.'));
      return it.intent.kind === 'posting' ? reconcilePosting(it.intent.i, false) : reconcileRequest(it.intent, false);
    },
    retry(it){
      if(!it.intent) return Promise.resolve(sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Check this payment before acting on it again.'));
      return it.intent.kind === 'posting' ? reconcilePosting(it.intent.i, true) : reconcileRequest(it.intent, true);
    },
    after(){ return load(); }
  });

  // The proposal: the selected rows re-read now, one date and one method for all of them.
  async function build(selected, date, method){
    const eligible = [], excluded = [];
    const months = {};
    for(let n = 0; n < selected.length; n++){
      const row = selected[n];
      if(row.posting){
        const m = row.posting.monthKey;
        if(!months[m]){
          const [fp, fx] = await Promise.all([FinancePostingApi.month(m), FinanceExecutionApi.month(m)]);
          if(sessionBatchClassify(fp) === 'session') return { session: true, out: fp };
          if(sessionBatchClassify(fx) === 'session') return { session: true, out: fx };
          months[m] = { fp: fp, fx: fx };
        }
        const r = months[m];
        if(!r.fp.ok || !r.fx.ok){ excluded.push({ label: row.label, reason: 'Its payment status could not be read now.' }); continue; }
        const now = r.fp.data.filter(function(x){ return x.id === row.posting.id; });
        if(now.length !== 1 || now[0].amount !== row.amount){ excluded.push({ label: row.label, reason: 'The posting changed. Reload the page.' }); continue; }
        if(r.fx.data.some(function(e){ return e.financePostingId === row.posting.id; })){ excluded.push({ label: row.label, reason: 'A payment is already recorded for it.' }); continue; }
        eligible.push({ id: row.id, label: SESSION_PAYMENTS_KIND_TEXT[row.kind] + ' ' + row.dateText + ' — ' + row.label, amount: row.amount, posting: now[0], date: date, method: method });
      } else {
        const f = await FinanceRequestApi.get(row.request.id);
        if(sessionBatchClassify(f) === 'session') return { session: true, out: f };
        if(!f.ok){ excluded.push({ label: row.label, reason: 'It could not be read now.' }); continue; }
        if(f.data.status !== 'Approved' || f.data.amount !== row.amount){ excluded.push({ label: row.label, reason: 'Now ' + f.data.status + (f.data.amount !== row.amount ? ', amount changed' : '') + '.' }); continue; }
        if(date < f.data.documentDate && f.data.kind === 'reimbursement'){ excluded.push({ label: row.label, reason: 'The payment date is before its expense date.' }); continue; }
        eligible.push({ id: row.id, label: SESSION_PAYMENTS_KIND_TEXT[row.kind] + ' — ' + row.label, amount: row.amount, request: f.data, date: date, method: method });
      }
    }
    const methodText = typeof sessionFinanceExecutionMethodText === 'function' ? sessionFinanceExecutionMethodText(method) : method;
    return { op: 'pay', title: 'Record ' + eligible.length + (eligible.length === 1 ? ' payment' : ' payments') + ' — paid ' + date + ' by ' + methodText,
      consequence: 'TAM OS records that each of these was ALREADY paid in full, outside TAM OS, on ' + date + ' by ' + methodText + '. TAM OS moves no money. A recorded payment cannot be undone here.',
      action: 'Record payments', needsAck: true, ackText: 'I confirm these payments were actually made outside TAM OS on ' + date + ' by ' + methodText + '.',
      eligible: eligible, excluded: excluded, total: sessionBatchSum(eligible.map(function(e){ return e.amount; })), def: payDef };
  }

  return Object.freeze({
    ensureLoaded(principal){
      if(!principal) return;
      const s = SessionPaymentsStore.snapshot();
      if(s.open && sessionBatchIsCeo(principal) && s.status === SESSION_PAYMENTS_STATUS.IDLE) load();
    },
    show(value){ if(!SessionBatch.active()){ SessionPaymentsStore.setOpen(value === true && ceo()); } },
    isOpen(){ return SessionPaymentsStore.snapshot().open; },
    reload(){ if(!SessionBatch.active()) return load(); },
    older(){ if(!SessionBatch.active()){ SessionPaymentsStore.moreMonths(); return load(); } },
    setDraft(name, value){ SessionPaymentsStore.setDraft(name, value); },
    scope(){ return 'payments'; },
    rowOf: rowOf,
    async propose(){
      const s = SessionPaymentsStore.snapshot();
      const missing = [];
      if(!financeExecutionIsDate(s.draft.date) || s.draft.date > financeExecutionToday()) missing.push('date');
      if(!financeExecutionIsMethod(s.draft.method)) missing.push('method');
      SessionPaymentsStore.setMissing(missing);
      if(missing.length){ paint(); return false; }
      const ids = SessionBatch.selected('payments');
      const rows = s.rows.filter(function(r){ return r.eligible && ids.indexOf(r.id) !== -1; });
      if(!rows.length) return false;
      return SessionBatch.propose('Checking the selected payments…', function(){ return build(rows, s.draft.date, s.draft.method); });
    }
  });
})();

function sessionPaymentsPerson(people, id){
  const hits = (people || []).filter(function(e){ return e.id === id; });
  return hits.length === 1 ? hits[0].fullName + ' (' + hits[0].employeeCode + ')' : 'Unknown employee';
}
