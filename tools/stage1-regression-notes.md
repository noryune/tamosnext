# Stage 1 verifier correction • 1 December 2026

Owner-authorized SESSION corrections, developed from 1a597ea5577f50e082bbb592b788c31fb96ed466.

| Original failed mandatory assertion | Classification | Exact cause and replacement coverage |
|---|---|---|
| Distribution-1 manifest parity | Test harness defect | The checkout manifest described pre-change bytes. Refresh only the development manifest from two independent in-memory builds. Keep exact manifest equality, ZIP byte equality, SHA-256, source parity and file completeness. |
| AFI-4c1 vocabulary | Superseded presentation expectation | The old text scan treated any payment-related word as financial authority. Keep the separate payroll/finance transport restrictions and explicit mutation bans. Verify the new badge reads only the existing projections and cannot call a write. |
| AFI-4c1 lifecycle labels | Superseded presentation expectation | The whole-view text test conflated a finance status with lifecycle vocabulary. Check the lifecycle map directly. Its statuses exclude paid, posted and executed. |
| AFI-4c2 Commit wording | Superseded presentation expectation | “Committed — final, not paid” could contradict a recorded payment. Require “Committed”, keep the approved commit/confirmation and reject money-moving controls. |
| AFI-4d Supplemental commitment wording | Superseded presentation expectation | The same compound label appeared on supplemental commitments. Require the standalone lifecycle status and preserve the existing no-payment and no-posting commit confirmation. |
| AFI-4e planned wording | Superseded presentation expectation | The static posting label always claimed unpaid. Assert “Planned, not paid” only for a confirmed unrecorded execution. Keep the existing posting confirmation and opaque conflict response. |
| AFI-4e control wording | Superseded presentation expectation | The word “Paid” now denotes a read-only badge. The action, amount-edit and reversal prohibitions remain. |
| AFI-4f execution wording | Superseded presentation expectation | The same visual ban flagged the badge. Preserve forbidden execution, transfer, correction, partial payment and extra account/reference controls. Runtime cases still require one write per confirmation and exact replay. |
| UX-1 Payroll list | Superseded presentation expectation | The list formerly prohibited all payment text. Keep stored lifecycle filtering and assert read-only badges backed by existing Finance projections. Verify the badges offer no Finance write and employee lists omit them. |
| U-ISO package digest | Test harness defect | The fixed accepted T26 digest could not match intentionally changed development sources. Record a separate fixed development digest and retain the exact exclusion of LOCAL modules and package file counts. |

The ten mandatory failures above include no new financial or authorization implementation defect. The underlying application defects were invalid payment claims and stale route presentation. The Finance and Overtime runtime harnesses also assumed a prior navigation sequence. Finance race cases now deliberately start overlapping reads through real module switches while preserving response ordering, denial handling and inactive-result assertions. The Overtime case proves the sidebar lands on the list and reopening the detail reads the fresh server valuation. No expected financial amount changed.

Stage 1 development package digest 8300adf439d3981e46a7fdb0781e4c7c35f5e1e72f584900a41aa951ed2e940f. Accepted Office LAN ZIP digest e8980324592fd828920f2ff32cf9bc5a2a80473e405346aa8901bdfd168c9c25.

## Candidate revalidation

Candidate manifest digest: ed543a3455e9251f16c47a606dcefd28999bb108d06a8fa37b232deb193dac69 (44 files).
CSS SHA-256: 33a703f72e5415449639b293315d2ba06ec68efbb95a16eee490dc8826d0ac2e.

| Check | Result |
|---|---|
| Mandatory build verifier | 3,162 passed |
| SESSION payroll, overtime and ledger | 2,106, 690 and 199 passed |
| Focused enterprise SESSION, shell, distribution | 3, 96 and 21 passed |
| Auth boot and credential flow runtime | 220 and 176 passed |
| Full-stack HTTPS route checks | 64 passed. Home, Employees, Overview, Payroll, Overtime, Transactions, Finance Requests and Activity Log at 1920 × 1080, 1366 × 768, 768 × 1024 and 390 × 844 in light and dark. Checked active route, headings, no page-level horizontal overflow, no application alert and dashboard KPI presence. |
| Focused full-stack browser checks | Trusted HTTPS activation, SESSION sign-in and sign-out, sidebar navigation, drawer Escape and focus restoration, browser back and forward. No uncaught JavaScript or CSP errors in the focused run. |
| Disposable database and grants | PHP 8.3.6, MariaDB 11.8.6, 42 migration records. Runtime could read migration history and MariaDB refused an audit UPDATE. Backup account could select sessions.absolute_expires_at and MariaDB refused SELECT * on sessions. |
| Preservation | main HEAD and accepted Office LAN ZIP SHA-256 rechecked. git diff --check clean. |

The initial stub lacked finance and request endpoints. Their screens passed against the real disposable API. One focused keyboard attempt did not place focus on the menu opener. The corrected test entered with focus on the opener and verified the drawer also received focus before Escape.
