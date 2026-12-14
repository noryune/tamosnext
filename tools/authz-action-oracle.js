'use strict';
/* ============================================================
   AUTHZ ACTION ORACLE (test-only) — tools/authz-action-oracle.js
   ------------------------------------------------------------
   The exact client authorization vocabulary (js/core/authz.js ACTIONS), written out here
   from the accepted decisions — not read from the production code — so a harness can
   require the registry to equal it value for value and in order. Equality is stronger than
   the count checks it replaced: a renamed, swapped, reordered, added or removed action fails.

     C1 (13) -> C2B (16) -> C2C-2 (17) -> C2C-3 (20) -> BF-4a2 account.manage (21)
     -> AWP-01 / ADR-016 §3 (24): the three Employee own-Draft reimbursement actions, on the
        existing selfDraftOnly predicate (no role or rule added; the server Policy decides).

   Forge final usability review (Owner GO 2026-12-01, item 6): the three harnesses that still
   expected 21 (verify-authz-c2c3, verify-authz-c2c4, verify-ux006d2-presentation) predate
   AWP-01 and failed on accepted main too. Used only by tools/verify-*-runtime.js.
   ============================================================ */
const ACTION_VALUES = Object.freeze([
  'employee.create', 'employee.update', 'employee.delete',
  'contract.create', 'contract.update', 'contract.delete',
  'payroll.manage',
  'overtime.submitSelf', 'overtime.createSelfDraft', 'overtime.updateSelfDraft', 'overtime.deleteSelfDraft', 'overtime.manage',
  'finance.execute', 'finance.manage',
  'import.commit', 'supplemental.manage', 'settings.manage',
  'import.undo', 'data.restore', 'data.reset',
  'account.manage',
  'reimbursement.createSelfDraft', 'reimbursement.updateSelfDraft', 'reimbursement.submitSelf'
]);
// AWP-01 (ADR-016 §3): Employee self-service on an OWN Draft reimbursement only.
const AWP01_ACTIONS = Object.freeze(['reimbursement.createSelfDraft', 'reimbursement.updateSelfDraft', 'reimbursement.submitSelf']);

// True when the registry equals the oracle exactly (values, order, no duplicates).
function registryMatches(actionSet){
  return Array.isArray(actionSet) || (actionSet && typeof actionSet.length === 'number')
    ? JSON.stringify(Array.from(actionSet)) === JSON.stringify(ACTION_VALUES) && new Set(Array.from(actionSet)).size === ACTION_VALUES.length
    : false;
}

module.exports = { ACTION_VALUES, AWP01_ACTIONS, registryMatches };
