# TAM OS NEXT — Current status

DOC-01-R2 proposed status record, 2026-11-09 (Asia/Jakarta), incorporating Owner decision D-2.
Baseline refreshed 2026-11-19 after Finance Phase 2 and UX-1 merged (PRs #94–#96); the D-2 decisions are unchanged.
Source baseline snapshot: main at f206f6b5328dab2963b3bcc05510d1ac28025433, observed read-only on 2026-11-19
(previous snapshot: ec3cf40e53a3203a59babf3e6e8c83e252a933ae, 2026-11-14).
Documentation refresh 2026-12-15 (Asia/Jakarta): repository baseline `noryune/tamosnext` main
`ea9610566006d29b3f4ac4d6a5419b498e982594`; application baseline `8671925` (the clean-slate root commit, whose
runtime files are identical to `ea96105`). Browser QA on that baseline passed 13 of 13 checks
([run 49262848103](https://github.com/noryune/tamosnext/actions/runs/49262848103)).
This is a dated snapshot, not a permanently current commit; later commits to main do not update it.
This file centralizes current status; it does not supersede accepted technical/security decisions
or authorize work. Detailed historical wording stays in its original records.

## Status contract

Stable keys below are checked by tools/verify-doc-status.js through tools/verify-build.js.
Values describe this reviewed baseline, not automatically discovered production state.

| Key | Value |
|---|---|
| repository | noryune/tamosnext |
| source-version | 3.0.0 |
| source-auth-mode | SESSION |
| published-version | 2.11.0 |
| published-state | PUBLISHED-LATEST |
| candidate-state | PUBLISHED-PRERELEASE |
| session-readiness | NOT-PRODUCTION-READY |
| operational-state | OWNER-REPORTED-PRODUCTION |
| ENG-C1 | BLOCKED |
| release-v3.0.0 | HOLD |
| Gate-D | HOLD |
| Gate-R | HOLD |
| Hostinger | NO-GO |

The source version/mode are compared with [constants.js](../js/core/constants.js).
Published state comes from the preserved [release records](../RELEASE_NOTES.md), not a live release
publication check in DOC-01. The ENG-C1, release-v3.0.0, Gate-D, Gate-R and Hostinger values record Owner
decision D-2 below. Gate D and Gate R HOLD also match earlier AI_CONTEXT records; ENG-C1, release-v3.0.0
and Hostinger have no earlier repository record and are first recorded here.
Changing a value requires evidence, review and any applicable separate authorization; green CI does
not clear a gate. The verifier is not a production monitor.
`operational-state` OWNER-REPORTED-PRODUCTION records the Owner-reported v3.0.0 production deployment of
2026-12-15 (see *Operational status* below). It is an Owner report, not independently verified evidence, and it changes
no gate value: session-readiness and every gate key keep their recorded values.
`candidate-state` PUBLISHED-PRERELEASE records the v3.0.0 software pre-release of 3 December 2026 (see below).
`published-version` 2.11.0 / PUBLISHED-LATEST still names the Latest stable release. A published pre-release
clears no gate: release-v3.0.0 stays HOLD as the production release gate (promotion to Latest, installation and
operational acceptance, deployment), and session-readiness stays NOT-PRODUCTION-READY.

### Owner decision D-2 (2026-11-09)

On 9 November 2026 the Owner confirmed these restrictive statuses as current decisions: ENG-C1 BLOCKED;
release v3.0.0 HOLD; Gate D HOLD; Gate R HOLD; Hostinger / production NO-GO. D-2 authorizes documenting
these restrictions only. It does not authorize a release, tag, deployment, host access or production change,
and it accepts no residual risk. D-2 is a new Owner confirmation, distinct from the historical Gate D/R
records, and adds no technical evidence.

## Operational status (Owner-reported, 2026-12-15)

The Owner reports that v3.0.0 has been deployed to production, that the CEO signed in there, and that the
initial operational checks succeeded, including a backup and a restore. These are **Owner-reported results**. The repository holds no independent
evidence of them: no deployed-build digest, host header probe, production smoke-test record or backup and restore
evidence is recorded here, and none is published here (private infrastructure details and evidence stay in the
private company layer, [DEPLOYMENT section 1](DEPLOYMENT.md)).

Formal reconciliation of operational evidence is a separate workstream. The report does not change the Status contract. Its gate values are the last documented Owner decisions (D-2) and
stay as recorded until the Owner rules on them with evidence; a deployment is not a gate closure, a security
clearance or a stable release. GitHub publication is separate from deployment: v2.11.0 remains the Latest stable
release and v3.0.0 remains a pre-release, both in `noryune/TAMOS`, which is now private and archived (its Releases
are retained but not publicly accessible; checked 2026-12-15). `noryune/tamosnext` has no tags or Releases. The
deployed application version is v3.0.0; v2.11.0 and v3.0.0 are historical GitHub release records.

| Item | State | Basis |
|---|---|---|
| v3.0.0 production deployment | Reported complete | Owner report, 2026-12-15 |
| CEO sign-in in production | Reported successful | Owner report, 2026-12-15 |
| Initial operational checks, including backup and restore | Reported successful | Owner report, 2026-12-15 |
| Deployed build equals the accepted installation package | Not recorded in this repository | — |
| Formal operational acceptance | Not recorded | — |
| Formal backup and restore evidence (E7) | Not reconciled; separate workstream | [DEPLOYMENT section 8](DEPLOYMENT.md) |
| E12 external security review | OPEN | Last recorded state |
| GitHub publication | v2.11.0 Latest; v3.0.0 pre-release | `noryune/TAMOS` Releases (private, archived) |

The current period is **operational stabilization**: application development and repository maintenance are frozen
(Owner, 2026-12-14). Only separately authorized work proceeds; this documentation refresh is one such workstream.

## Repository identity (2026-12-04)

On 4 December 2026 the Owner renamed the repository from `fanoryu/TAM-OS-Next` to `fanoryu/TAMOS` and made it
private. `main`, tags, Releases and PR history carried over unchanged; records before that date use the former
name. On the current GitHub plan the private repository enforces no branch or tag ruleset and runs no code
scanning or secret scanning; see [SECURITY.md](../SECURITY.md). The rename changed no gate, release or package.

On 14 December 2026 `fanoryu/TAMOS` became `noryune/TAMOS`, and development moved to the public repository
`noryune/tamosnext`, a clean-slate snapshot of `noryune/TAMOS` main `05dbf1a` without the earlier Git history.
`noryune/TAMOS` keeps that history, the tags and the Releases (v2.11.0 Latest, v3.0.0 pre-release) unchanged. It is
now private and archived, so they are not publicly accessible; the v2.11.0 artifact is retained in this repository as
[dist/tam-os-v2.11.0.html](../dist/tam-os-v2.11.0.html).
The snapshot changed no gate, release, package or runtime behaviour.

The 2026-12-04 statement above about the private repository's missing rulesets and scanning describes
`fanoryu/TAMOS` at that date. `noryune/tamosnext` is public and enforces a `main` ruleset (pull request, merge
commit, six required checks) and a release-tag ruleset; it runs CodeQL, GitHub secret scanning with push protection
and Dependabot alerts and updates, and allows only GitHub-owned, SHA-pinned actions. The repository controls are
listed in [SECURITY.md](../SECURITY.md) and [tools/security](../tools/security/README.md).

## v3.0.0 software pre-release (Owner GO, 2026-12-03)

On 3 December 2026 the Owner authorized merging PR #114 (true merge commit
`93487f438090390a91b65dea98e273cb8ad6fa16`), the annotated tag `v3.0.0` on that commit, and a GitHub
pre-release (in `noryune/TAMOS`, now private and archived) with no release assets (the repository is
public; the installation archive is held privately). The pre-release is not marked Latest; v2.11.0 remains the
Latest stable release. The `Release` workflow stays disabled and did not run. This GO authorized the software
pre-release only. It did not lift D-2: release-v3.0.0 (as the production release gate), Gate D and Gate R stay
HOLD and Hostinger stays NO-GO.

| v3.0.0 item | State |
|---|---|
| Software pre-release | PUBLISHED (pre-release, not Latest) |
| Installation package | VERIFIED |
| Target-server readiness | Not independently verified |
| Owner installation | Reported complete by the Owner (2026-12-15) |
| Operational acceptance | Initial checks reported successful; formal acceptance not recorded |
| E12 external security review | OPEN |
| Phase E (production cutover) | NO-GO |
| Latest stable release | v2.11.0 |

## Development baseline

Published v2.11.0 — Identity Refresh is the historical LOCAL frontend baseline and the Latest stable release.
Current main contains v3.0.0 Core SESSION Foundation, published as a software pre-release on 3 December 2026. It is
not a stable GitHub release; the Owner reports it deployed to production (see *Operational status* above). The canonical
distribution for current source is the strict-CSP package built by [build-package.js](../tools/build-package.js),
recorded in [package-manifest.json](../dist/package-manifest.json) (49 files). Frozen single-file artifacts stay intact.

## Architecture

LOCAL uses browser-profile business storage and a trust-based context selector. SESSION uses
server-derived identity, authorization and authoritative business records through a same-origin
PHP 8.3 API with MariaDB. Browser UI checks are not security boundaries. SESSION does not migrate
v2.x local records; the package retains LOCAL code even though the SESSION shell does not expose
all LOCAL areas. Fetched/rendered data exists in browser memory. This status record does not assert
that every browser-storage path is empty. See [ARCHITECTURE](../ARCHITECTURE.md),
[ADR-0004](03b-repository-adr/ADR-0004-hostinger-same-origin-backend.md) and [DATA-SAFETY](DATA-SAFETY.md).

## Completed source work

Core SESSION source includes sign-in/session identity, employee/login management, overtime, payroll,
supplemental payroll, payroll-sourced posting/payment, audit, employee self-service and account security.
Finance Phase 1 merged before the 2026-11-13 snapshot (PR #85, merge commit 79c8c497; documentation reconciled by
PR #86): CEO-only general income and expense transactions against four fixed Financial Posts (GA, NP & IP, TJB,
Drone), void-only correction with a mandatory reason, and a SESSION financial report with a cash-basis consolidated
total (migrations 0036–0038, head 0038; 58 routes; ACTIONS stay 21). It is merged source in the v3.0.0 candidate:
not deployed and not released, and a new encrypted backup-and-restore rehearsal must pass before any production deployment (PD-10).
UI-INT-1 merged after the previous snapshot (PR #88, merge commit ec3cf40): the SESSION shell uses the v2.11.0
sidebar labels and chrome over the existing SESSION pages, with unsupported areas hidden (frontend only; no CSS,
backend, route, migration or storage change). It is merged source in the v3.0.0 candidate: not deployed and not released.
Finance Phase 2 merged after the previous snapshot under [ADR-016](03-adr/ADR-016-Finance-Payment-Requests-and-Reimbursements.md) (Accepted 2026-11-17):
CEO-reviewed payment requests and employee reimbursements, each paid in one atomic step that also records
the matching expense transaction. The backend is AWP-01 (PR #94, merge commit f17cc77; migrations 0039–0041, head
0041; 67 routes; ACTIONS 24), the SESSION Finance Requests UI is I4 (PR #95, merge commit 150f81e), and I4-F01
(PR #96, merge commit f206f6b) keeps the request list, detail and history read errors separate. UX-1 merged with
AWP-01 in PR #94: a read-only role Home page in SESSION built from existing reads, and unified money and status
presentation in the SESSION payroll, overtime and ledger views. All of it is merged source in the v3.0.0
candidate: not deployed and not released.
After that snapshot, CR-01, PAY-DRIFT-1, ARCH-OT-1, AWP-05 and the MariaDB 11.8 / session wait-timeout fixes merged
(PRs #100–#112). The v3.0.0 final candidate (3 December 2026; merged by PR #114 as `93487f4` and published as the
v3.0.0 software pre-release) adds the UX-OPS-1 CEO batch operations (Monthly Overtime Worksheet, bulk payroll, Payment Execution Center),
the searchable employee list, compact UI, sidebar icons, motion polish and the corrections F-01, F-03 and F-04; database
schema head 42. Its installation archive `TAM-OS-NEXT-v3.0.0.zip` (SHA-256 `2cff532c…`, candidate digest `f39aaedd…`)
is built and verified, not installed. See [RELEASE_NOTES](../RELEASE_NOTES.md) for the readiness table.
The Distribution-1 package and backend source exist. These are source implementation statements, not
hosting acceptance. Detailed milestone, PR and verification records remain in
[AI_CONTEXT](../AI_CONTEXT.md), [CHANGELOG](../CHANGELOG.md), [Milestones](05-milestones/Milestones.md)
and [RELEASE_NOTES](../RELEASE_NOTES.md).

## Incomplete work and limitations

SESSION is not production-ready. Dashboards, Contracts, the LOCAL Finance Overview and Transactions ledger, Import,
Recurring, Cash Flow, Budget, Execution, Bank Accounts, Projects, Vendors, Calendar, Reports,
Global Search, Settings and Data Portability have not reached full SESSION parity. Neither the payroll
posting/payment actions nor the Phase 1 Financial Post transactions and report mean the LOCAL Finance workspace
has migrated; Phase 1 has no category-level reporting (PD-4). Phase 2 has no receipt attachments (P2-D7), no
Finance/HR roles or maker-checker (the CEO-only control of PD-1 is a deferred production risk) and no
category-level reporting. Refer to
[release scope](../RELEASE_NOTES.md) and the [forward roadmap](01-roadmap/Milestone_Roadmap.md). Full Feature Parity
for these areas and Employee Contract Management in SESSION are future backlog: they are deferred and not authorized.
CR-01 ([ADR-017](03-adr/ADR-017-CEO-Assigned-Financial-Post-for-Reimbursements.md), Accepted 2026-11-20) merged in
PR #100: the CEO assigns a reimbursement's Financial Post at approval; migration 0042 is the schema head. CR-01 is
part of the v3.0.0 software pre-release; it has no deployment authorization, and none of this changes the gate values above.
Overtime duplicates (F-04): the server refuses an approval only on an exact match (same employee, month, day and
hours already Approved). Same-day records with different hours are not detected, and there is no
acknowledge-with-reason path; operational policy is to consolidate same-employee, same-date overtime into one record
before approval (details in [RELEASE_NOTES](../RELEASE_NOTES.md)).

Hosting runtime/header/database/security evidence remains incomplete; repository checks and local
fabricated-data tests cannot establish production readiness. The [backend runbook](BACKEND-DEPLOYMENT-RUNBOOK.md)
and [security register](security/README.md) retain the detailed acceptance requirements.

## Release governance

Offline ENG-C1 alternative-design records are held outside this repository. Their review outcomes are not
recorded or verified here and are not evidence of release readiness. The residual tag race is OPEN / NOT YET
ACCEPTED.

ENG-C1 remains BLOCKED; release-v3.0.0 is HOLD as the production release gate (Owner decision D-2; the separate
software pre-release GO of 2026-12-03 is recorded above). These offline designs authorize no release
and provide no independent human approval. They are not implemented or committed to this baseline and have no
repository evidence links here. Do not imply they are deployed.

[.github/workflows/release.yml](../.github/workflows/release.yml) still publishes on v* tag pushes, and
GitHub runs the `release.yml` of the tagged commit. The reviewed revision (PR #92) publishes draft-first
through `tools/release-publish.js` and refuses, without changing anything, when a release or draft already
exists for the tag; it does not replace assets. That applies only to a tag on a commit that contains this
revision. Older commits, including most of `main`'s history, carry the previous workflow, which publishes
directly and can replace assets; being in the history of `main` does not mean a commit has the reviewed
workflow. That previous workflow is not technically disabled, and the tag ruleset does not restrict creating
a new v* tag. The reviewed behavior is proven only offline (mocked selftest); no release workflow has run
with it. Its eligibility checks are not release authorization. Status update (2026-12-03): the `Release` workflow
is disabled (`disabled_manually`), and the `v3.0.0` tag pushed under the Owner pre-release GO started no workflow
run; the pre-release was created by hand, draft first, with no assets. Any further tag, any re-enabling of the
workflow, or promotion of v3.0.0 to Latest needs a separate Owner GO; do not create a tag or run a release
workflow under DOC-01. Rulesets, the
Immutable Releases setting (off), app permission changes and release controls need separate authorization
and live verification.

## Deployment gates

Gate D and Gate R are HOLD; Hostinger is NO-GO (Owner decision D-2, 2026-11-09; see Status contract).
No host access, staging deployment, production cutover or release is authorized.
For v3.0.0 (software pre-release published 3 December 2026): installation package VERIFIED; target-server
readiness UNVERIFIED; Owner-led installation PENDING; operational acceptance PENDING; E12 external security review
OPEN; Phase E (production cutover) NO-GO. Publishing the pre-release passed no deployment gate. Status update
(2026-12-15): the Owner reports the production installation and initial checks complete (see *Operational status*);
the gate values above are unchanged and no formal operational acceptance is recorded. See
[DEPLOYMENT section 8](DEPLOYMENT.md) and the [backend runbook](BACKEND-DEPLOYMENT-RUNBOOK.md).

Prior 2026-11-07 roadmap proposal reported D4 Windows OPEN, D5 B1 LIMITED PASS, SC4 OPEN and backend
validation PENDING; bounded N1 was Owner-only and not executed at that report. Exact durable approval
and D2/D3 evidence links were unavailable in that proposal. These are dated reports, not newly
verified current outcomes or permission for DOC-01 to execute N1. R-5 and other gate details must be
read from their governing records; no missing evidence is promoted to PASS.

## Navigation and history

Use [docs index](README.md) for technical/security/governance homes, [roadmap index](01-roadmap/README.md)
for future sequencing and [archive](99-archive/README.md) for dated evidence. Accepted ADRs/SDRs,
release artifacts, milestones and historical audit records are preserved unchanged. README is the
entry point; this file is the current-status record; AI_CONTEXT retains detailed engineering history.
