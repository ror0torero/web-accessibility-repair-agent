# Portfolio and interview notes

## Resume bullets supported by local tests

- Built a local TypeScript service for accessibility repair review, with a transactional SQLite job queue, bounded retries, idempotent submissions and lease fencing. Verified concurrency and stale-worker handling with integration tests.
- Designed a workspace-scoped, AST-based patch workflow and a bilingual review dashboard. Added 40 labeled HTML and TSX cases for regression, ambiguity and clean-control evaluation.
- Implemented expiring patch approval and exact-diff export over a loopback API, with integration tests that exercised stale-source invalidation and verified decision history.

The project was implemented with Codex assistance. Be prepared to explain the implementation choices and verify the behavior yourself. Use the release record for evidence of completed browser runs and measured benchmark results before adding those claims to a resume.

## 60-second pitch

“My first project showed distributed state, and my second focused on ML evaluation and serving. This one focuses on bounded agent engineering. A developer selects a local page and the worker runs axe. The tool maps an eligible finding to a source range using an AST and trusted intent. It stages a small patch, opens a fresh browser, and compares the original and changed page. A target fix can still be rejected if it hides another control. The worker stores the evidence in SQLite and the reviewer can export the exact patch after approval. The hardest backend part was making sure a worker that lost its lease could never publish over a new attempt. I tested that directly with concurrent SQLite connections.”

## Five-minute demo

| Time | Show | Explain |
| --- | --- | --- |
| 0:00–0:35 | Dashboard and selected workspace | The tool audits one declared local page state |
| 0:35–1:45 | `/label` | Find the axe rule, source line, exact diff and accessible-name assertion |
| 1:45–2:30 | `/ambiguous` | Two plausible source labels send the case to a human |
| 2:30–3:30 | `/blocked` | The target finding clears, then the visibility check blocks the patch |
| 3:30–4:30 | Approve a verified patch and reopen a report | Show exact-diff export, SQLite history and source freshness |
| 4:30–5:00 | Queue and evidence | Explain the lease token, deterministic planner and fixture-only evaluation |

## Evidence map

| Claim | Inspect |
| --- | --- |
| Transactional ownership and restart | `src/store.ts`, `src/worker.ts`, `test/store.test.ts` |
| Workspace integrity and range edits | `src/workspace.ts`, `src/repairs.ts`, `test/workspace.test.ts` |
| Approval tied to exact proof | `src/server.ts`, `src/store.ts`, `test/api.test.ts` |
| Bounded provider and safe fallback | `src/planner.ts`, `test/planner.test.ts` |
| Browser assertions and benchmark design | `src/browser.ts`, `src/pipeline.ts`, `test/browser.test.ts`, `fixtures/corpus.json` |

## Interview questions

**Why does the worker need a lease token when SQLite already serializes writes?** SQLite prevents concurrent statements from corrupting data. A token decides whether a process is still authorized to publish, even when an old process gains a write lock after a newer one claimed the job.

**What does a verified patch prove?** It passed the declared checks for the matched state, viewport, scanner and source baseline. A reviewer still needs to assess behavior outside those checks and can inspect the evidence.

**Why ask for author intent?** A blank button or an image without alt text can have several plausible meanings. A declared reference supplies the relationship the automated system can actually verify.

**How did you avoid arbitrary model patches?** The provider only ranks precomputed IDs. Each permitted transform knows which files and ranges it may edit. The staging and verification path is shared with the deterministic planner.
