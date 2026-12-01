import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Candidate, JobRequest, Report, Scan } from '../src/model.ts';
import type { Lease } from '../src/store.ts';
import { sha } from '../src/workspace.ts';

export const query: JobRequest = { workspace: 'example', route: '/', state: 'default', viewport: 'desktop', planner: 'deterministic' };
export const candidateId = 'a'.repeat(24);

export async function temp() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'a11y-test-'));
  return { root, db: path.join(root, 'jobs.sqlite'), clean: () => rm(root, { recursive: true, force: true }) };
}
export async function example(root: string, file = 'index.html') {
  await mkdir(root, { recursive: true });
  await writeFile(path.join(root, '.a11y-agent.json'), JSON.stringify({ routes: [{ route: '/', file }] }));
  if (file === 'index.html') await writeFile(path.join(root, file), '<html lang="en"><title>Example</title></html>');
}
export function evidence(lease: Lease, hash = 'synthetic-test', good = true): Report {
  const base: Scan = { route: '/', state: 'default', viewport: 'desktop', axeVersion: 'test', browserVersion: 'test',
    findings: [], incomplete: [], aria: '', runtimeErrors: [] };
  const patch = 'synthetic patch for transaction tests';
  const candidate: Candidate = { id: candidateId, action: 'set-language', findingId: 'synthetic', file: 'index.html', patch,
    patchHash: sha(patch), status: good ? 'verified' : 'blocked', planner: 'deterministic', changed: base, added: [],
    checks: [{ name: 'synthetic', passed: good, evidence: 'Injected transaction evidence' }] };
  return { schema: 1, jobId: lease.id, attempt: lease.attempt, createdAt: new Date(lease.createdAt).toISOString(),
    request: lease.request, baselineHash: hash, baseline: base, candidates: [candidate], steps: [],
    planner: 'deterministic', plannerNote: '', manualEvidence: [] };
}
