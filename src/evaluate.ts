import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { disposable, runFixture } from './local-fixtures.ts';
import { limits } from './model.ts';
import type { Action, Report, Route } from './model.ts';
import { sha } from './workspace.ts';

interface Case {
  id: string;
  split: 'development' | 'evaluation';
  route: Route;
  expected: { disposition: 'verified' | 'blocked' | 'manual' | 'clean'; findings: string[]; action?: Action; failingCheck?: string };
}
interface Result {
  specimen: Case; report?: Report; elapsedMs: number; error?: string;
}
const root = fileURLToPath(new URL('../fixtures/', import.meta.url));
const corpusBytes = await readFile(path.join(root, 'corpus.json'), 'utf8');
const corpus = JSON.parse(corpusBytes) as { version: string; cases: Case[] };
const out = path.resolve(process.env.A11Y_ARTIFACTS ?? 'artifacts/local/benchmark');
const workspaces = new Map(corpus.cases.map(c => [c.id, path.join(root, 'bench', c.id)]));
const results: Result[] = [];
const { app, clean } = await disposable(workspaces);
try {
  for (const specimen of corpus.cases) {
    const started = performance.now();
    const { route, state, viewport } = specimen.route;
    try {
      const { report, elapsedMs } = await runFixture(app.url, { workspace: specimen.id, route, state, viewport });
      results.push({ specimen, report, elapsedMs });
    } catch (error) {
      results.push({ specimen, elapsedMs: Math.round(performance.now() - started),
        error: error instanceof Error ? error.message : 'Audit failed.' });
    }
  }
} finally { await app.close(); await clean(); }

const percentile = (values: number[], q: number) => values.length
  ? [...values].sort((a, b) => a - b)[Math.ceil(q * values.length) - 1] : null;
const ratio = (n: number, d: number) => ({ n, d, percent: d ? Math.round(n / d * 10000) / 100 : null });
const candidates = (result: Result) => result.report?.candidates ?? [];
const verified = (result: Result) => candidates(result).filter(candidate => candidate.status === 'verified');
const countFindings = (rows: Result[]) => {
  let tp = 0, fp = 0, fn = 0;
  for (const result of rows) {
    if (!result.report) continue;
    const remaining = result.specimen.expected.findings.slice();
    for (const finding of result.report.baseline.findings) {
      const index = remaining.indexOf(finding.rule);
      if (index < 0) fp++;
      else { tp++; remaining.splice(index, 1); }
    }
    fn += remaining.length;
  }
  return { tp, fp, fn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) };
};
function summary(rows: Result[]) {
  const repairable = rows.filter(row => row.specimen.expected.disposition === 'verified');
  const eligible = rows.filter(row => ['verified', 'blocked'].includes(row.specimen.expected.disposition));
  const manual = rows.filter(row => row.specimen.expected.disposition === 'manual');
  const proposals = rows.flatMap(candidates);
  const valid = rows.filter(row => row.report);
  const scannerTimes = valid.map(row => row.report!.steps.filter(step => ['inspect', 'audit'].includes(step.stage)).reduce((n, s) => n + s.ms, 0));
  const ms = rows.map(row => row.elapsedMs);
  return {
    cases: rows.length, completed: valid.length, failed: rows.length - valid.length,
    timeouts: rows.filter(row => row.error?.includes('timeout') || candidates(row).some(c => c.checks.some(check => check.name === 'verification-executed' && !check.passed && /time.*out/i.test(check.evidence)))).length,
    scannerOnly: { ...countFindings(rows), verified: ratio(0, eligible.length),
      stageMs: { p50: percentile(scannerTimes, .50), p95: percentile(scannerTimes, .95) } },
    deterministic: {
      verifiedOnEligible: ratio(eligible.filter(row => verified(row).some(c => c.action === row.specimen.expected.action)).length, eligible.length),
      verifiedOnRepairable: ratio(repairable.filter(row => verified(row).some(c => c.action === row.specimen.expected.action)).length, repairable.length),
      verificationPass: ratio(proposals.filter(c => c.status === 'verified').length, proposals.length),
      manualReviewRate: ratio(valid.filter(row => row.report?.baseline.findings.some(finding => finding.disposition === 'manual')).length, valid.length),
      manualCorrect: ratio(manual.filter(row => !candidates(row).length && row.report?.baseline.findings.some(finding => finding.disposition === 'manual')).length, manual.length),
      candidateNewViolations: proposals.map(c => ({ candidate: c.id, count: c.added.length })),
      candidateRegressionFailures: proposals.filter(c => c.checks.some(check => !check.passed && ['target-behavior', 'protected-elements', 'browser-errors'].includes(check.name))).map(c => c.id),
      endToEndMs: { p50: percentile(ms, .50), p95: percentile(ms, .95) }
    }
  };
}
const evaluation = results.filter(row => row.specimen.split === 'evaluation');
const families: Action[] = ['associate-label', 'name-button', 'set-language', 'native-button'];
const familyCoverage = Object.fromEntries(families.map(action => [action, evaluation.filter(row =>
  row.specimen.expected.action === action && row.specimen.expected.disposition === 'verified' && verified(row).some(c => c.action === action)).length]));
const gates = {
  completeWithoutKey: results.every(row => row.report?.planner === 'deterministic'),
  manualNoSilentRepair: results.filter(row => row.specimen.expected.disposition === 'manual')
    .every(row => row.report?.baseline.findings.some(finding => finding.disposition === 'manual') && !verified(row).length),
  mandatoryVerification: results.every(row => verified(row).every(c => c.checks.length >= 7 && c.checks.every(check => check.passed))),
  noSeriousNewViolations: results.every(row => verified(row).every(c => !c.added.some(f => f.impact === 'serious' || f.impact === 'critical'))),
  heldOutFamilies: Object.values(familyCoverage).every(n => n > 0),
  cleanControls: results.filter(row => row.specimen.expected.disposition === 'clean')
    .every(row => row.report?.baseline.findings.length === 0 && !candidates(row).length),
  blockedControls: results.filter(row => row.specimen.expected.disposition === 'blocked')
    .every(row => !verified(row).length && candidates(row).some(c => c.checks.some(check => check.name === 'target-cleared' && check.passed)
      && c.checks.some(check => check.name === row.specimen.expected.failingCheck && !check.passed)))
};
let commit: string | null = null;
try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* Exported tree. */ }
const first = results.find(row => row.report)?.report;
const payload = {
  runDate: new Date().toISOString(), commit, fixtureVersion: corpus.version, corpusSha256: sha(corpusBytes),
  browser: first?.baseline.browserVersion ?? null, axe: first?.baseline.axeVersion ?? null,
  configuration: { workers: 1, browserPerScan: 1, limits, operatorApproved: false },
  hardware: { os: process.platform, release: os.release(), arch: os.arch(), cpu: os.cpus()[0]?.model,
    logicalCpus: os.availableParallelism(), memoryBytes: os.totalmem(), node: process.version },
  development: summary(results.filter(row => row.specimen.split === 'development')), evaluation: summary(evaluation),
  familyCoverage, gates, optionalPlanner: { executed: false, modelCalls: 0, tokens: null, cost: null }, rows: results
};
const md = [
  '# Deterministic fixture benchmark', '', 'Run ' + payload.runDate + ' on ' + (commit ?? 'an exported tree') + '.',
  'Chromium ' + (payload.browser ?? 'unavailable') + ', axe ' + (payload.axe ?? 'unavailable') + '.',
  '', '| Split | Completed | Detection precision | Detection recall | Verified / eligible | Passed / proposed | Manual correct | p50 / p95 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...Object.entries({ development: payload.development, evaluation: payload.evaluation }).map(([name, m]) => {
    const f = (r: { n: number; d: number }) => r.n + '/' + r.d;
    return '| ' + [name, m.completed + '/' + m.cases, f(m.scannerOnly.precision), f(m.scannerOnly.recall),
      f(m.deterministic.verifiedOnEligible), f(m.deterministic.verificationPass), f(m.deterministic.manualCorrect),
      m.deterministic.endToEndMs.p50 + ' / ' + m.deterministic.endToEndMs.p95 + ' ms'].join(' | ') + ' |';
  }),
  '', 'Scanner-only detection reuses the matched baseline scan. Detection excludes failed scans and uses rule-instance counts. Scanner-only produces zero patches.',
  'The results are synthetic fixture evidence. The optional live planner was not executed.', '',
  '## Gates', '', ...Object.entries(gates).map(([gate, pass]) => '- ' + gate + ' — ' + (pass ? 'pass' : 'fail')), '',
  'Case evidence, failures, target checks and hardware are in benchmark.json.'
].join('\n');
await mkdir(out, { recursive: true });
await writeFile(path.join(out, 'benchmark.json'), JSON.stringify(payload, null, 2) + '\n');
await writeFile(path.join(out, 'benchmark.md'), md + '\n');
console.log(md);
if (!Object.values(gates).every(Boolean)) process.exitCode = 1;
