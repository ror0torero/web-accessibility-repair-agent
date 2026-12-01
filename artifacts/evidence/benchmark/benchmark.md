# Deterministic fixture benchmark

Run 2026-12-01T21:09:50.481Z on 6632d3cbb70922123f47daea6aafd777540336f8.
Chromium 145.0.7632.6, axe 4.11.1.

| Split | Completed | Detection precision | Detection recall | Verified / eligible | Passed / proposed | Manual correct | p50 / p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| development | 20/20 | 15/15 | 15/15 | 7/9 | 7/9 | 6/6 | 3220 / 6335 ms |
| evaluation | 20/20 | 16/16 | 16/16 | 9/11 | 9/11 | 5/5 | 3422 / 5719 ms |

Scanner-only detection reuses the matched baseline scan. Detection excludes failed scans and uses rule-instance counts. Scanner-only produces zero patches.
The results are synthetic fixture evidence. The optional live planner was not executed.

## Gates

- completeWithoutKey — pass
- manualNoSilentRepair — pass
- mandatoryVerification — pass
- noSeriousNewViolations — pass
- heldOutFamilies — pass
- cleanControls — pass
- blockedControls — pass

Case evidence, failures, target checks and hardware are in benchmark.json.
