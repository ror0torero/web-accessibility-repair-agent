# Operating the local service

## Run and inspect

Start from the repository root with `npm.cmd start` on Windows or `npm start` on Linux after dependencies and Chromium are installed. Open [http://127.0.0.1:4317](http://127.0.0.1:4317). The process owns a single worker and a persistent `.a11y-data/jobs.sqlite` database. Configure `A11Y_DATA` to choose another local directory. Avoid sharing the directory between separate service processes.

`/health` reports HTTP liveness. `/ready` checks SQLite, the worker and the installed browser path. Readiness checks browser presence. A smoke audit exercises launch and verification. `/metrics` reports queue age, scanner and planner counters, stage latency sums, retry counts and candidate outcomes from bounded recent samples. Requests and worker events write compact JSON to stdout. Failed attempts and stage timings can be inspected by job ID.

## Recover a job

1. Use `npm.cmd run cli -- inspect JOB_ID` to see attempts and stage outcomes.
2. Check Chromium setup and the registered workspace if a worker reports `stage_runtime_failure` or `workspace_unavailable`.
3. Use `npm.cmd run cli -- replay JOB_ID` after correcting a terminal failure. A replay starts a new linked job.
4. Use `npm.cmd run cli -- cancel JOB_ID` on an audit you no longer need. Cancellation is terminal and invalidates the active lease.
5. Rerun the audit after `stale_workspace`. Its former patch belongs to a different baseline.

Transient stage failures retry up to three total attempts with short exponential backoff and jitter. On abrupt worker interruption, a new worker can reclaim the job after the 90-second lease expires. The former token cannot publish. A rejected candidate remains available as evidence. A blocked candidate can be rejected and inspected, while approval requires all mandatory verification.

## Preserve or reset evidence

Stop the process before archiving the database or rotating its data directory. Prefer exporting individual JSON reports when sharing evidence. For a disposable run, set `A11Y_DATA` to a new directory and point the process there. The demo and benchmark create their own disposable directories. When using Compose, a normal `docker compose down` preserves the named volume. Use `docker compose down --volumes` only when you intend to delete that evidence.

Compose publishes 127.0.0.1:4317 and uses bundled fixtures. The container’s low-privilege user owns the data volume. `A11Y_TRUSTED_CONTAINER=1` changes network binding inside the container, excludes additional workspaces at startup, and disables the Chromium sandbox for first-party fixtures. Leave it unset for native local audits.

`A11Y_FIRST_PARTY_FIXTURES=1` keeps the native service on loopback and permits fixture-only reproduction in a managed Windows shell where Chromium's internal sandbox cannot create a renderer. Use the normal sandboxed launch for your own workspaces. No browser mode changes the report's scope or makes it a conformance assessment.

## Optional planner

Set `A11Y_PLANNER_URL` to your HTTPS adapter and `A11Y_PLANNER_TOKEN` in the process environment. The optional planner sends a JSON object with schema version 1 and a bounded list of `{id,action,rule}` options. An adapter returns `{"ids":["one-allowed-id"]}`. An empty list requests manual review. The adapter receives no source snippets, credentials beyond its bearer token, page text, or workspace path. Use a provider endpoint you control and choose the optional planner for the run. A missing key, timeout, invalid response or provider failure uses the deterministic planner. Core verification and CI use no provider.

## Deployment boundary

The local reviewer identity is a service-local label. File-level changes by another local process remain possible after export. Keep normal Git review and application checks in the workflow. Shared deployment would require authenticated identities, scoped workspace roles, independent worker isolation, per-user quotas, secret management, and a retention policy. Native mode is meant for selected, trusted local workspaces. Filesystem checks reduce accidental escapes but do not establish isolation against a process that can concurrently replace directories on the same machine.
