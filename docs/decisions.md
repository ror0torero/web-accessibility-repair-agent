# Architecture decisions

## ADR 1. The planner chooses actions

The planner receives precomputed opaque IDs, action names and rule IDs. It returns at most four allowed IDs. Registry transforms own file paths, edit ranges and verification assertions. The deterministic planner needs neither credentials nor network. When an optional provider fails or sends an invalid response, the run records the fallback. The provider contract intentionally lacks arbitrary tool calls and free-form patches.

## ADR 2. Source mapping must be explainable

HTML is parsed with parse5 offsets. The TypeScript AST provides TSX ranges and a static JSX projection. A unique DOM ID must correspond to one supported source element. Conflicting matches stay in evidence for manual review. Each repair also needs an owner-declared intent with an unambiguous reference when applicable. This sacrifices coverage in exchange for a source change a reviewer can trace and reproduce. Out-of-scope React constructs can produce an incomplete projection or a structured unsupported-source error.

## ADR 3. Fresh browser sessions are mandatory

The baseline and each candidate use the same declared state, viewport, browser and scanner versions. Independent mandatory checks look for target resolution, new violations, browser errors, protected-element changes and intended behavior. A clean target check alone cannot authorize export. The renderer blocks workspace scripts using a restrictive CSP, intercepts browser network requests and blocks service workers and WebSocket connections. Chromium sandboxing is enabled for native workspace audits.

The container, first-party Linux CI and explicitly selected Windows fixture mode run without Chromium's internal sandbox to accommodate nested sandbox restrictions. Compose uses a non-root process and exposes its port only on host loopback. These modes serve first-party fixtures. See [Playwright’s Docker documentation](https://playwright.dev/docs/docker).

## ADR 4. SQLite coordinates a single-machine queue

WAL permits concurrent readers while a short `BEGIN IMMEDIATE` transaction serializes claim, publication and failure transitions. A unique idempotency key is scoped to the canonical request fingerprint. Lease expiry and cancellation prevent former workers from publishing. The artifact, candidate rows and terminal job status commit together. A bounded local queue makes this predictable for a laptop. A multi-host deployment would need a shared database, enforced roles, isolated processing, a durable staging backend and per-tenant quotas.
