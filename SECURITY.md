# Security Policy

Current development and gate state: [docs/STATUS.md](docs/STATUS.md). Published LOCAL trust-model
descriptions below are not a claim that the current SESSION source lacks a backend. Security
reporting, data-custody rules and accepted SDR decisions remain authoritative.

TAM Intelligence OS is proprietary internal software for **PT Total Asset Manajemen**. It handles
finance, payroll, employee, and contract data: v3.0.0 (SESSION) keeps it in a server database behind a same-origin
API, and the earlier v2.x releases (LOCAL) keep it in the browser. Please treat security issues with care.

This policy covers the canonical repository `noryune/tamosnext` (a clean-slate snapshot, 14 December 2026, of
`noryune/TAMOS` — `fanoryu/TAMOS` until 14 December 2026, renamed from `fanoryu/TAM-OS-Next` on 4 December 2026 —
which keeps the earlier history and Releases and is now private and archived) and the application builds produced from it.

## Reporting a vulnerability (private)

**Do not report a vulnerability through the issue tracker.**

### The current private route

Report suspected security vulnerabilities privately, by email, to the repository owner:

> **<fanoryu@gmail.com>**
>
> Suggested subject line: **`TAM-OS Security Report`**

This is the canonical vulnerability-reporting route for the current state of the repository.

GitHub **Private Vulnerability Reporting** is **not enabled** for this repository (on a public repository it is
an optional repository setting), so the security email above is the only reporting route. Never
report a suspected vulnerability through Issues, pull requests, commits, or discussions.

### Do not use these routes for a vulnerability

- The GitHub issue tracker. This repository is public, so its Issues are visible to **anyone on the
  internet** — never disclose an unfixed
  vulnerability, credentials, infrastructure secrets, confidential data, or other sensitive security
  information there.
- Pull request titles, descriptions, or review comments.
- Commit messages or branch names.
- Any shared chat, group mailbox, or ticketing system not designated by the owner.

### What to include in a report

A useful report describes the problem without exposing real data:

- A clear description of the issue and its security impact.
- Steps to reproduce, using **fabricated placeholder** values only.
- Expected behavior versus actual behavior.
- Affected area/module and the application version (Settings → About) or build filename.
- Browser and operating system.
- A proof-of-concept **only if** it is safe and uses clearly fabricated data.

### Never include sensitive data in a report

When reporting, **redact and exclude** all of the following. Describe the behavior instead of
pasting the data:

- Payroll data (amounts, rates, totals)
- Employee personal data (names, IDs, contact details, bank details)
- Contract documents or contract numbers tied to real people
- Bank account information
- Credentials, passwords, API keys, or tokens (including GitHub tokens)
- Complete Backup JSON exports
- Uploaded evidence, workbooks, or attachments containing real company data

If a proof-of-concept requires data, use clearly fabricated placeholder values.

## What counts as a vulnerability

- Unauthorized disclosure, modification, or loss of stored finance/payroll/employee data
- Bypass of the application's authorization checks or read-scope by a means **other than** the
  published release's documented local principal selector (see *Security model* below)
- Privilege escalation into an action the acting principal is not permitted to perform
- Exposure of sensitive data through an unintended surface — exports, logs, error text, URLs
- Cross-site scripting (XSS) or code injection via imported files, field values, or settings
- Bypass of the typed-confirmation / backup safeguards around destructive actions (Start Fresh,
  Reset, Restore)
- Corruption of persisted data (localStorage / Claude Artifact storage) or of backup exports
- Leakage of data to any third party, endpoint, or network destination
- Supply-chain risks in the build/verify tooling or GitHub workflows
- Secrets or real company data committed to the repository

## What should not use the security channel

The following are ordinary product work, not security reports. Use the normal
[bug report](.github/ISSUE_TEMPLATE/bug_report.yml) or
[feature request](.github/ISSUE_TEMPLATE/feature_request.yml) form:

- Functional defects with no confidentiality, integrity, or data-loss impact
- Feature requests and enhancement ideas
- Layout, styling, wording, or other UX issues
- Documentation errors and broken links
- Questions about how a workflow is meant to behave

If you are unsure whether something is security-sensitive, use the private route and say you are
unsure. Over-reporting privately is preferred to under-reporting publicly.

## Security model

Scope your report against what the software actually claims. The published release (v2.11.0) is
client-only: it uses no server, database, API, or account system (`AUTH_MODE` LOCAL), and the rest of this
*Security model* section describes it. The repository also holds unreleased source that no release ships: a
same-origin PHP backend under `server/` (not deployed) and AFI-5b (PR #62, merged into source `main` through Gate M),
which switched the source to the sign-in (SESSION) mode and removed "Acting as". The merge deployed nothing (Gate D
**HOLD**), and no production build without "Acting as" is activated before Gate R, which
needs production login and authenticated end-to-end tests to pass (SDR-0002 §22 items 1 and 8). Reports about
unreleased source are welcome through the same private channel.

v3.0.0 is published as a software pre-release (3 December 2026; not Latest, not deployed); v2.11.0 remains the
Latest stable release, and the statements above about the published release describe v2.11.0. The v3.0.0 final
candidate adds an installation archive, `TAM-OS-NEXT-v3.0.0.zip`, for an Owner-led
installation. On 15 December 2026 the Owner reported v3.0.0 deployed to production; that report is not
independent evidence, target-server security is not verified in this repository, the E12 external security review
is OPEN, and no security clearance has been given ([status](docs/STATUS.md)). In SESSION mode
the server authorizes every write; CEO batch pages call the same per-record endpoints and gain no new permission. The
CEO break-glass password reset runs on the server as the locked bootstrap database account with column-level grants
only (`tools/deployment/sql/05-bootstrap-recovery-grants.sql`). The archive carries placeholders, never credentials,
tokens or keys; configuration stays outside the web root.

- **There is no authentication.** The "Acting as" principal is a **local, trust-based application
  context**, not a login. It is spoofable by anyone who can open the application, and it is
  documented in-source as **not a security boundary**.
- **Authorization and read-scope are product-integrity behaviour** under that trust model. They
  prevent accidental cross-principal actions; they do not defend against a local adversary.
- **Anyone with access to the device, browser profile, or portable HTML file has access to the
  data.** Device and file custody is the actual control.

Consequently, "I selected a different principal in the UI and then saw that principal's data" is a
documented property of the current design, not a vulnerability. A defect that exposes or alters data
**without** changing the selector — or that survives the intended authorization path — is.

### Known issue: spreadsheet import in v2.11.0 (vendored SheetJS 0.18.5)

v2.11.0 reads imported `.xlsx` files with the vendored SheetJS Community Edition 0.18.5, which has two published
advisories: prototype pollution when reading a crafted file (GHSA-4r6h-8v6p-xvw6, CVE-2023-30533) and a regular
expression denial of service (GHSA-5pgg-2g8v-p4x9, CVE-2024-22363). **Until a fixed build is released, import only
spreadsheets you created yourself or received from a trusted colleague; never import a spreadsheet from an unknown
or external sender.** The v3.0.0 SESSION package still carries the same file but has no import feature and no code
path that calls it (checked by the build verifier). Removing it from the SESSION package and upgrading the LOCAL
line to a patched official build are proposed and await Owner approval; published releases and their assets are not
modified. The file, its digest and the advisories are tracked in `tools/security/vendored-inventory.json`.

## Supported versions

Only the current codebase receives security fixes. Older builds are not maintained.

| Version | Supported |
|---|---|
| Current `main` of `noryune/tamosnext` (v3.0.0 SESSION software pre-release; [status](docs/STATUS.md)) | ✅ |
| Any earlier build or release | ❌ |

> **Provenance.** `noryune/tamosnext` is the canonical repository from 14 December 2026, a clean-slate snapshot of `noryune/TAMOS` (`fanoryu/TAMOS` until 14 December 2026; named `fanoryu/TAM-OS-Next` until 4 December 2026), which keeps the earlier history, tags and Releases and is now private and archived. v2.10.0 was
> **originally published** from the predecessor repository `fanoryu/TAM-OS`, which is retained as a
> read-only archive, and the same byte-identical artifact is **canonically re-published** from this
> repository under the tag `v2.10.0`. It is the same version, not a new one. The latest published
> artifact is tracked here as `dist/tam-os-v2.11.0.html` (frozen); the current codebase is distributed as
> the deployment package recorded by `dist/package-manifest.json`.

## Response expectations

This is a small, single-owner project. The following are **best-effort intentions, not a service
level agreement**, and carry no remediation deadline:

- Acknowledgement: within a few business days.
- Initial assessment / triage: shortly after acknowledgement.
- Fix and release: prioritized by severity and data-safety impact.

There is no bug bounty, no compensation, and no safe-harbor commitment attached to this policy.

## Responsible disclosure

We ask reporters to:

- Give a reasonable opportunity to remediate before any public or wider discussion.
- Access, modify, or copy **only** the minimum needed to demonstrate the issue.
- Avoid destructive testing — do not delete, reset, or corrupt data belonging to anyone else.
- Test against fabricated sample data rather than real company data wherever possible.

Good-faith research reported privately is welcomed. Disclosure is coordinated with the repository
owner and PT Total Asset Manajemen.

## Credential & data rotation guidance

If credentials or tokens are ever exposed (in a report, a commit, a log, or a screenshot):

1. **Rotate immediately** — revoke and reissue the affected GitHub token / credential.
2. Remove the exposed value from any issue, PR, or comment.
3. If it was committed, report it to the repository owner. Purging it from history is a **history
   rewrite** and requires explicit owner approval under [`CLAUDE.md`](CLAUDE.md) §20 — do not
   force-update a shared branch on your own initiative. Assume the old value is compromised and
   rotate again after any purge.
4. If real company/backup data was exposed, notify the data owner at PT Total Asset Manajemen and
   follow internal data-handling procedures.

## Data-handling expectations

The published release of TAM Intelligence OS is client-only. Understanding its data posture helps scope reports correctly:

- All finance/payroll/employee/contract data is stored **locally** (browser `localStorage` or the
  Claude Artifact storage environment). There is no server, database, or API.
- The app makes **no network calls that carry user data**, and no third-party request at all: fonts
  are embedded and the XLSX parser is vendored (served same-origin, integrity-checked). Exports
  (CSV/JSON) are generated locally and downloaded by the user.
- Real company data must never be committed to the repository or pasted into issues, PRs, logs, or
  screenshots. See [`docs/DATA-SAFETY.md`](docs/DATA-SAFETY.md) and
  [`CONTRIBUTING.md`](CONTRIBUTING.md).
- **v3.0.0 (SESSION)** keeps business records in the server database, reached only through the same-origin
  `/api/*`; the browser holds fetched data in memory and one whitelisted display-preference key. Database backups
  are encrypted and kept off-host by the operator; configuration and secrets live outside the web root and outside
  this repository ([`docs/DATA-SAFETY.md`](docs/DATA-SAFETY.md)).
- This repository is **public** and holds no company data. Public visibility is not an open-source
  grant ([`LICENSE`](LICENSE)). Source published earlier from `fanoryu/TAM-OS-Next` (public until
  4 December 2026) and `noryune/TAMOS` (public from 11 December 2026) must be treated as already disclosed. Production data and configuration are maintained separately in a private layer (see
  [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)).

## Repository security controls

`noryune/tamosnext` runs CodeQL (JavaScript/TypeScript and Actions), GitHub secret scanning with push protection,
Dependabot alerts and security updates, and a pinned Gitleaks scan; the build verifier adds the backend boundary
rules and five GitHub Actions hygiene checks. Semgrep was retired on 14 December 2026, and no claim of equivalent
coverage is made. What each control does and its known limits: [`tools/security/README.md`](tools/security/README.md).
These controls are repository hygiene, not a security review of a deployed system.

## Security Decision Records (SDR)

Engineering justifications for standing security decisions — such as the disposition of static-analysis
(CodeQL) findings — are recorded as versioned Security Decision Records. See the
[SDR register](docs/security/README.md) for the full list, status, and review dates:

- [`SDR-0001 — CodeQL Baseline Disposition`](docs/security/SDR-0001-codeql-baseline-disposition.md) (Accepted)
- [`SDR-0002 — PHP + MariaDB Multi-User Security Architecture`](docs/security/SDR-0002-php-mariadb-security-architecture.md) (Accepted)
- [`SDR-0003 — Governed Mail Transport`](docs/security/SDR-0003-governed-mail-transport.md) (Accepted)
- [`SDR-0004 — Employee Account Administration`](docs/security/SDR-0004-employee-account-administration.md) (Accepted; partially supersedes SDR-0002)
- [`SDR-0006 — Hostinger Account Access-Risk Exception`](docs/security/SDR-0006-hostinger-account-access-risk-exception.md) (Accepted; staging only; partially supersedes SDR-0002)
- [`SDR-0007 — Recovery Mailbox Two-Factor Exception`](docs/security/SDR-0007-recovery-mailbox-two-factor-exception.md) (Accepted; staging only; partially supersedes SDR-0006)

An SDR documents *why* a finding is accepted or classified as a false positive and what future change
would require it to be re-examined. An SDR does not, by itself, dismiss any alert.
