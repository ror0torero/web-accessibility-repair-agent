import assert from 'node:assert/strict';
import { launchBrowser } from './browser.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from './client.ts';
import { disposable, runFixture } from './local-fixtures.ts';
import type { Report } from './model.ts';
import { serve } from './server.ts';

const workspaces = new Map([['fixtures', fileURLToPath(new URL('../fixtures/demo', import.meta.url))]]);
const output = path.resolve(process.env.A11Y_ARTIFACTS ?? 'artifacts/local/demo');
await mkdir(output, { recursive: true });
const { app, data, clean } = await disposable(workspaces);
const captured: Report[] = [];
const record: Record<string, string> = {};
try {
  try {
    for (const route of ['/label', '/ambiguous', '/blocked']) {
      const { report } = await runFixture(app.url, { workspace: 'fixtures', route, state: 'default', viewport: 'desktop' });
      captured.push(report);
      record[route] = report.jobId;
    }
    const [success, ambiguous, blocked] = captured;
    const fix = success.candidates.find(candidate => candidate.status === 'verified');
    assert.ok(fix);
    assert.ok(ambiguous.baseline.findings.some(finding => finding.disposition === 'manual'));
    assert.equal(ambiguous.candidates.length, 0);
    const failure = blocked.candidates.find(candidate => candidate.status === 'blocked');
    assert.ok(failure);
    assert.ok(failure.checks.some(check => check.name === 'target-cleared' && check.passed));
    assert.ok(failure.checks.some(check => check.name === 'protected-elements' && !check.passed));
    const review = (report: Report, id: string) => '/api/jobs/' + report.jobId + '/candidates/' + id + '/decision';
    const decide = (url: string, decision: string, patchHash: string) => request(app.url, url, {
      method: 'POST', body: JSON.stringify({ decision, patchHash })
    });
    await decide(review(success, fix.id), 'approved', fix.patchHash);
    await assert.rejects(decide(review(blocked, failure.id), 'approved', failure.patchHash), { status: 409 });
    await decide(review(blocked, failure.id), 'rejected', failure.patchHash);
    const patch = await request<string>(app.url, '/api/jobs/' + success.jobId + '/candidates/' + fix.id + '/patch');
    await writeFile(path.join(output, 'approved.diff'), patch);
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 920 } });
      for (const [name, id] of Object.entries(record)) {
        await page.goto(app.url + '?job=' + id);
        await page.getByRole('link', { name: 'Download report' }).waitFor();
        await page.screenshot({ path: path.join(output, name.slice(1) + '.png'), fullPage: true });
      }
    } finally { await browser.close(); }
  } finally { await app.close(); }
  const reopened = await serve({ port: 0, data, workspaces, noWorker: true });
  try {
    for (const report of captured) {
      const saved = await request<Report>(reopened.url, '/api/jobs/' + report.jobId + '/report');
      assert.equal(saved.baselineHash, report.baselineHash);
      await writeFile(path.join(output, report.request.route.slice(1) + '.json'), JSON.stringify(saved, null, 2));
    }
  } finally { await reopened.close(); }
  await writeFile(path.join(output, 'run.json'), JSON.stringify({ success: true, jobs: record,
    reopenedWithoutWorker: true, verifiedDiffExported: true, blockedApprovalRejected: true }, null, 2));
  console.log('Demo evidence written to ' + output);
} finally { await clean(); }
