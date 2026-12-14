# `tools/security/` — Zero-cost repository security controls

`noryune/tamosnext` is a public repository on GitHub Free. These controls were built while the repository was
private, when GitHub offered no code scanning, secret scanning, push protection, rulesets or Private
Vulnerability Reporting; on a public repository those GitHub features are available and are enabled only by a
repository setting. The tools below remain the repository-side controls. They are free, pinned and local-first. None of them sends source code or
findings to a third party.

| File | Purpose |
|---|---|
| [`tool-pins.json`](tool-pins.json) | The pinned scanner version with the SHA-256 of each Gitleaks release archive and executable (Linux, Windows, macOS arm64) |
| [`check-workflow-hygiene.js`](check-workflow-hygiene.js) | SAST-1 workflow guard over `.github/` workflows and local actions: no unsecure commands, no `::add-mask::` of an expression, no eval/source or shell pipe of downloaded content, no Shai-Hulud backdoor marker. A line-pattern check, not a shell parser. Run by `verify-build.js`; `--selftest` runs its fixtures |
| [`check-vendored-inventory.js`](check-vendored-inventory.js) | Checks every file under `vendor/` and `assets/fonts/` against [`vendored-inventory.json`](vendored-inventory.json), which records its SHA-256, licence, upstream and open advisories. It also proves that no SESSION-package code can reach the vendored spreadsheet parser. Also run by `verify-build.js` |
| [`watchlist-check.js`](watchlist-check.js) | Online. Asks the GitHub Advisory Database about each inventoried package version and fails on any advisory not already recorded. Runs in the weekly full scan |
| [`hook-pre-commit.js`](hook-pre-commit.js) | Local pre-commit secret scan (see below) |
| [`hook-pre-push.js`](hook-pre-push.js) | Local push guard (see below) |
| [`verify-hooks-runtime.js`](verify-hooks-runtime.js) | Tests both hooks in a disposable temporary repository with a bare remote. It never touches this repository's refs |

Configuration outside this folder:
- [`.gitleaks.toml`](../../.gitleaks.toml): the default rules plus five narrow exceptions, each needing an exact rule, path and value.
- [`.github/workflows/security.yml`](../../.github/workflows/security.yml): the CI scan.

## CI: `security.yml` (advisory for two weeks)

- **When it runs:** on every pull request to `main`, plus a weekly full scan (Monday 02:00 UTC) and on manual dispatch.
- **Permissions:** `contents: read` only. Nothing is uploaded: no SARIF and no artifacts.
- **Gitleaks:**
  - Scans the PR's commits, or the full history on a full scan, and also the working tree.
  - Output is redacted.
  - An exit code other than 0 or 1 is INCOMPLETE and fails the job.
- **Static analysis (Semgrep retired, SAST-1):**
  - PHP: the rules in [`verify-backend-boundary.js`](../verify-backend-boundary.js), run by the required `backend-verify` check (banned functions, weak hashing, OpenSSL/mcrypt, TLS verification off, code called or instantiated by name, raw SQL, superglobals, CORS and Location headers).
  - JavaScript and GitHub Actions: CodeQL (`codeql.yml`, required `Analyze` checks).
  - GitHub Actions hygiene: [`check-workflow-hygiene.js`](check-workflow-hygiene.js), run by `verify-build.js`.
  - These replace the retired rules in part, not one for one. Coverage is not equivalent to Semgrep; see the limitations below.
- **Known limitations after SAST-1** (assessed 14 December 2026):
  - PHP coverage is structural (banned APIs and boundaries), not taint tracking. Two retired rules have no
    replacement: `base_convert` precision and `trigger_error` exposure. Neither function is used under `server/`
    (0 occurrences); errors go through the bootstrap error handler with `display_errors` off. Materiality: low.
  - JavaScript: three retired rules depend on CodeQL's default suite or have no replacement: variable `require`
    (only `require(path.join(root, 'tools', 'module-order.js'))` in tooling and the CLI; nothing shipped),
    `Object.assign` misuse (shallow copies of internal objects; no deep merge of request data) and insecure
    WebSocket (already forbidden in production JS by `verify-build.js` AFI-1, and the CSP allows only `'self'`).
    Materiality: low. Which CodeQL query covers each remaining JavaScript rule is to be confirmed from the
    first CodeQL run on this repository.
  - Workflow hygiene is a line-pattern check: a download assembled through variables or a script outside
    `.github/` is not seen. Review of `.github/` (CODEOWNERS) stays the primary control.
- **Inventory and watchlist:** the inventory check runs every time. The advisory watchlist runs on full scans.

For the first two weeks the job is advisory: it reports, but it is not part of the procedural "green CI
before merge" rule. Making it required needs a separate Owner GO.

## Local hooks

Install once per clone with `node tools/install-hooks.js`. It sets `core.hooksPath=.githooks` for this repository only.

| Hook | Does |
|---|---|
| `commit-msg` | Owner-only authorship ([`check-commit-attribution.js`](../check-commit-attribution.js)), unchanged |
| `pre-commit` | Scans the staged changes with the pinned Gitleaks. The scanner path comes from the `TAMOS_GITLEAKS` environment variable or `git config tamos.gitleaksPath <path>`. It refuses the commit when the scanner is missing, its SHA-256 or version does not match `tool-pins.json`, it reports a possible secret, or it fails, errors, is killed or times out. There is no override variable |
| `pre-push` | Always refuses: a push to `refs/heads/main`, any branch or tag deletion, a non-fast-forward branch update and any update of an existing tag. A new tag is allowed only when `TAMOS_NEW_TAG_GO` equals that exact tag, the tag is an annotated `vMAJOR.MINOR.PATCH` and its commit is already on `origin/main`. No generic override exists |

Run `node tools/security/verify-hooks-runtime.js` with `TAMOS_GITLEAKS` set to prove both hooks in a
disposable repository. It needs the pinned scanner; without it the script reports NOT RUN and exits 2.

### What the hooks cannot do (bypass limitations)

Client-side hooks are a convenience guard, not an enforcement boundary:

- **They can be bypassed locally.** `git commit --no-verify` and `git push --no-verify` skip them, and so does `git -c core.hooksPath=…`, removing `core.hooksPath`, or deleting `.githooks/`.
- **They only run where they are installed.** A fresh clone, another machine, the GitHub web editor, the GitHub API and `gh` commands that change refs on the server run no local hook.
- **GitHub Free cannot enforce them.** It has no branch protection, rulesets or push protection for a private repository. A direct push to `main` or a tag move is therefore stopped only by these hooks and by procedure: Owner GO, green CI on the exact head, and `gh pr merge --merge --match-head-commit`.
- **The secret scan has limits.** It sees only staged content and only what the default Gitleaks rules recognise. It is not a guarantee that no secret was committed. The CI scan and the weekly full-history scan are the second layer.

## Updating a pin

Change a version or digest only after verifying the new release from its official source. Record the
new SHA-256 in `tool-pins.json` or `vendored-inventory.json` and run the verifier. Each pin update is a
reviewed change, like any other.
