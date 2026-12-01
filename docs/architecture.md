# Architecture

## Components

| Path | Responsibility |
| --- | --- |
| `dashboard/` | Bilingual form, accessible findings and diff review, history and approval |
| `src/cli.ts`, `src/client.ts` | Console commands and bounded requests to the same service |
| `src/server.ts` | Loopback HTTP, mutation checks, validation, review and exports |
| `src/store.ts`, `src/migrations/001.sql` | Durable queue, attempts, evidence, and decisions |
| `src/worker.ts` | Job claim, step persistence, retry and cancellation |
| `src/workspace.ts` | Workspace registry, path checks, source snapshot and SHA-256 |
| `src/source.ts`, `src/repairs.ts` | parse5 and TSX ASTs, owner intent, validated range edits |
| `src/browser.ts`, `src/pipeline.ts` | Fresh Chromium, axe, behavior checks, candidate diff |
| `src/planner.ts` | Default and optional planner with bounded action IDs |
| `src/evaluate.ts`, `src/demo.ts` | Benchmark and disposable end-to-end demo |

```mermaid
flowchart TD
  UI["Dashboard"] --> HTTP["Loopback HTTP"]
  CLI["CLI"] --> HTTP
  HTTP --> DB["SQLite WAL"]
  DB --> W["Audit worker"]
  W --> S["Workspace AST"]
  W --> B["Fresh Chromium"]
  W -.-> P["Optional planner"]
  W --> DB
```

A logical job may have up to three attempts. A worker acquires each attempt with a random lease token. A completed audit can contain verified, blocked or zero candidates. That audit status describes the run. Human candidate decisions are stored separately.

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Running: Claim lease
  Running --> Queued: Retry or expiry
  Running --> Completed: Commit evidence
  Running --> Failed: Terminal failure
  Queued --> Cancelled
  Running --> Cancelled
  Failed --> [*]
  Completed --> [*]
  Cancelled --> [*]
```

A retry increments the attempt number on the same logical job. A replay creates a new linked job. The worker can lose its lease through expiry or cancellation. The store checks the token inside the transaction that writes outcomes.

```mermaid
sequenceDiagram
  participant H as Reviewer
  participant A as Service
  participant W as Worker
  participant B as Chromium
  H->>A: Submit page state
  W->>A: Claim job from SQLite
  W->>B: Baseline scan
  W->>W: Map to AST and stage a patch
  W->>B: Fresh scan and assertions
  W->>A: Commit fenced evidence
  A-->>H: Report and diff
  H->>A: Approve exact patch hash
  A->>A: Check live source fingerprint
  A-->>H: Export unified diff
```

The report keeps source offsets and line numbers, matched selectors, HTML snippets, axe versions, ARIA trees, and checks. The candidate retains its before/after evidence and the decision references its patch and verification hashes.

```mermaid
erDiagram
  JOB ||--o{ ATTEMPT : has
  JOB ||--o| ARTIFACT : publishes
  JOB ||--o{ FINDING : records
  JOB ||--o{ CANDIDATE : proposes
  CANDIDATE ||--o{ DECISION : receives
```

Version 1 uses a local named workspace registry held at startup. Each job persists the workspace ID and selected route, state and viewport. The artifact carries the content and intent fingerprint. Browser verification runs one browser at a time per service. Each audit is limited to one route-state selection, four independent patch proposals and 60 seconds. Multi-user identity, distributed work coordination, larger source graphs and object storage warrant a different deployment design.
