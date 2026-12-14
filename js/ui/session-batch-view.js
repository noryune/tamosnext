/* ============================================================
   SESSION BATCH VIEW (UX-OPS-1, Owner GO 2026-12-02) — js/ui/session-batch-view.js
   ------------------------------------------------------------
   The one confirmation, progress and result card of SessionBatch, shown above the section that
   started it (Payroll, Overtime, Payments):
     - while a proposal is built: "Checking…" (nothing is sent);
     - a proposal (OD-3): the operation, its consequence, the OD-1 note, every eligible record with
       its authoritative amount and the exact total, every excluded record with its reason, an
       acknowledgement where the operation needs one, Back and the action;
     - a batch: progress, then each record Done / Skipped / Failed / Outcome unknown with its reason;
       Cancel (stops after the record in flight), Check again (reads only), Retry (reconciles, then
       re-sends the SAME request), and Close — which, with an unknown outcome, needs the CEO to
       state that they checked the records.
   Every value is escaped; amounts are the server's strings. Classic shared global scope.
   ============================================================ */

const SESSION_BATCH_TONES = Object.freeze({ pending: 'neutral', running: 'info', done: 'done', skipped: 'neutral', failed: 'stop', unknown: 'attention' });

function sessionBatchAmountHTML(a){ return typeof a === 'string' && a ? moneyHTML(a) : '<span class="ux-muted">—</span>'; }

function sessionBatchProposalHTML(p){
  if(p.error) return '<section class="card ux-batch" aria-labelledby="swbTitle"><h2 class="section-title" id="swbTitle" tabindex="-1">Nothing to confirm</h2>'
    + '<p class="auth-message auth-message-warn" role="alert">' + escapeHtml(p.error) + '</p>'
    + '<div class="auth-actions"><button class="btn" type="button" id="swbBack">Back</button></div></section>';
  const rows = p.eligible.map(function(e){ return '<tr><td>' + escapeHtml(e.label) + '</td><td>' + sessionBatchAmountHTML(e.amount) + '</td></tr>'; }).join('');
  const excluded = p.excluded.length ? '<h3 class="section-title">Not included (' + p.excluded.length + ')</h3><ul class="ux-batch-excluded">'
    + p.excluded.map(function(x){ return '<li>' + escapeHtml(x.label) + ' — ' + escapeHtml(x.reason) + '</li>'; }).join('') + '</ul>' : '';
  const none = !p.eligible.length;
  const ack = p.needsAck && !none ? '<label class="checkbox-row"><input type="checkbox" id="swbAck"' + (p.ack ? ' checked' : '') + '> ' + escapeHtml(p.ackText || 'I confirm.') + '</label>' : '';
  const total = p.total !== null && p.total !== undefined && p.eligible.some(function(e){ return typeof e.amount === 'string'; })
    ? '<dl class="ux-kv"><dt>Records</dt><dd>' + p.eligible.length + '</dd><dt>Total</dt><dd>' + moneyHTML(p.total) + '</dd></dl>' : '<dl class="ux-kv"><dt>Records</dt><dd>' + p.eligible.length + '</dd></dl>';
  const blocked = none || (p.needsAck && !p.ack);
  return '<section class="card ux-batch" aria-labelledby="swbTitle"><h2 class="section-title" id="swbTitle" tabindex="-1">' + escapeHtml(p.title) + '</h2>'
    + '<p class="auth-lead">' + escapeHtml(p.consequence || '') + '</p>'
    + '<p class="hint">' + escapeHtml(SESSION_BATCH_OD1_NOTE) + ' Each record is checked again just before it is sent; a record that changed is skipped, not sent.</p>'
    + total
    + (none ? '<p class="auth-message auth-message-warn" role="alert">None of the selected records can be included now.</p>'
      : '<div class="table-wrap"><table><thead><tr><th scope="col">Record</th><th scope="col">Amount</th></tr></thead><tbody>' + rows + '</tbody></table></div>')
    + excluded + ack
    + '<div class="auth-actions"><button class="btn" type="button" id="swbBack">Back</button>'
    + (none ? '' : '<button class="btn btn-danger" type="button" id="swbConfirm"' + (blocked ? ' disabled' : '') + '>' + escapeHtml(p.action || 'Confirm') + ' (' + p.eligible.length + ')</button>')
    + '</div></section>';
}

function sessionBatchRunHTML(r){
  const n = r.items.length;
  const count = function(st){ return r.items.filter(function(i){ return i.status === st; }).length; };
  const finished = n - count('pending') - count('running');
  const running = r.phase === 'running';
  const unknown = count('unknown');
  const summary = ['done', 'skipped', 'failed', 'unknown'].filter(function(st){ return count(st); })
    .map(function(st){ return SESSION_BATCH_STATE_TEXT[st] + ' ' + count(st); }).join(' · ');
  const rows = r.items.map(function(i){
    return '<tr><td>' + escapeHtml(i.label) + '</td><td>' + sessionBatchAmountHTML(i.amount) + '</td><td>' + statusBadgeHTML(SESSION_BATCH_STATE_TEXT[i.status], SESSION_BATCH_TONES[i.status]) + '</td>'
      + '<td>' + (i.reason ? escapeHtml(i.reason) : '') + '</td></tr>';
  }).join('');
  let controls;
  if(running) controls = '<button class="btn" type="button" id="swbCancel"' + (r.cancel ? ' disabled' : '') + '>' + (r.cancel ? 'Stopping after this record…' : 'Cancel') + '</button>';
  else controls = (unknown ? '<button class="btn btn-accent" type="button" id="swbRecheck">Check again</button>' : '')
    + (r.retryable ? '<button class="btn" type="button" id="swbRetry">Retry the same request</button>' : '')
    + (unknown ? '<label class="checkbox-row"><input type="checkbox" id="swbChecked"> I have checked the records whose outcome is unknown</label>' : '')
    + '<button class="btn" type="button" id="swbDismiss"' + (unknown ? ' disabled' : '') + '>Close</button>';
  return '<section class="card ux-batch" aria-labelledby="swbTitle"' + (running ? ' aria-busy="true"' : '') + '><h2 class="section-title" id="swbTitle" tabindex="-1">' + escapeHtml(r.title) + '</h2>'
    + '<div class="ux-batch-progress"><progress id="swbProgress" max="' + n + '" value="' + finished + '">' + finished + ' of ' + n + '</progress>'
    + '<span role="status">' + (running ? 'Working: ' : 'Finished: ') + finished + ' of ' + n + (summary ? ' — ' + escapeHtml(summary) : '') + '</span></div>'
    + (unknown && !running ? '<p class="auth-message auth-message-warn" role="alert">The outcome of ' + unknown + (unknown === 1 ? ' record is' : ' records are')
      + ' unknown. Nothing else can be changed until you check: use Check again (reads only), or Retry to send exactly the same request again.</p>' : '')
    + '<div class="table-wrap"><table><thead><tr><th scope="col">Record</th><th scope="col">Amount</th><th scope="col">Result</th><th scope="col">Reason</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
    + '<div class="auth-actions">' + controls + '</div></section>';
}

// The card for the current batch state, or '' when there is nothing to show.
function sessionBatchPanelHTML(){
  if(typeof SessionBatch !== 'object') return '';
  const b = SessionBatch.snapshot();
  if(b.preparing) return '<section class="card ux-batch" aria-busy="true"><p class="auth-lead" role="status">' + escapeHtml(b.preparing.title) + '</p></section>';
  if(b.proposal) return sessionBatchProposalHTML(b.proposal);
  if(b.run) return sessionBatchRunHTML(b.run);
  return '';
}

function bindSessionBatch(app){
  const click = function(id, fn){ const el = app.querySelector('#' + id); if(el) el.addEventListener('click', fn); };
  click('swbBack', function(){ SessionBatch.cancelProposal(); });
  click('swbConfirm', function(){ SessionBatch.confirm(); });
  click('swbCancel', function(){ SessionBatch.cancel(); });
  click('swbRecheck', function(){ SessionBatch.recheck(); });
  click('swbRetry', function(){ SessionBatch.retryUnknown(); });
  const ack = app.querySelector('#swbAck');
  if(ack) ack.addEventListener('change', function(){ SessionBatch.setAck(this.checked); });
  const checked = app.querySelector('#swbChecked');
  const dismiss = app.querySelector('#swbDismiss');
  if(checked && dismiss) checked.addEventListener('change', function(){ dismiss.disabled = !this.checked; });
  if(dismiss) dismiss.addEventListener('click', function(){ SessionBatch.dismiss(!!(checked && checked.checked)); });
}
