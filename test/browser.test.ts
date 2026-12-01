import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import axe from 'axe-core';
import { launchBrowser } from '../src/browser.ts';
import { request } from '../src/client.ts';
import { disposable, runFixture } from '../src/local-fixtures.ts';
import type { Report } from '../src/model.ts';
import { temp } from './helpers.ts';

const root = fileURLToPath(new URL('../fixtures/demo', import.meta.url));
const workspaces = new Map([['fixtures', root]]);

test('a real Chromium-verified approval cannot be exported after the source changes', { timeout: 30_000 }, async () => {
  const workspace = await temp();
  const source = path.join(workspace.root, 'label.html');
  try {
    await copyFile(path.join(root, 'label.html'), source);
    await writeFile(path.join(workspace.root, '.a11y-agent.json'), JSON.stringify({ routes: [{
      route: '/label', file: 'label.html', intents: [{ action: 'associate-label', target: 'field', reference: 'caption' }]
    }] }));
    const { app, clean } = await disposable(new Map([['sample', workspace.root]]));
    try {
      const { report } = await runFixture(app.url, { workspace: 'sample', route: '/label', state: 'default', viewport: 'desktop' });
      const candidate = report.candidates[0];
      assert.equal(candidate?.status, 'verified');
      const job = '/api/jobs/' + report.jobId;
      const review = job + '/candidates/' + candidate.id;
      await request(app.url, review + '/decision', { method: 'POST',
        body: JSON.stringify({ decision: 'approved', patchHash: candidate.patchHash }) });
      assert.match(await request<string>(app.url, review + '/patch'), /for="field"/);
      await writeFile(source, (await readFile(source, 'utf8')).replace('Email address', 'Work email'));
      await assert.rejects(request(app.url, review + '/patch'), { status: 409 });
      const saved = await request<Report & { decisions: Record<string, { decision: string }> }>(app.url, job + '/report');
      assert.equal(saved.decisions[candidate.id].decision, 'stale');
    } finally { await app.close(); await clean(); }
  } finally { await workspace.clean(); }
});

test('Chromium verifies four families and routes ambiguity and regressions for review', { timeout: 150_000 }, async () => {
  const { app, clean } = await disposable(workspaces);
  try {
    const cases = [
      ['/label', 'default', 'associate-label'], ['/language', 'default', 'set-language'],
      ['/native', 'default', 'native-button'], ['/name', 'default', 'name-button'], ['/details', 'details-open', 'associate-label'],
      ['/ambiguous', 'default', 'manual'], ['/blocked', 'default', 'blocked']
    ] as const;
    for (const [route, state, expected] of cases) {
      const { report } = await runFixture(app.url, { workspace: 'fixtures', route, state, viewport: 'desktop' });
      if (expected === 'manual') {
        assert.equal(report.candidates.length, 0);
        assert.ok(report.baseline.findings.some(f => f.disposition === 'manual'));
      } else if (expected === 'blocked') {
        assert.equal(report.candidates[0]?.status, 'blocked');
        assert.ok(report.candidates[0]?.checks.some(c => c.name === 'target-cleared' && c.passed));
        assert.ok(report.candidates[0]?.checks.some(c => c.name === 'protected-elements' && !c.passed));
      } else assert.ok(report.candidates.some(c => c.action === expected && c.status === 'verified'), route);
    }
  } finally { await app.close(); await clean(); }
});

test('dashboard renders English and Hindi, supports Tab and reflows at narrow width', { timeout: 80_000 }, async () => {
  const { app, clean } = await disposable(workspaces);
  try {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.goto(app.url);
      await page.getByRole('combobox', { name: 'Workspace' }).locator('option').first().waitFor({ state: 'attached' });
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Skip to main content');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'language');
      const findings = async () => {
        await page.evaluate(axe.source);
        return page.evaluate(async () => {
          const engine = (globalThis as typeof globalThis & { axe: typeof axe }).axe;
          return (await engine.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(v => v.id);
        });
      };
      assert.deepEqual(await findings(), []);
      await page.selectOption('#language', 'hi');
      assert.equal(await page.locator('html').getAttribute('lang'), 'hi');
      assert.deepEqual(await findings(), []);
      const { report } = await runFixture(app.url, { workspace: 'fixtures', route: '/label', state: 'default', viewport: 'desktop' });
      await page.goto(app.url + '?job=' + report.jobId);
      await page.getByRole('link', { name: 'रिपोर्ट डाउनलोड करें' }).waitFor();
      assert.deepEqual(await findings(), []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      const out = path.resolve('artifacts/local/browser-tests');
      await mkdir(out, { recursive: true });
      await page.screenshot({ path: path.join(out, 'review-hi-narrow.png'), fullPage: true });
    } finally { await browser.close(); }
  } finally { await app.close(); await clean(); }
});
