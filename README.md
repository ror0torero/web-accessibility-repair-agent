# Web Accessibility Repair Agent

A local developer tool for turning an automated accessibility finding into a small, reviewable source patch. It audits a declared local page state with axe-core, maps eligible findings to source, and verifies one candidate at a time in a fresh Chromium session. Approval exports the unified diff for your own Git workflow.

## Two-minute demo on Windows

Use Node 24 LTS and PowerShell. The project pins the Node version used for development in `.node-version`.

```powershell
npm.cmd ci
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD '.browsers'
npx.cmd --no-install playwright install chromium
npm.cmd start
```

Open [the dashboard](http://127.0.0.1:4317). Run **/label** and compare the candidate diff and browser checks. Select **Approve** and **Export diff** if the label behavior matches the source. Run **/ambiguous** to see why the agent needs a human to choose a label, and **/blocked** to see how hiding an unrelated help button prevents approval after the target check passes. Use **Recent audits** to reopen evidence.

Run `npm.cmd run demo` for a disposable end-to-end rehearsal. It exercises the same HTTP API, captures screenshots and JSON reports on success, and reopens the reports after stopping and restarting the service. The demo can operate without internet after setup.

If Chromium's internal sandbox cannot start inside an already restricted environment, set `$env:A11Y_FIRST_PARTY_FIXTURES = '1'` for the seeded demo, benchmark or browser tests. This mode excludes additional workspaces when starting the dashboard. Remove the variable before auditing your own workspace.

## Audit your own source

Create `.a11y-agent.json` in a directory you own. Register the directory at startup. Each route needs a source file and can declare the repair intent.

```json
{
  "routes": [{
    "route": "/account",
    "file": "account.html",
    "state": "default",
    "viewport": "desktop",
    "intents": [{
      "action": "associate-label", "target": "email", "reference": "email-caption"
    }]
  }]
}
```

```powershell
npm.cmd start -- 'account=C:\path\to\local\workspace'
npm.cmd run cli -- run /account account
npm.cmd run cli -- inspect JOB_ID
npm.cmd run cli -- findings JOB_ID
npm.cmd run cli -- approve JOB_ID CANDIDATE_ID
npm.cmd run cli -- patch JOB_ID CANDIDATE_ID repair.diff
npm.cmd run cli -- report JOB_ID audit.json
git apply --check repair.diff
```

Run `git apply` from the audited workspace when you are satisfied with the diff. Replace `JOB_ID` and `CANDIDATE_ID` with the returned identifiers. `npm.cmd run cli -- fixtures` lists available states. Routes can declare `default` or `details-open` and `desktop` or `narrow`. A `details-open` route must contain exactly one `details[data-audit-state]` with a direct `summary`. A local audit serves one HTML or static TSX entry, with inline CSS and embedded data images. The input’s scripts, remote resources, build commands, and additional routes are outside the harness. TSX support covers a default function returning static JSX.

## Verification and evidence

| Command | Output |
| --- | --- |
| `npm.cmd test` | SQLite concurrency and fencing, workspace boundaries, planner fallback, loopback HTTP behavior |
| `npm.cmd run lint` and `npm.cmd run typecheck` | Syntax, formatting checks, and strict TypeScript checks |
| `npm.cmd run test:browser` | Seeded repair cases, representative dashboard states, keyboard and narrow viewport checks |
| `npm.cmd run demo` | Reports, screenshots and an approved patch under `artifacts/local/demo` |
| `npm.cmd run evaluate` | 40 fixture cases, run metadata, metrics and pass/fail gates under `artifacts/local/benchmark` |

The local suite runs on Node 24 without package downloads. The recorded benchmark completed all 40 synthetic cases. On the held-out split, nine of nine repairable cases verified, two regressions were blocked, and all five manual-review cases and four clean controls had their expected disposition. [Measured report](artifacts/evidence/benchmark/benchmark.md) · [Raw benchmark](artifacts/evidence/benchmark/benchmark.json) · [Demo proof](artifacts/evidence/demo/run.json) · [Release record](docs/release.md)

The [illustrated study guide](docs/Web-Accessibility-Repair-Agent-Study-Guide.pdf) walks through the source mapping, real screenshots, failure evidence, and interview questions.

## Design and limitations

The dashboard is HTML, CSS and small browser modules. Node's HTTP server and schema guards keep the loopback API lightweight. A dedicated worker owns browser tasks, while SQLite WAL and lease fencing protect the job and evidence records. [Architecture](docs/architecture.md) · [Operational guide](docs/operations.md) · [API description](docs/openapi.json) · [Design records](docs/decisions.md)

The finite action registry supports explicit labels, names from existing text, declared document language, and a narrow native-button transformation. Contrast, alt-text intent, ambiguous mapping and complex interaction go to human review. Automated axe findings associate with relevant WCAG 2.1 criteria. A clean scan alone does not establish conformance. See the [W3C WCAG 2.1 standard](https://www.w3.org/TR/WCAG21/).

The Docker Compose path is for repository-owned fixtures. It binds the published host port to loopback and persists the evidence database in a volume. Run `docker compose up --build --wait`, then `node scripts/smoke.mjs`. The [operational guide](docs/operations.md) covers container and local configuration.
