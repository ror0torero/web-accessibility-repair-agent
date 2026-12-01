# Deterministic benchmark

The versioned corpus contains 40 small synthetic cases. The development split contains 20 cases and the held-out split contains 20. The labels are stored in `fixtures/corpus.json` and case content in `fixtures/bench/`. The first corpus commit freezes the case IDs and expected dispositions. Subsequent corrections to a fixture or its label should be documented and versioned before comparing new results.

| Expected disposition | Development | Evaluation | Total |
| --- | ---: | ---: | ---: |
| Verified repair | 7 | 9 | 16 |
| Manual review | 6 | 5 | 11 |
| Clean control | 5 | 4 | 9 |
| Verification blocked | 2 | 2 | 4 |

The controls cover explicit labels, decorative images, native buttons, duplicate IDs, unhandled TSX, missing author intent, hidden content, narrow viewports, and introduced regressions. In the blocked cases, the target violation is expected to clear while a protected element disappears or a newly visible control introduces a different violation.

Run `npm.cmd run evaluate` on Windows or `npm run evaluate` on Linux after setup. The evaluator starts the regular HTTP service and worker in a disposable directory. It captures the exact fixture version, corpus hash, commit, browser and axe version, hardware, configuration and run time. It writes `benchmark.json` and `benchmark.md` under `artifacts/local/benchmark`.

Scanner precision counts matching labeled rule instances divided by detected instances. Recall counts matching instances divided by labeled instances, among completed scans. For end-to-end repair performance, the eligibility denominator includes both repairable specimens and blocked specimens. The separate repairable denominator includes only the specimens expected to yield a verified patch. The manual metrics count observed manual routes and correct outcomes on the ambiguous subset. Candidate-level checks report introduced findings and regressions. Latency includes queue wait and worker processing. The scanner-only comparison uses the baseline scan from the same run and yields zero patches.

The release gates require completed deterministic runs, safe manual dispositions, mandatory verification, clean controls and successful held-out coverage of all four actions. The evaluator also checks that each regression fixture cleared the target and failed the intended mandatory check. A failing gate returns a nonzero exit code after writing evidence. No live planner comparison, token measurements, or provider cost are available. See the [release record](release.md) for the status of execution.

The [recorded report](../artifacts/evidence/benchmark/benchmark.md) and [machine-readable evidence](../artifacts/evidence/benchmark/benchmark.json) capture the Windows run from December 2, 2026, India time. It used Chromium 145.0.7632.6 and axe-core 4.11.1 in first-party fixture mode. All seven gates passed. The nine verified held-out repairs comprised three explicit labels, two button names, two language fixes, and two native-button transformations.
