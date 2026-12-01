import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request, waitForJob } from '../src/client.ts';

const base = 'http://127.0.0.1:4317';
assert.equal((await request(base, '/ready')).ready, true);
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
assert.match(await request(base, route + '/patch'), /for="field"/);
console.log('The Compose fixture produced an approved label patch.');
