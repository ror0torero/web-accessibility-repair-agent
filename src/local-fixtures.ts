import { chromium } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { request, waitForJob } from './client.ts';
import type { JobRequest, Report } from './model.ts';
import { serve } from './server.ts';

export async function disposable(workspaces: Map<string, string>) {
  const data = await mkdtemp(path.join(os.tmpdir(), 'a11y-fixtures-'));
  try {
    return { data, app: await serve({ port: 0, data, workspaces, browserPath: chromium.executablePath() }),
      clean: () => rm(data, { recursive: true, force: true }) };
  } catch (error) {
    await rm(data, { recursive: true, force: true });
    throw error;
  }
}

export async function runFixture(url: string, input: Pick<JobRequest, 'workspace' | 'route' | 'state' | 'viewport'>) {
  const started = performance.now();
  const result = await request<{ job: { id: string } }>(url, '/api/jobs', {
    method: 'POST', body: JSON.stringify({ ...input, planner: 'deterministic' }), headers: { 'idempotency-key': randomUUID() }
  });
  const id = result.job.id;
  const job = await waitForJob(url, id);
  if (job.state !== 'completed') throw new Error('Audit ' + id + ' ended ' + job.state + ' (' + (job.error ?? 'unknown') + ').');
  const report = await request<Report>(url, '/api/jobs/' + id + '/report');
  return { report, elapsedMs: Math.round(performance.now() - started) };
}
