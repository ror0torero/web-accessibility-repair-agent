# Release verification

## Windows results

Verified on December 2, 2026, India time. Node 24.22.1, Chromium 145.0.7632.6, axe-core 4.11.1. The scanner and browser tests ran in first-party fixture mode because Chromium's internal renderer sandbox could not start inside the managed test process. Native audits of separately registered workspaces retain Chromium's internal sandbox.

| Check | Observed |
| --- | --- |
| Dependency installation | Pinned npm lock installed. npm's installation audit reported zero vulnerabilities on the test date. |
| Lint, TypeScript, and lock structure | Passed |
| Unit and local integration suite | 17/17 passed on Windows |
| Browser integration suite | 3/3 passed on Windows. Covered four actions, blocked and ambiguous fixtures, stale export after a Chromium-verified approval, keyboard, Hindi and narrow reflow. |
| Four-outcome demo | Verified label repair exported, ambiguous case routed to manual review, regression approval blocked, reports reopened after restarting from SQLite. |
| Exported diff | `git apply --check` passed against the fixture. |
| Evaluation | 40/40 audits completed with zero timeouts. All seven benchmark gates passed. |
| Live provider | Stub and fallback tests passed. No live model was called. |
| Docker Compose | The Linux build installed dependencies and Chromium and reached image export. Readiness and repair smoke are pending. |
| GitHub Actions | Linux and Windows workflow defined. No hosted run recorded. |

The browser evidence comes from a seeded synthetic corpus and representative dashboard states. The study guide describes the tested workflows with actual captures. For proof, see the [benchmark report](../artifacts/evidence/benchmark/benchmark.md), [demo run](../artifacts/evidence/demo/run.json), and [Hindi dashboard capture](../artifacts/evidence/browser-tests/review-hi-narrow.png).

## Rerun

```powershell
npm.cmd ci
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PWD '.browsers'
npx.cmd --no-install playwright install chromium
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
$env:A11Y_FIRST_PARTY_FIXTURES = '1'
npm.cmd run test:browser
npm.cmd run demo
npm.cmd run evaluate
```

Container path under Docker Desktop or a Linux Docker host.

```text
docker compose up --build --wait
node scripts/smoke.mjs
```

## Dashboard accessibility checks

| Scenario | Expected | Observed |
| --- | --- | --- |
| Tab from initial load | Skip link then language input | Passed in Playwright Chromium on Windows |
| Switch language | Hindi document language, controls and report download | Passed in Playwright Chromium on Windows |
| Representative automated scans | No WCAG-tagged axe violations in the tested initial English, initial Hindi and Hindi report states | Passed in Playwright Chromium on Windows |
| 390 px viewport | No horizontal document overflow on the Hindi report screen | Passed in Playwright Chromium on Windows |
| Start and complete with NVDA | Live status announced once per transition, followed by navigable findings | Pending |
| 200% and 400% browser zoom | Core audit, review and export actions remain usable | Pending |
| Read expanded diff with a screen reader | Disclosure and source text can be navigated | Pending |

The documented audit contract covers one declared HTML or static TSX state at a time. Candidate syntax is checked by the controlled HTML and static TSX harness. Full React build or semantic type verification, visual contrast repair, script-driven navigation, and multi-user deployments are outside that contract.
