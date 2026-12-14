/* ============================================================
   ACTIVITY LOG + AUDIT TRAIL (v2.6.4)
   A read-only, cross-module view over the existing append-only
   audit store (tam_audit_log_v1 — the SAME key the Start-Fresh
   reset record already uses; no new storage key, no SCHEMA_VERSION
   change). logActivity() is called at the mutation chokepoints
   (payroll, overtime, finance execution, imports, deletes); this
   page reads, filters (search / module / type / period), renders
   incrementally so search focus is preserved, and exports to CSV.

   The audit store deliberately lives in localStorage (like the
   pre-existing reset record) so it survives a data reset. Entries
   are normalized to a single shape at read time so both the legacy
   reset record ({event,ts,note}) and the richer v2.6.4 records
   ({ts,type,module,entity,entityId,desc,refs}) display cleanly.
   ============================================================ */
const AUDIT_LOG_KEY = 'tam_audit_log_v1';
const AUDIT_LOG_CAP = 500; // keep the newest N records; audit is diagnostic, not unbounded

/* ---------- G-M2B persistence boundary (CodeQL #1, Owner GO 2026-12-13, Option B) ----------
   The audit store keeps EVENT FACTS ONLY: timestamp, event type, module, entity id and an
   allowlist of id / period references, each value validated by shape. Names, free-text
   descriptions, amounts, reasons and any other field or nested object are never persisted.
   Every write re-sanitizes the whole stored list, so a record with legacy text cannot be
   reintroduced by any writer; migrateAuditLog() redacts what an older build stored. Labels
   shown on screen and in CSV are resolved from current data at read time and never stored. */
const AUDIT_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const AUDIT_TYPE_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const AUDIT_MODULES = Object.freeze(['System','Payroll','Overtime','Finance','Import','Employees','Contracts','Bank Accounts','Supplemental Payroll']);
// A record id: one token, no spaces, with a digit, '_' or '-' (uid() ids, period keys) — a bare word such as a name never passes.
const AUDIT_ID_RE = /^(?=[^\s]*[0-9_-])[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const AUDIT_MONTH_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const AUDIT_REF_RULES = Object.freeze({ monthKey:AUDIT_MONTH_RE, employeeId:AUDIT_ID_RE, payrollPlanId:AUDIT_ID_RE, contractId:AUDIT_ID_RE,
  transactionId:AUDIT_ID_RE, importBatchId:AUDIT_ID_RE, supplementalId:AUDIT_ID_RE, executionId:AUDIT_ID_RE, companyAccountId:AUDIT_ID_RE });

// One record -> its persistable facts, or null when it is not a recognisable event. Legacy reset
// records ({event:'reset', ts, note}) become {ts, type:'reset', module:'System'}.
function sanitizeAuditRecord(e){
  if(!e || typeof e!=='object' || Array.isArray(e)) return null;
  const type = typeof e.type==='string' ? e.type : (typeof e.event==='string' ? e.event : '');
  if(!AUDIT_TYPE_RE.test(type)) return null;
  const rec = { ts: (typeof e.ts==='string' && AUDIT_TS_RE.test(e.ts)) ? e.ts : null, type, module: AUDIT_MODULES.includes(e.module) ? e.module : 'System' };
  // A deleted employee is never identifiable in the log: an employee.delete event keeps no ids.
  if(type==='employee.delete') return rec;
  if(typeof e.entityId==='string' && AUDIT_ID_RE.test(e.entityId)) rec.entityId = e.entityId;
  if(e.refs && typeof e.refs==='object' && !Array.isArray(e.refs)){
    const refs = {};
    for(const k of Object.keys(AUDIT_REF_RULES)){ const v = e.refs[k]; if(typeof v==='string' && AUDIT_REF_RULES[k].test(v)) refs[k] = v; }
    if(Object.keys(refs).length) rec.refs = refs;
  }
  return rec;
}
// The persistable form of a whole stored list: order kept, unrecognisable entries dropped, capped.
function sanitizeAuditList(list){
  const out = [];
  for(const e of (Array.isArray(list) ? list : [])){ const r = sanitizeAuditRecord(e); if(r) out.push(r); if(out.length >= AUDIT_LOG_CAP) break; }
  return out;
}
// The only writer of AUDIT_LOG_KEY. True only when the sanitized list is read back exactly.
function writeAuditLog(list){
  try{
    const json = JSON.stringify(sanitizeAuditList(list));
    window.localStorage.setItem(AUDIT_LOG_KEY, json);
    return window.localStorage.getItem(AUDIT_LOG_KEY) === json;
  }catch(e){ return false; }
}
// Read the stored history for a WRITER (G-M2BR). Only an absent key is a new, empty history; a
// storage access failure, a JSON parse failure or a non-array root is { ok:false } and must never
// be overwritten — the caller leaves the stored bytes untouched and makes no write.
function readAuditStore(){
  let raw;
  try{ raw = window.localStorage.getItem(AUDIT_LOG_KEY); }catch(e){ return { ok:false, reason:'access' }; }
  if(raw === null) return { ok:true, absent:true, raw:null, list:[] };
  let v;
  try{ v = JSON.parse(raw); }catch(e){ return { ok:false, reason:'parse' }; }
  if(!Array.isArray(v)) return { ok:false, reason:'root' };
  return { ok:true, absent:false, raw, list:v };
}
// Read for PRESENTATION only: an unreadable store shows as empty and is never written.
function readAuditRaw(){
  const r = readAuditStore();
  return r.ok ? r.list : [];
}
// Prepend one event to a readable history. False (and no write) when the history cannot be read.
function appendAuditRecord(rec, keep){
  const r = readAuditStore();
  if(!r.ok) return false;
  const list = [rec].concat(r.list);
  return writeAuditLog(keep ? list.slice(0, keep) : list);
}
// Append one activity record. MUST never throw — auditing can never break a user action. Only the
// allowlisted facts of the entry are read; the rest (entity, desc, …) never reaches storage.
function logActivity(entry){
  try{
    if(!entry || typeof entry!=='object') return;
    const rec = sanitizeAuditRecord({ ts: new Date().toISOString(), type: entry.type, module: entry.module, entityId: entry.entityId, refs: entry.refs });
    if(!rec) return;
    appendAuditRecord(rec);
  }catch(e){ /* audit logging is best-effort only */ }
}
// Historical redaction (G-M2B, Option B): rewrite a store written by an older build to its
// sanitized form. Idempotent — an already-clean store is left untouched. It has no completion
// flag: it compares on every LOCAL boot, and only a verified write reports 'redacted'.
function migrateAuditLog(){
  try{
    const r = readAuditStore();
    if(!r.ok){
      console.error('Activity log could not be read; it was left unchanged and redaction will be retried on the next start.');
      return { ok:false, status:'failed', reason:r.reason, kept:0 };
    }
    if(r.absent) return { ok:true, status:'empty', kept:0 };
    const clean = sanitizeAuditList(r.list);
    if(JSON.stringify(clean) === r.raw) return { ok:true, status:'clean', kept:clean.length };
    const ok = writeAuditLog(clean);
    if(!ok) console.error('Activity log redaction could not be saved; it will be retried on the next start.');
    return { ok, status: ok ? 'redacted' : 'failed', kept: ok ? clean.length : 0 };
  }catch(e){ return { ok:false, status:'failed', kept:0 }; }
}

/* ---------- presentation (resolved at read time; never written back) ---------- */
function auditLookups(){
  const S = (typeof State!=='undefined' && State) ? State : {};
  const by = (arr, k)=>{ k = k || 'id'; const m = new Map(); (Array.isArray(arr)?arr:[]).forEach(x=>{ if(x && x[k]!=null) m.set(String(x[k]), x); }); return m; };
  // Smart Import batch records are identified by batchId (they carry no id).
  return { emp:by(S.employees), ct:by(S.contracts), txn:by(S.txns), acct:by(S.companyAccounts), batch:by(S.importBatches, 'batchId') };
}
function auditShortId(v){ v = String(v||''); return v.length>10 ? '…'+v.slice(-6) : v; }
// The entity label for display/CSV. A label taken from current data is marked "(current)"; a missing
// record shows a neutral fallback with its id. Nothing historical is reconstructed.
function auditEntityLabel(e, L){
  const r = e.refs || {};
  const cur = (name)=> name ? String(name) + ' (current)' : '';
  if(e.type==='reset') return 'All TAM data';
  if(e.type==='employee.delete') return 'Employee (deleted)';
  if(['payroll.generate','payroll.post','payroll.lock','payroll.unlock'].includes(e.type) && r.monthKey) return 'Payroll period ' + r.monthKey;
  if(e.module==='Bank Accounts'){ const a = L.acct.get(String(r.companyAccountId||e.entityId||'')); return a ? cur(a.label) : 'Company account ' + auditShortId(r.companyAccountId||e.entityId) + ' (unavailable)'; }
  if(e.module==='Import'){ const b = L.batch.get(String(r.importBatchId||e.entityId||'')); return b ? cur(b.fileName||'Smart Import') : 'Import batch ' + auditShortId(r.importBatchId||e.entityId) + ' (unavailable)'; }
  if(e.module==='Contracts'){ const c = L.ct.get(String(r.contractId||e.entityId||'')); if(c) return cur(c.contractNumber||'Contract'); }
  if(r.employeeId){ const p = L.emp.get(String(r.employeeId)); return p ? cur(p.fullName) : 'Employee ' + auditShortId(r.employeeId) + ' (unavailable)'; }
  if(e.module==='Finance' && r.transactionId){ const t = L.txn.get(String(r.transactionId)); return t ? cur(t.uraian||t.category||'Transaction') : 'Transaction ' + auditShortId(r.transactionId) + ' (unavailable)'; }
  return e.entityId ? 'Record ' + auditShortId(e.entityId) + ' (unavailable)' : '';
}
// The event facts that were stored — never a reconstructed description, amount or reason.
function auditFactsText(e){
  const r = e.refs || {};
  return r.monthKey ? 'Period ' + r.monthKey : '';
}
// Normalize any stored record (legacy OR structured) to one display shape. The stored facts are
// sanitized first, so even a not-yet-migrated record never displays its legacy text.
function normalizeAuditEntry(e, L){
  const s = sanitizeAuditRecord(e);
  if(!s) return null;
  const n = { ts:s.ts, type:s.type, module:s.module, entityId:s.entityId||'', refs:s.refs||{} };
  n.entity = auditEntityLabel(n, L || auditLookups());
  n.desc = auditFactsText(n);
  return n;
}
// All events, normalized, newest first.
function getAuditEvents(){
  const L = auditLookups();
  return readAuditRaw().map(e=>normalizeAuditEntry(e, L)).filter(Boolean)
    .sort((a,b)=> new Date(b.ts||0) - new Date(a.ts||0));
}
// Events touching a specific payroll period month key (for the payroll timelines).
function auditEventsForMonth(monthKey){
  return getAuditEvents().filter(e=> e.refs && e.refs.monthKey===monthKey);
}

const AUDIT_TYPE_LABELS = {
  'reset':'Data Reset',
  'payroll.generate':'Payroll Generated', 'payroll.review':'Payroll Reviewed', 'payroll.approve':'Payroll Approved',
  'payroll.return':'Payroll Returned to Draft', 'payroll.cancel':'Payroll Row Cancelled', 'payroll.post':'Payroll Posted to Finance',
  'payroll.lock':'Payroll Period Locked', 'payroll.unlock':'Payroll Period Unlocked', 'payroll.override':'Salary Overridden',
  'overtime.approved':'Overtime Approved', 'overtime.reviewed':'Overtime Reviewed', 'overtime.rejected':'Overtime Rejected',
  'overtime.submitted':'Overtime Submitted', 'overtime.draft':'Overtime Set to Draft', 'overtime.committed-to-payroll':'Overtime Committed to Payroll',
  'finance.execute':'Transaction Executed', 'import.commit':'Smart Import Committed', 'import.undo':'Smart Import Undone',
  'employee.delete':'Employee Deleted', 'contract.delete':'Contract Deleted',
  'bankaccount.create':'Bank Account Created', 'bankaccount.edit':'Bank Account Updated', 'bankaccount.status':'Bank Account Status Changed',
  'supplemental.create':'Supplemental Created', 'supplemental.refresh':'Supplemental Refreshed', 'supplemental.review':'Supplemental Submitted for Review',
  'supplemental.return_draft':'Supplemental Returned to Draft', 'supplemental.approve':'Supplemental Approved', 'supplemental.return_review':'Supplemental Returned to Review',
  'supplemental.post':'Supplemental Posted to Finance', 'supplemental.execute':'Supplemental Executed', 'supplemental.cancel':'Supplemental Cancelled',
};
function auditTypeLabel(t){
  if(AUDIT_TYPE_LABELS[t]) return AUDIT_TYPE_LABELS[t];
  return String(t||'').replace(/[._-]+/g,' ').replace(/\b\w/g, c=>c.toUpperCase());
}
function auditModulePill(m){
  const map={Payroll:'pill-status-scheduled', Overtime:'pill-status-partial', Finance:'pill-status-completed', Import:'pill-status-planned', Employees:'pill-other', Contracts:'pill-other', System:'pill-status-archived'};
  return `<span class="pill ${map[m]||'pill-other'}">${escapeHtml(m||'System')}</span>`;
}
function auditRelatedChips(refs){
  const r = refs||{}; const out=[];
  const shortId = (v)=>{ v=String(v); return v.length>10 ? '…'+v.slice(-6) : v; };
  if(r.monthKey)       out.push(`<span class="pill pill-other" title="Payroll period">${escapeHtml(r.monthKey)}</span>`);
  if(r.employeeId)     out.push(`<span class="pill pill-other" title="Employee ${escapeHtml(String(r.employeeId))}">emp ${escapeHtml(shortId(r.employeeId))}</span>`);
  if(r.payrollPlanId)  out.push(`<span class="pill pill-other" title="Payroll plan ${escapeHtml(String(r.payrollPlanId))}">pay ${escapeHtml(shortId(r.payrollPlanId))}</span>`);
  if(r.contractId)     out.push(`<span class="pill pill-other" title="Contract ${escapeHtml(String(r.contractId))}">ct ${escapeHtml(shortId(r.contractId))}</span>`);
  if(r.transactionId)  out.push(`<span class="pill pill-other" title="Transaction ${escapeHtml(String(r.transactionId))}">txn ${escapeHtml(shortId(r.transactionId))}</span>`);
  if(r.importBatchId)  out.push(`<span class="pill pill-other" title="Import batch ${escapeHtml(String(r.importBatchId))}">imp ${escapeHtml(shortId(r.importBatchId))}</span>`);
  return out.join(' ') || '<span class="faint">—</span>';
}

/* ---------- period filter ---------- */
function activityPeriodCutoff(period){
  const now = Date.now(), DAY = 86400000;
  if(period==='7d')  return now - 7*DAY;
  if(period==='30d') return now - 30*DAY;
  if(period==='90d') return now - 90*DAY;
  if(period==='month'){ const d=new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }
  return 0; // all time
}

/* ---------- incremental render (search focus preserved, mirrors v2.6.1 pattern) ---------- */
let __activityCache = [];
function activityFiltered(){
  const f = State.activityFilter;
  let rows = __activityCache.slice();
  if(f.module!=='all') rows = rows.filter(e=>e.module===f.module);
  if(f.type!=='all')   rows = rows.filter(e=>e.type===f.type);
  const cut = activityPeriodCutoff(f.period);
  if(cut) rows = rows.filter(e=> e.ts && new Date(e.ts).getTime() >= cut);
  if(f.search.trim()){
    const s = normStr(f.search);
    rows = rows.filter(e=> [e.entity, e.desc, auditTypeLabel(e.type), e.module, e.entityId, e.refs?Object.values(e.refs).join(' '):'']
      .some(x=> normStr(String(x||'')).includes(s)));
  }
  rows.sort((a,b)=> new Date(b.ts||0) - new Date(a.ts||0)); // newest first
  return rows;
}
function activityRowHTML(e){
  return `<tr>
    <td class="dim" style="white-space:nowrap;">${e.ts?escapeHtml(new Date(e.ts).toLocaleString('id-ID')):'—'}</td>
    <td>${auditModulePill(e.module)}</td>
    <td><b>${escapeHtml(auditTypeLabel(e.type))}</b></td>
    <td>${e.entity?escapeHtml(e.entity):'<span class="faint">—</span>'}</td>
    <td class="dim">${e.desc?escapeHtml(e.desc):'—'}</td>
    <td style="font-size:10px;">${auditRelatedChips(e.refs)}</td>
  </tr>`;
}
function activityBodyHTML(){
  const rows = activityFiltered();
  if(!rows.length) return '<tr><td colspan="6" class="empty">No activity matches the current filters.</td></tr>';
  return rows.map(activityRowHTML).join('');
}
function applyActivityFilter(main){
  const tb = document.getElementById('actRows'); if(!tb) return;
  tb.innerHTML = activityBodyHTML();
  const cnt = document.getElementById('actCount'); if(cnt) cnt.textContent = String(activityFiltered().length);
}
function renderActivityLog(main){
  if(!State.activityFilter) State.activityFilter = {search:'', module:'all', type:'all', period:'all'};
  __activityCache = getAuditEvents();
  const f = State.activityFilter;

  // Fully empty store (nothing has been recorded yet) — dedicated empty state.
  if(!__activityCache.length){
    main.innerHTML = pageHeader('Activity Log','A read-only audit trail of key actions across TAM OS. Newest first.')
      + `<div class="card"><div class="empty">
        <div class="big">▤</div>
        <div style="color:var(--text);font-weight:600;margin-bottom:6px;">No activity recorded yet</div>
        <div>Actions such as generating, approving, posting or locking payroll, executing transactions, committing a Smart Import, or changing overtime status will appear here as they happen. Nothing on this page is sample data.</div>
      </div></div>`;
    return;
  }

  const modules = [...new Set(__activityCache.map(e=>e.module))].sort();
  const types = [...new Set(__activityCache.map(e=>e.type))].sort((a,b)=>auditTypeLabel(a).localeCompare(auditTypeLabel(b)));

  main.innerHTML = pageHeader('Activity Log', 'A read-only audit trail of key actions across TAM OS. Newest first — search, filter and export.')
    + `<div class="card">
      <div class="form-grid" style="grid-template-columns:1.6fr 1fr 1.2fr 1fr;margin-bottom:12px;">
        <div class="field"><label>Search</label><input class="input" id="actSearch" placeholder="entity, description, id" value="${escapeHtml(f.search)}"></div>
        <div class="field"><label>Module</label><select class="input" id="actModule"><option value="all">All modules</option>${modules.map(m=>`<option value="${escapeHtml(m)}" ${f.module===m?'selected':''}>${escapeHtml(m)}</option>`).join('')}</select></div>
        <div class="field"><label>Event Type</label><select class="input" id="actType"><option value="all">All events</option>${types.map(t=>`<option value="${escapeHtml(t)}" ${f.type===t?'selected':''}>${escapeHtml(auditTypeLabel(t))}</option>`).join('')}</select></div>
        <div class="field"><label>Period</label><select class="input" id="actPeriod">
          <option value="all" ${f.period==='all'?'selected':''}>All time</option>
          <option value="7d" ${f.period==='7d'?'selected':''}>Last 7 days</option>
          <option value="30d" ${f.period==='30d'?'selected':''}>Last 30 days</option>
          <option value="90d" ${f.period==='90d'?'selected':''}>Last 90 days</option>
          <option value="month" ${f.period==='month'?'selected':''}>This month</option>
        </select></div>
      </div>
      <div class="small-btn-row" style="flex-wrap:wrap;gap:8px;margin-bottom:12px;align-items:center;">
        <span class="dim" style="font-size:12px;"><b id="actCount">${activityFiltered().length}</b> event(s) · ${__activityCache.length} total recorded</span>
        <button class="btn btn-sm" id="actReset">Clear Filters</button>
        <button class="btn btn-sm" id="actCsv" style="margin-left:auto;">Export CSV</button>
      </div>
      <div class="table-wrap" style="max-height:640px;overflow:auto;">
        <table>
          <thead><tr><th style="width:150px;">Time</th><th>Module</th><th>Event</th><th>Entity</th><th>Description</th><th>Related</th></tr></thead>
          <tbody id="actRows">${activityBodyHTML()}</tbody>
        </table>
      </div>
      <p class="hint" style="margin-top:10px;">Read-only. Records are stored privately on this device and are kept even after a data reset. The newest ${AUDIT_LOG_CAP} events are retained.</p>
    </div>`;

  document.getElementById('actSearch').addEventListener('input', e=>{ State.activityFilter.search=e.target.value; applyActivityFilter(main); });
  document.getElementById('actModule').addEventListener('change', e=>{ State.activityFilter.module=e.target.value; applyActivityFilter(main); });
  document.getElementById('actType').addEventListener('change', e=>{ State.activityFilter.type=e.target.value; applyActivityFilter(main); });
  document.getElementById('actPeriod').addEventListener('change', e=>{ State.activityFilter.period=e.target.value; applyActivityFilter(main); });
  document.getElementById('actReset').addEventListener('click', ()=>{ State.activityFilter={search:'', module:'all', type:'all', period:'all'}; renderActivityLog(main); });
  document.getElementById('actCsv').addEventListener('click', exportActivityCsv);
}
function exportActivityCsv(){
  const rows = activityFiltered();
  const headers = ['Timestamp','Module','Event Type','Event','Entity','Description','Month','Employee ID','Payroll ID','Contract ID','Transaction ID','Import ID'];
  const lines = [`# ${APP_NAME} v${APP_VERSION} — Activity Log`, headers.join(',')];
  rows.forEach(e=>{ const r=e.refs||{}; lines.push([
    e.ts||'', e.module||'', e.type||'', auditTypeLabel(e.type), e.entity||'', e.desc||'',
    r.monthKey||'', r.employeeId||'', r.payrollPlanId||'', r.contractId||'', r.transactionId||'', r.importBatchId||''
  ].map(csvSafe).join(','));});
  downloadBlob(lines.join('\n'), `${FILE_BASE}-activity-log-${new Date().toISOString().slice(0,10)}.csv`, 'text/csv');
  showSuccess('Activity log exported.');
}
