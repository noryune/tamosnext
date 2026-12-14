/* ============================================================
   SESSION PAYMENTS VIEW (UX-OPS-1, Owner GO 2026-12-02) — js/ui/session-payments-view.js
   ------------------------------------------------------------
   The CEO's Payments page over SessionPayments: what is owed and not yet recorded as paid (each
   row: source, employee or payee, amount, status, age, a link to its record), Committed payroll not
   yet posted to Finance (a link to Payroll), the one payment date and method of this batch, and
   "Record selected payments" — which only opens the batch confirmation (SessionBatch). TAM OS
   moves no money: the page records payments already made outside it. Every value is escaped.
   Classic shared global scope.
   ============================================================ */

function sessionPaymentsAgeText(days){
  if(days < 0) return 'due in ' + (-days) + (days === -1 ? ' day' : ' days');
  if(days === 0) return 'today';
  return days + (days === 1 ? ' day' : ' days');
}

function sessionPaymentsRowHTML(r, i, lock){
  const picked = SessionBatch.isSelected('payments', r.id);
  const pick = r.eligible
    ? '<input type="checkbox" class="ux-pick" id="swyPick' + i + '"' + (picked ? ' checked' : '') + lock + ' aria-label="Select ' + escapeHtml(r.label) + '">' : '';
  const status = r.eligible
    ? statusBadgeHTML(r.request ? 'Approved — not paid' : 'Posted — not paid', 'planned')
    : statusBadgeHTML('Check', 'attention') + '<div class="hint">' + escapeHtml(r.check) + '</div>';
  return '<tr' + (picked ? ' class="ux-row-picked"' : '') + '><td class="ux-pick-cell">' + pick + '</td>'
    + '<td>' + escapeHtml(SESSION_PAYMENTS_KIND_TEXT[r.kind] || r.kind) + '<div class="ux-muted">' + escapeHtml(r.dateText) + '</div></td>'
    + '<td>' + escapeHtml(r.label) + '</td><td>' + moneyHTML(r.amount) + '</td><td>' + status + '</td>'
    + '<td>' + escapeHtml(sessionPaymentsAgeText(r.ageDays)) + '</td>'
    + '<td><button class="btn" type="button" id="swyOpen' + i + '"' + lock + '>Open</button></td></tr>';
}

function sessionPaymentsFormHTML(s, lock, chosen){
  const miss = function(n){ return s.missing.indexOf(n) !== -1; };
  const opts = '<option value="">Choose…</option>' + FINANCE_EXECUTION_PAYMENT_METHODS.map(function(m){
    return '<option value="' + escapeHtml(m) + '"' + (s.draft.method === m ? ' selected' : '') + '>' + escapeHtml(sessionFinanceExecutionMethodText(m)) + '</option>';
  }).join('');
  const total = sessionBatchSum(chosen.map(function(r){ return r.amount; }));
  return '<div class="ux-batch-bar ux-pay-form" role="group" aria-label="Record selected payments">'
    + '<span class="ux-batch-count" role="status">' + chosen.length + ' selected' + (chosen.length ? ' — ' + moneyHTML(total) : '') + '</span>'
    + '<label for="swyDate">Payment date</label><input class="input" type="date" id="swyDate" max="' + escapeHtml(s.today || '') + '" value="' + escapeHtml(s.draft.date) + '"' + lock
    + (miss('date') ? ' aria-invalid="true"' : '') + '>'
    + '<label for="swyMethod">Payment method</label><select class="input" id="swyMethod"' + lock + (miss('method') ? ' aria-invalid="true"' : '') + '>' + opts + '</select>'
    + '<button class="btn btn-accent" type="button" id="swyRecordBtn"' + (lock || !chosen.length ? ' disabled' : '') + '>Record selected payments</button>'
    + '<button class="btn" type="button" id="swyClearBtn"' + (lock || !chosen.length ? ' disabled' : '') + '>Clear selection</button></div>'
    + (s.missing.length ? '<p class="auth-message auth-message-warn" role="alert">' + escapeHtml((miss('date') ? 'Enter the date the payments were made (today or earlier). ' : '') + (miss('method') ? 'Choose how they were paid.' : '')) + '</p>' : '')
    + '<p class="hint">One date and one method per batch: payments made on different dates or by different methods are recorded in separate batches.</p>';
}

function sessionPaymentsUnpostedHTML(s, lock){
  if(!s.unposted.length) return '';
  const total = sessionBatchSum(s.unposted.map(function(u){ return u.amount; }));
  const months = [];
  s.unposted.forEach(function(u){ if(months.indexOf(u.month) === -1) months.push(u.month); });
  return '<section class="card" aria-labelledby="swyUnpostedTitle"><h2 class="section-title" id="swyUnpostedTitle">Committed, not yet posted to Finance (' + s.unposted.length + ')</h2>'
    + '<p class="hint">These are payroll obligations, not yet payable here: post them to Finance in Payroll first. Total ' + moneyHTML(total) + '.</p>'
    + '<div class="auth-actions">' + months.map(function(m){
      return '<button class="btn" type="button" data-swy-month="' + escapeHtml(m) + '"' + lock + '>Open Payroll for ' + escapeHtml(sessionPayrollMonthLabel(m)) + '</button>';
    }).join('') + '</div></section>';
}

function renderSessionPaymentsHTML(){
  const s = SessionPaymentsStore.snapshot();
  const lock = SessionBatch.blocking() ? ' disabled' : '';
  const intro = '<p class="auth-lead">What TAM OS shows as owed and not yet recorded as paid. Recording a payment here does not send money: '
    + 'it records a payment you already made outside TAM OS (bank, cash or other). Obligations are separate from actual cash movements, which appear in Transactions once recorded.</p>';
  if(s.status !== SESSION_PAYMENTS_STATUS.READY) return intro + '<p class="auth-lead" role="status" aria-busy="true">Reading what is owed…</p>';
  const ids = SessionBatch.selected('payments');
  const chosen = s.rows.filter(function(r){ return r.eligible && ids.indexOf(r.id) !== -1; });
  const eligible = s.rows.filter(function(r){ return r.eligible; });
  const owed = sessionBatchSum(eligible.map(function(r){ return r.amount; }));
  const errors = s.errors.map(function(e){ return '<p class="auth-message auth-message-warn" role="alert">' + escapeHtml(e) + '</p>'; }).join('');
  const all = eligible.length && eligible.every(function(r){ return ids.indexOf(r.id) !== -1; });
  const table = s.rows.length
    ? '<div class="table-wrap"><table><thead><tr><th scope="col" class="ux-pick-cell"><input type="checkbox" class="ux-pick" id="swyPickAll"' + (all ? ' checked' : '') + (lock || !eligible.length ? ' disabled' : '') + ' aria-label="Select every payable row"></th>'
      + '<th scope="col">Source</th><th scope="col">Employee or payee</th><th scope="col">Amount</th><th scope="col">Status</th><th scope="col">Age</th><th scope="col" aria-label="Open record"></th></tr></thead><tbody>'
      + s.rows.map(function(r, i){ return sessionPaymentsRowHTML(r, i, lock); }).join('') + '</tbody></table></div>'
    : '<div class="empty">Nothing is waiting to be recorded as paid.</div>';
  return intro + errors
    + '<dl class="ux-kv"><dt>Payable now</dt><dd>' + eligible.length + '</dd><dt>Total owed</dt><dd>' + moneyHTML(owed) + '</dd>'
    + '<dt>Payroll months read</dt><dd>' + escapeHtml(sessionPayrollMonthLabel(OvertimeCalendar.shift(s.today.slice(0, 7), 1 - s.months))) + ' – ' + escapeHtml(sessionPayrollMonthLabel(s.today.slice(0, 7))) + '</dd></dl>'
    + (eligible.length ? sessionPaymentsFormHTML(s, lock, chosen) : '')
    + table
    + '<div class="auth-actions"><button class="btn" type="button" id="swyReloadBtn"' + lock + '>Read again</button>'
    + (s.months < SESSION_PAYMENTS_MAX_MONTHS ? '<button class="btn" type="button" id="swyOlderBtn"' + lock + '>Show older months</button>' : '') + '</div>'
    + sessionPaymentsUnpostedHTML(s, lock);
}

function bindSessionPayments(app){
  const s = SessionPaymentsStore.snapshot();
  const click = function(id, fn){ const el = app.querySelector('#' + id); if(el) el.addEventListener('click', function(){ if(el.isConnected !== false) fn(); }); };
  click('swyReloadBtn', function(){ SessionPayments.reload(); });
  click('swyOlderBtn', function(){ SessionPayments.older(); });
  click('swyRecordBtn', function(){ SessionPayments.propose(); });
  click('swyClearBtn', function(){ SessionBatch.clearSelection(); });
  const all = app.querySelector('#swyPickAll');
  if(all) all.addEventListener('change', function(){
    if(this.checked) SessionBatch.selectAll('payments', s.rows.filter(function(r){ return r.eligible; }).map(function(r){ return r.id; }));
    else SessionBatch.clearSelection();
  });
  s.rows.forEach(function(r, i){
    const el = app.querySelector('#swyPick' + i);
    if(el) el.addEventListener('change', function(){ SessionBatch.toggle('payments', r.id, this.checked); });
  });
  [['swyDate', 'date'], ['swyMethod', 'method']].forEach(function(f){
    const el = app.querySelector('#' + f[0]);
    if(!el) return;
    const keep = function(){ SessionPayments.setDraft(f[1], this.value); };
    el.addEventListener('input', keep); el.addEventListener('change', keep);
  });
  s.rows.forEach(function(r, i){ click('swyOpen' + i, function(){ sessionPaymentsOpen(r); }); });
  const months = app.querySelectorAll('[data-swy-month]');
  for(let c = 0; c < months.length; c++) months[c].addEventListener('click', function(){
    const m = this.getAttribute('data-swy-month');
    SessionRouter.push = true;
    if(sessionGoTo('payroll')) SessionPayroll.setMonth(m); else SessionRouter.push = false;
  });
}

// The originating record: a payroll plan or supplemental payroll (Payroll), or a request.
function sessionPaymentsOpen(r){
  SessionRouter.push = true;
  if(r.request){
    if(!sessionGoTo('requests')){ SessionRouter.push = false; return; }
    SessionRequests.reopen(r.request.id);
    return;
  }
  if(!sessionGoTo('payroll')){ SessionRouter.push = false; return; }
  const loading = SessionPayroll.setMonth(r.month);
  Promise.resolve(loading).then(function(){
    if(r.kind === 'supplementalPayroll') SessionPayroll.openSupplemental(r.sourceId); else SessionPayroll.openDetail(r.sourceId);
  });
}
