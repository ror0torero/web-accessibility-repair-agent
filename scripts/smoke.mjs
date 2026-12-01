import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { request, waitForJob } from '../src/client.ts';

const base = 'http://127.0.0.1:4317';
const readiness = await request(base, '/ready');
assert.equal(readiness.ready, true);
const result = await request(base, '/api/jobs', { method: 'POST', body: JSON.stringify({ workspace: 'fixtures', route: '/label' }),
  headers: { 'idempotency-key': randomUUID() } });
const id = result.job.id;
assert.equal((await waitForJob(base, id, 120_000)).state, 'completed');
const job = '/api/jobs/' + id;
const report = await request(base, job + '/report');
const candidate = report.candidates.find(entry => entry.action === 'associate-label' && entry.status === 'verified');
assert.ok(candidate, 'The seeded label repair must be verified.');
const route = job + '/candidates/' + candidate.id;
await request(base, route + '/decision', {
  method: 'POST', body: JSON.stringify({ decision: 'approved', patchHash: candidate.patchHash })
});
const patch = await request(base, route + '/patch');
assert.match(patch, /for="field"/);
await mkdir('artifacts/local', { recursive: true });
await writeFile('artifacts/local/compose-smoke.json', JSON.stringify({
  ranAt: new Date().toISOString(), readiness, jobId: id, chromium: report.baseline.browserVersion,
  axe: report.baseline.axeVersion, checks: candidate.checks, patchHash: candidate.patchHash, patch
}, null, 2) + '\n');
console.log('The Compose fixture produced an approved label patch.');
