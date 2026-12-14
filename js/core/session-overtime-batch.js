/* ============================================================
   SESSION OVERTIME WORKSHEET AND BULK APPROVAL (UX-OPS-1, Owner GO 2026-12-02) — js/core/session-overtime-batch.js
   ------------------------------------------------------------
   The CEO's monthly overtime worksheet (inspired by v2.11.0) and "Approve selected" over the
   existing overtime lifecycle, through SessionBatch (js/core/session-batch.js) and the existing
   OvertimeApi calls only — create, submit, review, valuation, approve. Nothing is skipped: every
   record still passes Draft → Submitted → Reviewed → Approved, each step its own audited call
   attributed to the CEO (OD-1: the CEO's own action, never an independent approval).

   SessionOvertimeSheet — memory only (never storage): open, month, and per active employee a
   row { overtimeDate, hours, workDescription } of strings, plus the fields the last check found
   invalid. A row with no hours is ignored. Several entries for one employee in a month are legitimate:
   the worksheet always CREATES new records and never changes or overwrites an existing one.

   Saving: one create per filled row. The month's records are read first; an ambiguous create
   (no idempotency key exists for it) is reconciled against a second read — exactly one NEW record
   (not in the first read, not claimed by another row) of that employee holding exactly the values
   sent proves it; anything else is Outcome unknown, the batch stops, and the row is NEVER sent
   again automatically ("check the month list before entering it again"). Save as drafts, Save and
   approve and Approve selected share one runner reservation taken before their first await (F-01):
   an overlapping submission is refused, and a submission whose worksheet was replaced or whose
   reservation was dropped meanwhile sends nothing.

   Approval is two steps:
     1. prepare (no confirmation — reversible lifecycle steps): each record is moved on to Reviewed
        (submit, then review — version-guarded) and its valuation preview is read from the server;
     2. the approval PROPOSAL: the records with their authoritative amounts, the exact total and the
        excluded records with reasons; only Confirm approves. Before each approval the record and its
        valuation are read again; a changed version, hours or amount is SKIPPED (confirm again).
   Approved is final (OD-3: confirmed).

   F-04 (Owner GO 2026-12-02): a POSSIBLE DUPLICATE is another record, not Rejected, of the same employee,
   month, day (both without a day counts as the same) and hours. Equal fields do not prove the same work,
   so nothing is ever merged, deleted or changed: the month list and the record mark it, the proposal
   EXCLUDES it with the conflicting records named (the month is read again for the proposal, and again
   before each approval), and the CEO resolves it by rejecting the extra record. The server itself refuses
   an approval while an equivalent record is already Approved (OvertimeService::approve) — the page is
   only the explanation, never the protection.

   Classic shared global scope; top-level `const` bindings, not on window.
   ============================================================ */

// F-04: the other records of `list` that are possible duplicates of `r` (exact strings, as sent by the server).
function sessionOvertimeEquivalents(list, r){
  if(!r || !Array.isArray(list)) return [];
  return list.filter(function(o){
    return o && o.id !== r.id && o.status !== 'Rejected' && o.employeeId === r.employeeId && o.monthKey === r.monthKey
      && o.hours === r.hours && (o.overtimeDate || null) === (r.overtimeDate || null);
  });
}
// F-04: the possible duplicates of the record `d` in the month list held by `w` (none when that list is another month's).
function sessionOvertimeListEquivalents(w, d){
  return w && d && w.listMonth === d.monthKey ? sessionOvertimeEquivalents(w.list, d) : [];
}
function sessionOvertimeEquivalentsText(list){
  return list.map(function(o){ return (o.overtimeDate || 'whole month') + ', ' + o.hours + ' h, ' + o.status; }).join('; ');
}
function sessionOvertimeDuplicateReason(twins){
  return 'Possible duplicate — the same employee, day and hours as ' + (twins.length === 1 ? 'another record' : twins.length + ' other records') + ' (' + sessionOvertimeEquivalentsText(twins)
    + '). Not approved. Open the records in the month list; if it is the same work, reject the extra one.';
}

const SESSION_OVERTIME_SHEET_FIELDS = Object.freeze(['overtimeDate', 'hours', 'workDescription']);

const SessionOvertimeSheet = (function(){
  let state = { open: false, month: null, rows: {}, invalid: {} };
  let epoch = 0;          // F-01: changes whenever the worksheet is replaced (cleared or another month)
  function paint(){ if(typeof render === 'function') render(); }
  return Object.freeze({
    snapshot(){ return Object.freeze({ open: state.open, month: state.month, rows: state.rows, invalid: state.invalid, epoch: epoch }); },
    clear(){ epoch++; state = { open: false, month: null, rows: {}, invalid: {} }; },
    open(month){
      if(SessionBatch.blocking()) return;
      if(state.month !== month){ epoch++; state = { open: true, month: month, rows: {}, invalid: {} }; }
      state.open = true;
      paint();
    },
    close(){ if(!SessionBatch.active()){ state.open = false; paint(); } },
    // Typing keeps the value without a repaint (focus and caret stay where they are).
    set(employeeId, field, value){
      if(SESSION_OVERTIME_SHEET_FIELDS.indexOf(field) === -1 || typeof value !== 'string') return;
      const row = Object.assign({ overtimeDate: '', hours: '', workDescription: '' }, state.rows[employeeId]);
      row[field] = value;
      state.rows[employeeId] = row;
      if(state.invalid[employeeId]) delete state.invalid[employeeId];
    },
    // The filled rows, each checked by the request builder itself: { valid: [...], invalid: n }.
    check(people){
      const valid = [];
      const invalid = {};
      (people || []).forEach(function(e){
        const r = state.rows[e.id];
        if(!r || String(r.hours).trim() === '') return;
        const fields = { monthKey: state.month, hours: String(r.hours).trim() };
        if(String(r.overtimeDate).trim() !== '') fields.overtimeDate = String(r.overtimeDate).trim();
        if(String(r.workDescription).trim() !== '') fields.workDescription = String(r.workDescription).trim();
        const prepared = OvertimeRequests.create(e.id, fields);
        if(!prepared.ok){ invalid[e.id] = prepared.fields.slice(); return; }
        valid.push({ id: 'new:' + e.id, employeeId: e.id, label: e.fullName + ' (' + e.employeeCode + ')', body: prepared.body, fields: fields });
      });
      state.invalid = invalid;
      return { valid: valid, invalid: Object.keys(invalid).length };
    },
    // A saved row is emptied, so it can never be saved twice from here.
    forget(employeeId){ delete state.rows[employeeId]; delete state.invalid[employeeId]; }
  });
})();

const SessionOvertimeBatch = (function(){
  function store(){ return SessionOvertimeStore.snapshot(); }
  function people(){ const s = store(); return s.labelsStatus === SESSION_OVERTIME_STATUS.READY && Array.isArray(s.people) ? s.people : []; }
  function nameOf(id){
    const hits = people().filter(function(e){ return e.id === id; });
    return hits.length === 1 ? hits[0].fullName + ' (' + hits[0].employeeCode + ')' : 'Unknown employee';
  }
  function after(){ if(typeof SessionOvertime === 'object' && typeof SessionOvertime.reloadMonth === 'function') return SessionOvertime.reloadMonth(); }
  function same(r, body){
    return r.employeeId === body.employeeId && r.monthKey === body.monthKey && r.hours === body.hours
      && (r.overtimeDate || null) === (body.overtimeDate || null) && (r.workDescription || null) === (body.workDescription || null)
      && (r.notes || null) === (body.notes || null);
  }

  // Create, reconciled without a key. `ctx` holds the ids read before the batch and those claimed.
  async function create(it, ctx){
    const out = await OvertimeApi.create(it.employeeId, it.fields);
    const c = sessionBatchClassify(out);
    if(c === 'ok'){ ctx.claimed.push(out.data.id); SessionOvertimeSheet.forget(it.employeeId); return { record: out.data }; }
    if(c === 'session') return { result: { status: 'session', out: out } };
    if(c === 'ambiguous') return { result: await findCreated(it, ctx) };
    return { result: sessionBatchWriteResult(out) };
  }
  async function findCreated(it, ctx){
    const back = await OvertimeApi.month(it.body.monthKey);
    const c = sessionBatchClassify(back);
    if(c === 'session') return { status: 'session', out: back };
    const manual = 'TAM OS cannot tell whether this entry was saved. Check the month list for it before entering it again; it is never re-sent automatically.';
    if(c !== 'ok') return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, manual);
    const hits = back.data.filter(function(r){ return ctx.before.indexOf(r.id) === -1 && ctx.claimed.indexOf(r.id) === -1 && r.status === 'Draft' && same(r, it.body); });
    if(hits.length === 1){
      ctx.claimed.push(hits[0].id);
      SessionOvertimeSheet.forget(it.employeeId);
      return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Saved as Draft (confirmed by reading the month back).', { result: { id: hits[0].id } });
    }
    return sessionBatchResult(SESSION_BATCH_STATES.UNKNOWN, manual);
  }

  // Draft / Submitted → Reviewed, each step version-guarded, then the server's valuation preview.
  async function toReviewed(rec){
    let r = rec;
    while(r.status === 'Draft' || r.status === 'Submitted'){
      const call = r.status === 'Draft' ? OvertimeApi.submit : OvertimeApi.review;
      const next = r.status === 'Draft' ? 'Submitted' : 'Reviewed';
      const before = r;
      const out = await call(before.id, before.version);
      const c = sessionBatchClassify(out);
      if(c === 'session') return { result: { status: 'session', out: out } };
      if(c === 'ambiguous'){
        const settled = await sessionBatchSettleTransition(function(){ return OvertimeApi.get(before.id); },
          function(d){ return d.status === next && d.version === before.version + 1; },
          function(d){ return d.status === before.status && d.version === before.version; });
        if(settled.status !== SESSION_BATCH_STATES.DONE) return { result: settled };
        const again = await sessionBatchFresh(function(){ return OvertimeApi.get(before.id); }, 'the record');
        if(again.result) return again;
        r = again.data;
        continue;
      }
      if(c !== 'ok') return { result: sessionBatchWriteResult(out) };
      r = out.data;
    }
    if(r.status !== 'Reviewed') return { result: sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Now ' + r.status + ': it cannot be approved.') };
    const v = await sessionBatchFresh(function(){ return OvertimeApi.valuation(r); }, 'its valuation');
    if(v.result) return v;
    if(v.data.kind !== 'preview' || v.data.hours !== r.hours) return { result: sessionBatchResult(SESSION_BATCH_STATES.FAILED, 'Its valuation could not be confirmed. Open the record.') };
    return { record: r, amount: v.data.amount };
  }

  function ready(r, amount){
    return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Reviewed; ready to approve at ' + rupiahDisplay(amount) + '.',
      { result: Object.freeze({ id: r.id, version: r.version, hours: r.hours, amount: amount }) });
  }

  // The prepare batch: worksheet rows (create first) or existing records (id).
  function prepareDef(ctx, approveAfter){
    return Object.freeze({
      async step(it){
        let rec;
        if(it.body){
          const made = await create(it, ctx);
          // Not created, unknown, or created but proven only by a read-back: stop here unless approving.
          if(made.result && (made.result.status !== SESSION_BATCH_STATES.DONE || !approveAfter)) return made.result;
          if(!approveAfter) return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Saved as Draft.', { result: { id: made.record.id } });
          if(made.result){
            const f = await sessionBatchFresh(function(){ return OvertimeApi.get(made.result.result.id); }, 'the new record');
            if(f.result) return f.result;
            rec = f.data;
          } else rec = made.record;
        } else {
          const f = await sessionBatchFresh(function(){ return OvertimeApi.get(it.recordId); }, 'the record');
          if(f.result) return f.result;
          rec = f.data;
          if(rec.version !== it.version || rec.status !== it.recordStatus) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'It changed since the list was shown (now ' + rec.status + '). Check it and select it again.');
        }
        const r = await toReviewed(rec);
        if(r.result) return r.result;
        return ready(r.record, r.amount);
      },
      reconcile(it){ return it.body ? findCreated(it, ctx) : sessionBatchSettleTransition(function(){ return OvertimeApi.get(it.recordId); }, function(d){ return d.status === 'Reviewed'; }, function(){ return false; }); },
      async after(run){
        await after();
        if(!approveAfter || SessionBatch.hasUnknown()) return;
        const done = run.items.filter(function(i){ return i.status === SESSION_BATCH_STATES.DONE && i.result && i.result.amount; });
        const excluded = run.items.filter(function(i){ return i.status !== SESSION_BATCH_STATES.DONE; }).map(function(i){ return { label: i.label, reason: SESSION_BATCH_STATE_TEXT[i.status] + ': ' + i.reason }; });
        if(!done.length && !excluded.length) return;
        // F-04: the month is read again so that a record saved meanwhile in another session is seen.
        await SessionBatch.propose('Reading the amounts…', async function(){
          const month = await OvertimeApi.month(ctx.month);
          const c = sessionBatchClassify(month);
          if(c === 'session') return { session: true, out: month };
          if(c !== 'ok') return { error: 'TAM OS could not read the month again to check for possible duplicates. Nothing was approved; try again.' };
          return proposal(done, excluded, month.data);
        });
      }
    });
  }

  function proposal(prepared, excluded, month){
    const done = [];
    prepared.forEach(function(i){
      const rec = month.filter(function(r){ return r.id === i.result.id; })[0];
      const twins = sessionOvertimeEquivalents(month, rec);
      if(!rec) excluded.push({ label: i.label, reason: 'Not found when the month was read again. Nothing was sent.' });
      else if(twins.length) excluded.push({ label: i.label, reason: sessionOvertimeDuplicateReason(twins) });
      else done.push(i);
    });
    const eligible = done.map(function(i){ return { id: i.result.id, label: i.label, amount: i.result.amount, version: i.result.version, hours: i.result.hours }; });
    return { op: 'otApprove', title: 'Approve ' + eligible.length + (eligible.length === 1 ? ' overtime record' : ' overtime records'),
      consequence: 'Approval freezes each valuation shown. An approved record is final: it cannot be edited, rejected or valued again, and it is paid through payroll for its month.',
      action: 'Approve overtime', eligible: eligible, excluded: excluded, total: sessionBatchSum(eligible.map(function(e){ return e.amount; })), def: approveDef };
  }

  const approveDef = Object.freeze({
    async step(it){
      const f = await sessionBatchFresh(function(){ return OvertimeApi.get(it.id); }, 'the record');
      if(f.result) return f.result;
      const r = f.data;
      if(r.status === 'Approved') return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Already approved.');
      if(r.status !== 'Reviewed' || r.version !== it.version || r.hours !== it.hours) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'It changed after you confirmed. Nothing was sent; confirm it again.');
      const v = await sessionBatchFresh(function(){ return OvertimeApi.valuation(r); }, 'its valuation');
      if(v.result) return v.result;
      if(v.data.kind !== 'preview' || v.data.amount !== it.amount) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, 'Its amount is now ' + rupiahDisplay(v.data.amount) + ', not the ' + rupiahDisplay(it.amount) + ' you confirmed. Nothing was sent; confirm it again.');
      // F-04: an equivalent record saved or approved after the confirmation stops this one (the server refuses it too).
      const m = await sessionBatchFresh(function(){ return OvertimeApi.month(r.monthKey); }, 'the month');
      if(m.result) return m.result;
      const twins = sessionOvertimeEquivalents(m.data, r);
      if(twins.length) return sessionBatchResult(SESSION_BATCH_STATES.SKIPPED, sessionOvertimeDuplicateReason(twins) + ' Nothing was sent.');
      const out = await OvertimeApi.approve(r.id, r.version, it.amount);
      const c = sessionBatchClassify(out);
      if(c === 'ok') return sessionBatchResult(SESSION_BATCH_STATES.DONE, 'Approved at ' + rupiahDisplay(it.amount) + '.');
      if(c === 'session') return { status: 'session', out: out };
      if(c === 'ambiguous') return sessionBatchSettleTransition(function(){ return OvertimeApi.get(r.id); },
        function(d){ return d.status === 'Approved' && d.version === r.version + 1; },
        function(d){ return d.status === 'Reviewed' && d.version === r.version; });
      return sessionBatchWriteResult(out);
    },
    reconcile(it){ return sessionBatchSettleTransition(function(){ return OvertimeApi.get(it.id); }, function(d){ return d.status === 'Approved'; }, function(d){ return d.status === 'Reviewed' && d.version === it.version; }); },
    after: after
  });

  async function before(month){
    const out = await OvertimeApi.month(month);
    const c = sessionBatchClassify(out);
    if(c === 'session'){ sessionBatchSessionEnd(out); return null; }
    if(c !== 'ok') return null;
    return out.data.map(function(r){ return r.id; });
  }

  return Object.freeze({
    scope(){ return 'overtime:' + store().month; },
    people: people,
    nameOf: nameOf,
    // Worksheet: save the filled rows as Drafts, or save them and prepare their approval.
    // F-01: both buttons share ONE reservation, taken before the first await, so overlapping clicks can
    // never capture and send the same worksheet twice. After the month read the context is checked
    // again (the reservation still held, the same worksheet and month) and the rows are taken as they
    // are now; the reservation is consumed by the start or released on every other exit.
    async save(approveAfter){
      const token = SessionBatch.reserve();
      if(token === null) return { started: false, busy: true };
      try {
        const sheet = SessionOvertimeSheet.snapshot();
        const first = SessionOvertimeSheet.check(sessionOvertimeEligible(people()));
        if(first.invalid || !first.valid.length || first.valid.length > SESSION_BATCH_MAX){ if(typeof render === 'function') render(); return { started: false, invalid: first.invalid, count: first.valid.length }; }
        const ids = await before(sheet.month);
        const now = SessionOvertimeSheet.snapshot();
        if(!SessionBatch.holds(token) || now.epoch !== sheet.epoch || now.month !== sheet.month || !now.open) return { started: false, stale: true };
        if(ids === null) return { started: false, readFailed: true };
        const rows = SessionOvertimeSheet.check(sessionOvertimeEligible(people()));
        if(rows.invalid || !rows.valid.length || rows.valid.length > SESSION_BATCH_MAX){ if(typeof render === 'function') render(); return { started: false, invalid: rows.invalid, count: rows.valid.length }; }
        const ctx = { before: ids, claimed: [], month: sheet.month };
        const title = (approveAfter ? 'Save and prepare ' : 'Save ') + rows.valid.length + (rows.valid.length === 1 ? ' overtime entry' : ' overtime entries');
        const started = await SessionBatch.start(approveAfter ? 'otPrepare' : 'otSave', title, rows.valid, prepareDef(ctx, approveAfter), token);
        return { started: started === true };
      } finally { SessionBatch.release(token); }
    },
    // Needs decision: approve the selected Submitted / Reviewed records (prepare, then propose).
    // F-03: the record's lifecycle status travels as `recordStatus` — an item's `status` belongs to
    // SessionBatch (Waiting, Done, …) and is overwritten by start().
    async approveSelected(){
      const token = SessionBatch.reserve();
      if(token === null) return false;
      try {
        const s = store();
        const ids = SessionBatch.selected(this.scope());
        const items = (s.listMonth === s.month && Array.isArray(s.list) ? s.list : []).filter(function(r){
          return ids.indexOf(r.id) !== -1 && (r.status === 'Submitted' || r.status === 'Reviewed');
        }).map(function(r){ return { id: r.id, recordId: r.id, version: r.version, recordStatus: r.status, label: nameOf(r.employeeId) + ' — ' + r.hours + ' h' + (r.overtimeDate ? ' on ' + r.overtimeDate : '') }; });
        if(!items.length) return false;
        return await SessionBatch.start('otPrepare', 'Prepare ' + items.length + (items.length === 1 ? ' overtime record' : ' overtime records') + ' for approval', items, prepareDef({ before: [], claimed: [], month: s.month }, true), token);
      } finally { SessionBatch.release(token); }
    }
  });
})();
