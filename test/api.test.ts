import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { request } from '../src/client.ts';
import { serve } from '../src/server.ts';
import { Store } from '../src/store.ts';
import { snapshot } from '../src/workspace.ts';
import { candidateId, evidence, example, query, temp } from './helpers.ts';

test('loopback API rejects a foreign origin and expires a synthetic approval after an edit', async () => {
  const dir = await temp();
  const project = path.join(dir.root, 'workspace');
  await example(project);
  const workspaces = new Map([['example', project]]);
  try {
    const app = await serve({ port: 0, data: dir.root, workspaces, noWorker: true });
    try {
      const send = (origin?: string) => request<{ job: { id: string } }>(app.url, '/api/jobs', {
        method: 'POST', body: JSON.stringify(query), headers: { 'idempotency-key': 'api-idem-key', ...(origin ? { origin } : {}) }
      });
      await assert.rejects(send('https://example.invalid'), { status: 403 });
      const { job } = await send();
      assert.equal((await send()).job.id, job.id);
      const store = new Store(dir.db);
      const lease = store.claim()!;
      const report = evidence(lease, (await snapshot(workspaces, query)).hash);
      try { store.publish(lease, report); } finally { store.close(); }
      const route = '/api/jobs/' + job.id + '/candidates/' + candidateId;
      await assert.rejects(request(app.url, route + '/patch'), { status: 409 });
      await request(app.url, route + '/decision', { method: 'POST',
        body: JSON.stringify({ decision: 'approved', patchHash: report.candidates[0].patchHash }) });
      assert.equal(await request(app.url, route + '/patch'), report.candidates[0].patch);
      await writeFile(path.join(project, 'index.html'), '<title>New baseline</title>');
      await assert.rejects(request(app.url, route + '/patch'), { status: 409 });
      const stored = await request<{ decisions: Record<string, { decision: string }> }>(app.url, '/api/jobs/' + job.id + '/report');
      assert.equal(stored.decisions[candidateId].decision, 'stale');
    } finally { await app.close(); }
  } finally { await dir.clean(); }
});
