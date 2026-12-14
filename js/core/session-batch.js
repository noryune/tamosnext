/* ============================================================
   SESSION BATCH OPERATIONS (UX-OPS-1, Owner GO 2026-12-02, OD-2 / OD-3) — js/core/session-batch.js
   ------------------------------------------------------------
   One sequential runner for the CEO's batch work — bulk payroll, the overtime worksheet and the
   Payments page — over the EXISTING per-record API calls only. A batch is a list of independent
   records, each sent through the same strict client, version check, idempotency key and audit
   attribution as a single action (OD-2 = A: per record, never all-or-nothing):

     - at most SESSION_BATCH_MAX records; ONE batch at a time; records run strictly one after another
       (no parallel financial writes); a second start, or a start while an outcome is unknown, is
       refused. While a batch runs, navigation and every per-record write are disabled. A submission
       that reads before it starts (the overtime worksheet) RESERVES the runner synchronously, before
       its first await; the reservation blocks like a running batch and is consumed by its own start
       or released on every other exit (F-01, independent review 2026-12-02).
     - every record is read fresh from the server immediately before its write, and its material
       values (status, version, amount) are compared with what was shown or confirmed; anything that
       moved is SKIPPED with its reason ("confirm again") — nothing is sent for it.
     - each record ends Done, Skipped, Failed or Outcome unknown, with an actionable reason.
     - an outcome that cannot be known (503, network, timeout, 500, a non-confirming 2xx) is
       RECONCILED at once against an authoritative read. Proven applied: Done. Proven not applied
       (a version-guarded transition still at its old version): Failed, "not applied — run it
       again". Otherwise Outcome unknown, and the batch STOPS: nothing further is sent until the
       record is checked. A retry of a keyed write (commit, posting, payment) re-sends exactly the
       same body and idempotency key after a fresh reconciliation; a key is never replaced because a
       request timed out. An uncertain overtime creation (no key exists for it) is never re-sent.
     - Cancel stops after the record in flight. Session loss, a different principal or a 429 stops
       the batch; the records not started are Skipped and say why.
     - intents and keys live in this module's memory only (never storage, the URL or history); a
       reload, sign-out or principal change forgets them — the server's records stay authoritative
       and every later attempt starts from a fresh read and a fresh confirmation.

   Money: amounts are the server's exact "N.NN" strings; a total is their exact sum in whole cents
   (BigInt), shown with the same formatter — never a float, never rounded.

   Batch confirmations (OD-3): an operation that is final or settles money (Commit, Post to
   Finance, overtime Approve, Record payment) is PROPOSED first: the proposal is built from fresh
   reads and names the operation, its consequence, the eligible records with the authoritative
   total, and every excluded record with its reason. Only "Confirm" starts it. Reversible
   transitions (payroll Approve, overtime Submit / Review) run without a confirmation.

   OD-1: every record is the signed-in CEO's own action. The words shown never call these steps an
   independent approval; any external approval the company requires still applies.

   Classic shared global scope; top-level `const` bindings, not on window.
   ============================================================ */

const SESSION_BATCH_MAX = 100;
const SESSION_BATCH_STATES = Object.freeze({ PENDING: 'pending', RUNNING: 'running', DONE: 'done', SKIPPED: 'skipped', FAILED: 'failed', UNKNOWN: 'unknown' });
const SESSION_BATCH_STATE_TEXT = Object.freeze({ pending: 'Waiting', running: 'In progress', done: 'Done', skipped: 'Skipped', failed: 'Failed', unknown: 'Outcome unknown' });
const SESSION_BATCH_INVALID = 'INVALID_RESPONSE';
const SESSION_BATCH_AMBIGUOUS_KINDS = Object.freeze([API_RESULT_KINDS.UNAVAILABLE, API_RESULT_KINDS.SERVER_ERROR, SESSION_BATCH_INVALID]);
const SESSION_BATCH_OD1_NOTE = 'Recorded in TAM OS as your own action as CEO. It is not an independent approval; any external approval the company requires still applies.';

// The exact sum of "N.NN" amount strings, as "N.NN"; null when any is not one.
function sessionBatchSum(amounts){
  let cents = BigInt(0);
  for(let i = 0; i < amounts.length; i++){
    const m = /^(0|[1-9][0-9]*)\.([0-9]{2})$/.exec(typeof amounts[i] === 'string' ? amounts[i] : '');
    if(!m) return null;
    cents += BigInt(m[1]) * BigInt(100) + BigInt(m[2]);
  }
  const s = cents.toString().padStart(3, '0');
  return s.slice(0, -2) + '.' + s.slice(-2);
}

// What an API outcome means to a batch: ok | session | rate | ambiguous | refused.
function sessionBatchClassify(out){
  if(!out) return 'ambiguous';
  if(out.recovery === 'unavailable' || out.recovery === 'principal_changed' || out.recovery === 'signed_out') return 'session';
  if(out.ok) return 'ok';
  if(out.kind === API_RESULT_KINDS.UNAUTHENTICATED) return 'session';
  if(out.kind === API_RESULT_KINDS.RATE_LIMITED) return 'rate';
  if(SESSION_BATCH_AMBIGUOUS_KINDS.indexOf(out.kind) !== -1 && !out.local) return 'ambiguous';
  return 'refused';
}
// The actionable words for a definite refusal of a write.
function sessionBatchRefusedText(out){
  const k = out && out.kind;
  if(k === API_RESULT_KINDS.CONFLICT) return 'TAM OS refused it: the record changed or no longer allows this step. Open it, check it and act again.';
  if(k === API_RESULT_KINDS.NOT_FOUND) return 'The record is no longer available.';
  if(k === API_RESULT_KINDS.DENIED) return 'You do not have permission to make this change.';
  if(k === API_RESULT_KINDS.VALIDATION) return 'TAM OS did not accept the values' + (out.fields && out.fields.length ? ' (' + out.fields.join(', ') + ')' : '') + '. Nothing was changed.';
  return 'TAM OS refused the change. Nothing was changed.';
}
function sessionBatchResult(status, reason, extra){ return Object.freeze(Object.assign({ status: status, reason: reason || '' }, extra || {})); }
function sessionBatchPrincipal(){ return typeof AuthBoot === 'object' && AuthBoot && typeof AuthBoot.snapshot === 'function' ? AuthBoot.snapshot().principal : null; }
function sessionBatchIsCeo(p){ return !!p && p.principalType === PRINCIPAL_TYPES.CEO; }
// The session consequence of an outcome — the same rules every section applies.
function sessionBatchSessionEnd(out){
  if(out && out.recovery === 'unavailable'){ AuthBoot.sessionUncertain(); return; }
  AuthBoot.sessionLost();
}

/* ---------- the runner ---------- */
const SessionBatch = (function(){
  let gen = 0;
  let principalKey = null;
  let proposal = null;    // { op, title, consequence, note, eligible, excluded, total, needsAck, ack, fields, def }
  let run = null;         // { op, title, items, phase, cancel, stopReason, def }
  let preparing = null;   // { title } while a proposal is being built from fresh reads
  let reserved = null;    // F-01: the token of a submission reading before its start (taken synchronously)
  let selection = { scope: null, ids: [] };
  let unloadBound = false;

  function paint(){ if(typeof render === 'function') render(); }
  function keyOf(p){ return p ? [p.userId, p.principalType, p.employeeId || ''].join('|') : null; }
  function bindUnload(){
    if(unloadBound || typeof addEventListener !== 'function') return;
    unloadBound = true;
    addEventListener('beforeunload', function(e){
      if(!run || !(run.phase === 'running' || hasUnknown())) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }
  function hasUnknown(){ return !!run && run.items.some(function(i){ return i.status === SESSION_BATCH_STATES.UNKNOWN; }); }
  function active(){ return !!preparing || !!reserved || (!!run && run.phase === 'running'); }
  function blocking(){ return active() || hasUnknown(); }
  function freezeItem(i){ return Object.freeze(Object.assign({}, i)); }
  function setItem(n, patch){ run.items[n] = Object.assign({}, run.items[n], patch); }

  function stopRest(from, reason){
    for(let n = from; n < run.items.length; n++){
      if(run.items[n].status === SESSION_BATCH_STATES.PENDING) setItem(n, { status: SESSION_BATCH_STATES.SKIPPED, reason: reason });
    }
  }

  // Runs run.items[from..] one at a time through `call(item)` (a step, a reconcile or a retry).
  async function loop(call, only){
    const mine = gen;
    run.phase = 'running';
    paint();
    for(let n = 0; n < run.items.length; n++){
      const it = run.items[n];
      if(only ? !only(it) : it.status !== SESSION_BATCH_STATES.PENDING) continue;
      if(run.cancel){ stopRest(n, 'Not started: the batch was cancelled.'); break; }
      setItem(n, { status: SESSION_BATCH_STATES.RUNNING });
      paint();
      let r;
      try { r = await call(run.items[n]); }
      catch(_e){ r = sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'TAM OS could not tell whether this change was made. Check the record before acting on it again.'); }
      if(mine !== gen || !run) return;                                    // signed out / another principal: forgotten
      if(r.status === 'session'){
        setItem(n, { status: SESSION_BATCH_STATES.UNKNOWN, reason: 'The session ended while this record was being processed. Sign in again and check it.' });
        stopRest(n + 1, 'Not started: the session ended.');
        run.phase = 'finished';
        sessionBatchSessionEnd(r.out);
        return;
      }
      setItem(n, { status: r.status, reason: r.reason, intent: r.intent !== undefined ? r.intent : run.items[n].intent, result: r.result !== undefined ? r.result : run.items[n].result });
      if(r.status === SESSION_BATCH_STATES.UNKNOWN){ stopRest(n + 1, 'Not started: an earlier outcome is unknown. Check it first.'); break; }
      if(r.stop){ stopRest(n + 1, r.stop); break; }
    }
    if(mine !== gen || !run) return;
    run.phase = 'finished';
    if(run.def && typeof run.def.after === 'function'){ try { await run.def.after(run); } catch(_e){ /* the reads report their own errors */ } }
    if(mine !== gen) return;
    paint();
  }

  return Object.freeze({
    MAX: SESSION_BATCH_MAX,
    bindPrincipal(principal){
      const k = keyOf(principal);
      if(principalKey !== null && k !== principalKey) this.clear();
      principalKey = k;
      bindUnload();
    },
    clear(){ gen++; proposal = null; run = null; preparing = null; reserved = null; selection = { scope: null, ids: [] }; principalKey = null; },
    active: active,
    // F-01: a submission that reads before it starts reserves the runner SYNCHRONOUSLY, before its first
    // await: a second submission (any button, any page) is refused until the reservation is consumed by
    // start(…, token) or released. Only clear() (sign-out, another principal) drops it; a repaint or a
    // navigation attempt cannot (navigation is refused while active()). Memory only.
    reserve(){
      if(blocking()) return null;
      const token = Object.freeze({});
      reserved = token;
      paint();
      return token;
    },
    holds(token){ return !!token && reserved === token; },
    release(token){ if(token && reserved === token){ reserved = null; paint(); } },
    blocking: blocking,
    hasUnknown: hasUnknown,
    snapshot(){
      return Object.freeze({
        preparing: preparing,
        proposal: proposal ? Object.freeze(Object.assign({}, proposal, { def: undefined })) : null,
        run: run ? Object.freeze({ op: run.op, title: run.title, phase: run.phase, cancel: run.cancel, items: Object.freeze(run.items.map(freezeItem)),
          retryable: run.items.some(function(i){ return i.status === SESSION_BATCH_STATES.UNKNOWN && !!(run.def && run.def.retry && i.intent); }) }) : null
      });
    },
    // Selection: ids of one scope ('payroll:YYYY-MM', 'overtime:YYYY-MM', 'payments'); memory only.
    selected(scope){ return selection.scope === scope ? selection.ids.slice() : []; },
    isSelected(scope, id){ return selection.scope === scope && selection.ids.indexOf(id) !== -1; },
    toggle(scope, id, on){
      if(blocking()) return;
      if(selection.scope !== scope) selection = { scope: scope, ids: [] };
      const at = selection.ids.indexOf(id);
      if(on && at === -1 && selection.ids.length < SESSION_BATCH_MAX) selection.ids.push(id);
      if(!on && at !== -1) selection.ids.splice(at, 1);
      paint();
    },
    selectAll(scope, ids){
      if(blocking()) return;
      selection = { scope: scope, ids: ids.slice(0, SESSION_BATCH_MAX) };
      paint();
    },
    clearSelection(){ if(!blocking()){ selection = { scope: null, ids: [] }; paint(); } },
    // A proposal (a final or money step) is built from fresh reads by `build` and shown for
    // confirmation; `def` runs only after Confirm. Refused while anything else is open.
    async propose(title, build){
      if(blocking() || proposal || !sessionBatchIsCeo(sessionBatchPrincipal())) return false;
      const mine = gen;
      run = null;
      preparing = Object.freeze({ title: title });
      paint();
      let built;
      try { built = await build(); }
      catch(_e){ built = { error: 'TAM OS could not prepare the confirmation. Nothing was changed.' }; }
      if(mine !== gen) return false;
      preparing = null;
      if(built && built.session){ sessionBatchSessionEnd(built.out); return false; }
      proposal = Object.assign({ ack: false, needsAck: false, fields: null, excluded: [], eligible: [] }, built);
      paint();
      return true;
    },
    setAck(on){ if(proposal){ proposal.ack = on === true; paint(); } },
    cancelProposal(){ if(proposal && !active()){ proposal = null; paint(); } },
    // Confirm: the proposal's eligible records become the batch, exactly as shown.
    async confirm(){
      if(!proposal || active() || hasUnknown() || !proposal.def || !proposal.eligible.length || proposal.error) return false;
      if(proposal.needsAck && !proposal.ack) return false;
      const p = proposal;
      proposal = null;
      return this.start(p.op, p.title, p.eligible, p.def);
    },
    // Starts a batch over `items` ({ id, label, amount?, ... }) with def { step, reconcile?, retry?, after? }.
    // With a reservation `token`, only its holder may start, and starting consumes it (F-01).
    async start(op, title, items, def, token){
      if(token !== undefined){
        if(!token || reserved !== token) return false;
        reserved = null;
      }
      if(blocking() || !items.length || items.length > SESSION_BATCH_MAX || !sessionBatchIsCeo(sessionBatchPrincipal())) return false;
      proposal = null;
      run = { op: op, title: title, phase: 'running', cancel: false,
        items: items.map(function(i){ return Object.assign({}, i, { status: SESSION_BATCH_STATES.PENDING, reason: '', intent: null, result: null }); }), def: def };
      selection = { scope: null, ids: [] };
      await loop(function(it){ return def.step(it); });
      return true;
    },
    cancel(){ if(run && run.phase === 'running'){ run.cancel = true; paint(); } },
    // Check again: reconcile every unknown record against a fresh read (reads only).
    async recheck(){
      if(!run || active() || !hasUnknown() || !run.def || typeof run.def.reconcile !== 'function') return;
      run.cancel = false;
      const def = run.def;
      await loop(function(it){ return def.reconcile(it); }, function(it){ return it.status === SESSION_BATCH_STATES.UNKNOWN; });
    },
    // Retry: reconcile first; a keyed write proven not applied is re-sent with the SAME intent.
    async retryUnknown(){
      if(!run || active() || !hasUnknown() || !run.def || typeof run.def.retry !== 'function') return;
      run.cancel = false;
      const def = run.def;
      await loop(function(it){ return def.retry(it); }, function(it){ return it.status === SESSION_BATCH_STATES.UNKNOWN; });
    },
    // Close the results. With an unknown outcome the user must state that they checked it.
    dismiss(checked){
      if(!run || active()) return;
      if(hasUnknown() && checked !== true) return;
      run = null;
      paint();
    }
  });
})();

/* ---------- shared step helpers ---------- */
// After an ambiguous version-guarded transition: read the record; `applied(fresh)` and
// `unchanged(fresh)` decide Done / Failed (not applied) / Unknown.
async function sessionBatchSettleTransition(read, applied, unchanged){
  const back = await read();
  const c = sessionBatchClassify(back);
  if(c === 'session') return { status: 'session', out: back };
  if(c !== 'ok') return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'The server did not answer clearly and the record could not be read back. Check it before acting on it again.');
  if(applied(back.data)) return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Confirmed by reading the record back.');
  if(unchanged(back.data)) return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'Not applied: the server did not answer, and the record is unchanged. You can run it again.');
  return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'The record changed in another way. Check it before acting on it again.');
}
// A fresh read before a write: { ok, data } or a ready result to return.
async function sessionBatchFresh(read, what){
  const out = await read();
  const c = sessionBatchClassify(out);
  if(c === 'session') return { result: { status: 'session', out: out } };
  if(c === 'rate') return { result: sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Not started: TAM OS asked to slow down. Try again in a minute.', { stop: 'Not started: TAM OS asked to slow down.' }) };
  if(c !== 'ok') return { result: sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'Could not read ' + what + ' before changing it. Nothing was sent.') };
  return { data: out.data };
}
function sessionBatchWriteResult(out){
  const c = sessionBatchClassify(out);
  if(c === 'rate') return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'TAM OS asked to slow down. Nothing was changed. Try again in a minute.', { stop: 'Not started: TAM OS asked to slow down.' });
  return sessionBatchResult(SESSION_BATCH_STATES.FAILED, sessionBatchRefusedText(out));
}

/* ---------- bulk monthly payroll (CEO) ---------- */
// Eligibility over the month list as shown (UX only; every record is read fresh before its write).
function sessionPayrollBatchEligible(op, plan, postings){
  if(!plan) return false;
  if(op === 'approve') return plan.status === 'Draft' || plan.status === 'Reviewed';
  if(op === 'commit') return plan.status === 'Ready';
  if(op === 'post') return plan.status === 'Committed' && Array.isArray(postings)
    && !postings.some(function(f){ return f.sourceKind === 'payrollPlan' && f.sourceId === plan.id; });
  return false;
}
function sessionPayrollBatchLabel(p){ return p.employeeName + ' (' + p.employeeCode + ')'; }

const SessionPayrollBatch = (function(){
  function month(){ return SessionPayrollStore.snapshot().month; }
  function scope(){ return 'payroll:' + month(); }
  function listed(){ const s = SessionPayrollStore.snapshot(); return s.listMonth === s.month && Array.isArray(s.list) ? s.list : []; }
  function chosen(){ const ids = SessionBatch.selected(scope()); return listed().filter(function(p){ return ids.indexOf(p.id) !== -1; }); }
  function after(){ if(typeof SessionPayroll === 'object' && typeof SessionPayroll.reloadMonth === 'function') return SessionPayroll.reloadMonth(); }

  // Approve (Draft / Reviewed → Ready): reversible before Commit — no confirmation (OD-3).
  const approveDef = Object.freeze({
    async step(it){
      const f = await sessionBatchFresh(function(){ return PayrollApi.get(it.id); }, 'the plan');
      if(f.result) return f.result;
      const p = f.data.plan;
      if(p.status !== 'Draft' && p.status !== 'Reviewed') return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Now ' + p.status + ': nothing to approve.');
      if(p.totalAmount !== it.amount) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Its total changed since the list was shown. Check the plan and approve again.');
      const out = await PayrollApi.approve(p.id, p.version);
      const c = sessionBatchClassify(out);
      if(c === 'ok') return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Approved — not committed, not paid.');
      if(c === 'session') return { status: 'session', out: out };
      if(c === 'ambiguous') return sessionBatchSettleTransition(function(){ return PayrollApi.get(p.id); },
        function(d){ return d.plan.status === 'Ready' && d.plan.version === p.version + 1; },
        function(d){ return d.plan.status === p.status && d.plan.version === p.version; });
      return sessionBatchWriteResult(out);
    },
    after: after
  });

  // Commit (Ready → Committed): final — proposed with the fresh totals, drift excluded.
  const commitDef = Object.freeze({
    async step(it){
      const f = await sessionBatchFresh(function(){ return PayrollApi.get(it.id); }, 'the plan');
      if(f.result) return f.result;
      const p = f.data.plan;
      if(p.status === 'Committed' && p.version === it.version + 1 && p.totalAmount === it.amount) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Already committed.');
      if(p.status !== 'Ready' || p.version !== it.version || p.totalAmount !== it.amount) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'It changed after you confirmed (' + p.status + ', ' + rupiahDisplay(p.totalAmount) + '). Nothing was sent; confirm it again.');
      const key = payrollIdempotencyKey();
      if(key === null) return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'This browser cannot create the secure request key. Nothing was sent.');
      const intent = Object.freeze({ id: p.id, version: p.version, total: p.totalAmount, key: key });
      return commitSend(intent);
    },
    reconcile(it){ return commitReconcile(it, false); },
    retry(it){ return commitReconcile(it, true); },
    after: after
  });
  async function commitSend(intent){
    const out = await PayrollApi.commit(intent);
    const c = sessionBatchClassify(out);
    if(c === 'ok') return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Committed — a final payroll obligation, not a payment.', { intent: intent });
    if(c === 'session') return { status: 'session', out: out };
    if(c === 'ambiguous') return commitReconcile({ intent: intent }, false);
    return sessionBatchWriteResult(out);
  }
  async function commitReconcile(it, sendAgain){
    const i = it.intent;
    if(!i) return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Check this plan before acting on it again.');
    const back = await PayrollApi.get(i.id);
    const c = sessionBatchClassify(back);
    if(c === 'session') return { status: 'session', out: back };
    if(c !== 'ok') return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'The commit may or may not have been made, and the plan could not be read back. Check it again.', { intent: i });
    const p = back.data.plan;
    if(p.status === 'Committed' && p.version === i.version + 1 && p.totalAmount === i.total) return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Committed (confirmed by reading the plan back).', { intent: i });
    if(p.status === 'Ready' && p.version === i.version && p.totalAmount === i.total){
      if(sendAgain) return commitSend(i);                                   // the same body and key: the server's idempotent replay
      return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Not committed yet as far as TAM OS can read. Use Retry to send the same commit again.', { intent: i });
    }
    return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'The plan changed in another way (' + p.status + '). Nothing more was sent; open it and check it.', { intent: null });
  }

  // Post to Finance (Committed → one Planned posting): money — proposed with the fresh amounts.
  const postDef = Object.freeze({
    async step(it){
      const f = await sessionBatchFresh(function(){ return PayrollApi.get(it.id); }, 'the plan');
      if(f.result) return f.result;
      const p = f.data.plan;
      if(p.status !== 'Committed' || p.totalAmount !== it.amount) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'It changed after you confirmed. Nothing was sent; confirm it again.');
      const fin = await sessionBatchFresh(function(){ return FinancePostingApi.month(p.monthKey); }, 'the Finance postings');
      if(fin.result) return fin.result;
      const hits = fin.data.filter(function(x){ return x.sourceKind === 'payrollPlan' && x.sourceId === p.id; });
      if(hits.length) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Already posted to Finance.');
      const intent = financePostingIntent('payrollPlan', p);
      if(intent === null) return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'This browser cannot create the secure request key. Nothing was sent.');
      return postSend(intent);
    },
    reconcile(it){ return postReconcile(it, false); },
    retry(it){ return postReconcile(it, true); },
    after: after
  });
  async function postSend(intent){
    const out = await FinancePostingApi.post(intent);
    const c = sessionBatchClassify(out);
    if(c === 'ok') return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Posted to Finance as a planned obligation — not paid.', { intent: intent });
    if(c === 'session') return { status: 'session', out: out };
    if(c === 'ambiguous') return postReconcile({ intent: intent }, false);
    return sessionBatchWriteResult(out);
  }
  async function postReconcile(it, sendAgain){
    const i = it.intent;
    if(!i) return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Check this plan in Finance before acting on it again.');
    const back = await FinancePostingApi.month(i.monthKey);
    const c = sessionBatchClassify(back);
    if(c === 'session') return { status: 'session', out: back };
    if(c !== 'ok') return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'The posting may or may not have been made, and Finance could not be read back. Check it again.', { intent: i });
    const hits = back.data.filter(function(x){ return x.sourceKind === i.sourceKind && x.sourceId === i.sourceId; });
    if(hits.length === 1 && hits[0].amount === i.amount) return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Posted (confirmed by reading Finance back).', { intent: i });
    if(hits.length) return sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'Finance holds a different posting for this plan. Open it and check it.', { intent: null });
    if(sendAgain) return postSend(i);                                       // the same body and key: the server replays an original posting
    return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, 'Not posted yet as far as TAM OS can read. Use Retry to send the same posting again.', { intent: i });
  }

  // Builds the Commit or Post proposal from fresh reads of the chosen plans.
  async function build(op, plans){
    const eligible = [], excluded = [];
    let postings = null;
    if(op === 'post'){
      const fin = await FinancePostingApi.month(month());
      const c = sessionBatchClassify(fin);
      if(c === 'session') return { session: true, out: fin };
      if(c !== 'ok') return { error: 'Finance postings could not be read. Nothing was changed; try again.' };
      postings = fin.data;
    }
    for(let n = 0; n < plans.length; n++){
      const x = plans[n];
      const out = await PayrollApi.get(x.id);
      const c = sessionBatchClassify(out);
      if(c === 'session') return { session: true, out: out };
      if(c !== 'ok'){ excluded.push({ label: sessionPayrollBatchLabel(x), reason: 'Could not be read now.' }); continue; }
      const p = out.data.plan;
      if(op === 'commit'){
        if(p.status !== 'Ready'){ excluded.push({ label: sessionPayrollBatchLabel(p), reason: 'Not Ready (' + p.status + ').' }); continue; }
        const d = await PayrollApi.drift(p.id);
        const dc = sessionBatchClassify(d);
        if(dc === 'session') return { session: true, out: d };
        if(dc !== 'ok'){ excluded.push({ label: sessionPayrollBatchLabel(p), reason: 'Its inputs could not be checked now.' }); continue; }
        if(d.data.reasons && d.data.reasons.length){ excluded.push({ label: sessionPayrollBatchLabel(p), reason: 'Its salary or approved overtime changed since it was prepared. Return it to Draft and prepare payroll again.' }); continue; }
        eligible.push({ id: p.id, label: sessionPayrollBatchLabel(p), amount: p.totalAmount, version: p.version });
      } else {
        if(!sessionPayrollBatchEligible('post', p, postings)){ excluded.push({ label: sessionPayrollBatchLabel(p), reason: p.status !== 'Committed' ? 'Not Committed (' + p.status + ').' : 'Already posted to Finance.' }); continue; }
        eligible.push({ id: p.id, label: sessionPayrollBatchLabel(p), amount: p.totalAmount, version: p.version });
      }
    }
    const total = sessionBatchSum(eligible.map(function(e){ return e.amount; }));
    const monthText = typeof sessionPayrollMonthLabel === 'function' ? sessionPayrollMonthLabel(month()) : month();
    if(op === 'commit') return { op: 'commit', title: 'Commit ' + eligible.length + (eligible.length === 1 ? ' payroll plan' : ' payroll plans') + ' — ' + monthText,
      consequence: 'Each plan becomes the final payroll obligation for ' + monthText + ': it can no longer be changed, returned or cancelled. It is not a payment — nothing is paid and nothing is posted to Finance.',
      action: 'Commit payroll', eligible: eligible, excluded: excluded, total: total, def: commitDef };
    return { op: 'post', title: 'Post ' + eligible.length + (eligible.length === 1 ? ' payroll plan' : ' payroll plans') + ' to Finance — ' + monthText,
      consequence: 'Each plan becomes one planned Finance obligation of its committed total. Nothing is paid: a payment is recorded separately, on the Payments page, after it was actually made.',
      action: 'Post to Finance', eligible: eligible, excluded: excluded, total: total, def: postDef };
  }

  return Object.freeze({
    scope: scope,
    chosen: chosen,
    eligible(op){ const s = SessionPayrollStore.snapshot(); return chosen().filter(function(p){ return sessionPayrollBatchEligible(op, p, s.finMonth === s.month ? s.fin : null); }); },
    approve(){
      const items = this.eligible('approve').map(function(p){ return { id: p.id, label: sessionPayrollBatchLabel(p), amount: p.totalAmount }; });
      return SessionBatch.start('approve', 'Approve ' + items.length + (items.length === 1 ? ' payroll plan' : ' payroll plans'), items, approveDef);
    },
    proposeCommit(){
      const plans = this.eligible('commit');
      return SessionBatch.propose('Checking the selected plans…', function(){ return build('commit', plans); });
    },
    proposePost(){
      const plans = this.eligible('post');
      return SessionBatch.propose('Checking the selected plans…', function(){ return build('post', plans); });
    }
  });
})();
