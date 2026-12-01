import { parentPort, workerData } from 'node:worker_threads';
import { runAudit, StageFailure } from './pipeline.ts';
import { AppError } from './model.ts';
import { configuredProvider } from './planner.ts';
import type { Lease } from './store.ts';
import { Store } from './store.ts';

const config = workerData as { db: string; staging: string; workspaces: Map<string, string> };
const store = new Store(config.db);
const port = parentPort;
if (!port) throw new Error('The worker requires a parent thread.');
const provider = configuredProvider(process.env.A11Y_PLANNER_URL, process.env.A11Y_PLANNER_TOKEN);
const stop = new AbortController();
port.on('message', message => { if (message === 'stop') stop.abort(); });

function log(event: string, lease: Lease, detail = {}) {
  process.stdout.write(JSON.stringify({ time: new Date().toISOString(), event, jobId: lease.id, attempt: lease.attempt, ...detail }) + '\n');
}

async function handle(lease: Lease) {
  const abort = new AbortController();
  const poll = setInterval(() => {
    if (!store.owns(lease)) abort.abort();
  }, 250);
  log('audit_started', lease);
  try {
    const report = await runAudit({ jobId: lease.id, attempt: lease.attempt, request: lease.request, workspaces: config.workspaces,
      staging: config.staging, provider, createdAt: new Date(lease.createdAt).toISOString(),
      signal: AbortSignal.any([stop.signal, abort.signal]), onStep: entry => { store.trace(lease, entry); log('stage_finished', lease, { stage: entry.stage, outcome: entry.outcome, ms: entry.ms }); } });
    if (store.publish(lease, report)) log('audit_completed', lease, { candidates: report.candidates.length, planner: report.planner });
  } catch (error) {
    if (abort.signal.aborted || stop.signal.aborted) return;
    const cause = error instanceof StageFailure ? error.reason : error;
    const code = cause instanceof AppError ? cause.code : cause instanceof DOMException && cause.name === 'TimeoutError'
      ? 'job_timeout' : cause instanceof Error && /^(ENOENT|EACCES)$/.test(String((cause as NodeJS.ErrnoException).code))
        ? 'workspace_unavailable' : 'stage_runtime_failure';
    if (store.fail(lease, code, code === 'job_timeout' || code === 'stage_runtime_failure')) log('audit_attempt_failed', lease, { code });
  } finally { clearInterval(poll); }
}

port.postMessage('ready');
try {
  while (!stop.signal.aborted) {
    const lease = store.claim();
    if (lease) await handle(lease);
    else await new Promise(resolve => setTimeout(resolve, 150));
  }
} finally {
  store.close();
  port.close();
}
