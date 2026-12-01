import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inBrowser, protectedElements, scan, verifyTarget } from './browser.ts';
import { AppError, limits } from './model.ts';
import type { Candidate, Check, JobRequest, Report, Stage, Step } from './model.ts';
import { select } from './planner.ts';
import type { Provider } from './planner.ts';
import { applyEdits, mapAndPlan, unifiedDiff } from './repairs.ts';
import { parseSource } from './source.ts';
import { sha, snapshot } from './workspace.ts';

export class StageFailure extends Error {
  steps: Step[];
  reason: unknown;

  constructor(reason: unknown, steps: Step[]) {
    super('Audit stage failed.');
    this.reason = reason;
    this.steps = steps;
  }
}

export async function runAudit(input: {
  jobId: string; attempt: number; request: JobRequest; workspaces: Map<string, string>; staging: string;
  createdAt?: string; provider?: Provider; signal?: AbortSignal; onStep?: (step: Step) => void;
}): Promise<Report> {
  const signal = AbortSignal.any([AbortSignal.timeout(limits.jobMs), ...(input.signal ? [input.signal] : [])]);
  const steps: Step[] = [];
  async function step<T>(stage: Stage, detail: string, fn: () => Promise<T> | T): Promise<T> {
    const started = performance.now();
    let outcome = 'completed';
    try {
      signal.throwIfAborted();
      const value = await fn();
      signal.throwIfAborted();
      return value;
    } catch (error) {
      outcome = error instanceof AppError ? error.code : signal.aborted ? 'interrupted' : 'failed';
      throw error;
    } finally {
      const entry = { stage, input: detail, outcome, ms: Math.round(performance.now() - started) };
      steps.push(entry);
      input.onStep?.(entry);
    }
  }

  try {
    const planInput = await step('inspect', input.request.workspace + input.request.route, async () => {
      const base = await snapshot(input.workspaces, input.request);
      return { ...base, parsed: parseSource(base.source, base.route.file) };
    });
    const { route, source, parsed, hash } = planInput;
    const baseline = await step('audit', route.route + ' ' + route.state, () =>
      inBrowser(parsed.html, route, async (page, version, errors) => ({
        scan: await scan(page, version, errors, route), protected: await protectedElements(page)
      }), signal));
    const plans = await step('map', baseline.scan.findings.length + ' findings', () =>
      mapAndPlan(source, route, parsed, baseline.scan.findings));
    const selection = await step('plan', plans.length + ' registry proposals', () =>
      select(plans.map(plan => ({ id: plan.finding.id, action: plan.intent.action, rule: plan.finding.rule })),
        input.request.planner === 'optional', input.provider, signal));
    const candidates: Candidate[] = [];
    for (const [index, plan] of plans.entries()) {
      if (selection.indexes.includes(index)) continue;
      plan.finding.disposition = 'manual';
      plan.finding.nextStep = 'Review the candidate excluded by the planner or proposal budget.';
    }
    for (const index of selection.indexes) {
      const plan = plans[index];
      const staged = await step('stage', plan.intent.action + ' ' + plan.finding.id, async () => {
        if ((await snapshot(input.workspaces, input.request)).hash !== hash) {
          throw new AppError('stale_workspace', 'Baseline changed before staging.', 409);
        }
        const changed = applyEdits(source, plan.edits);
        const root = await mkdtemp(path.join(input.staging, 'candidate-'));
        try {
          const file = path.join(root, route.file);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, changed, { flag: 'wx' });
          const copy = await readFile(file, 'utf8');
          return { parsed: parseSource(copy, route.file), patch: unifiedDiff(route.file, source, copy) };
        } finally { await rm(root, { recursive: true, force: true }); }
      });
      const id = sha(input.jobId + ':' + input.attempt + ':' + plan.finding.id).slice(0, 24);
      const candidate: Candidate = { id, action: plan.intent.action, findingId: plan.finding.id, file: route.file, patch: staged.patch,
        patchHash: sha(staged.patch), planner: selection.kind, status: 'blocked', changed: null, checks: [], added: [] };
      try {
        await step('verify', candidate.id, async () => {
          candidate.checks.push({ name: 'source-syntax', passed: staged.parsed.syntaxOK && staged.parsed.supported,
            evidence: 'The staged source parses within the supported source contract.' });
          if (!candidate.checks[0].passed) return;
          await inBrowser(staged.parsed.html, route, async (page, version, errors) => {
            const changed = await scan(page, version, errors, route);
            candidate.changed = changed;
            candidate.added = changed.findings.filter(finding => !baseline.scan.findings.some(before => before.id === finding.id));
            const checks: Check[] = [
              { name: 'scan-parity', passed: changed.axeVersion === baseline.scan.axeVersion && changed.browserVersion === baseline.scan.browserVersion,
                evidence: changed.browserVersion + ' / axe ' + changed.axeVersion },
              { name: 'target-cleared', passed: !changed.findings.some(finding => finding.id === plan.finding.id),
                evidence: plan.finding.rule + ' at ' + (plan.finding.elementId ?? 'document') },
              { name: 'no-new-violations', passed: candidate.added.length === 0, evidence: candidate.added.length + ' new axe violations.' },
              { name: 'protected-elements', passed: JSON.stringify(await protectedElements(page)) === JSON.stringify(baseline.protected),
                evidence: 'Declared elements retain visibility, text, disabled state and tab order membership.' },
              { name: 'browser-errors', passed: !errors.length && !baseline.scan.runtimeErrors.length,
                evidence: errors.length + ' candidate and ' + baseline.scan.runtimeErrors.length + ' baseline browser errors.' }
            ];
            candidate.checks.push(...checks, await verifyTarget(page, plan, route));
          }, signal);
        });
      } catch (error) {
        signal.throwIfAborted();
        candidate.checks.push({ name: 'verification-executed', passed: false,
          evidence: error instanceof AppError ? error.message : 'The candidate browser or assertion could not complete.' });
      }
      if (candidate.checks.every(check => check.passed)) candidate.status = 'verified';
      candidates.push(candidate);
    }
    await step('review', candidates.length + ' candidate outcomes', () => undefined);
    return { schema: 1, jobId: input.jobId, attempt: input.attempt, request: input.request,
      createdAt: input.createdAt ?? new Date().toISOString(), baselineHash: hash, baseline: baseline.scan, candidates, steps,
      planner: selection.kind, plannerNote: selection.note, manualEvidence: [], sourceWarnings: [
        ...(!parsed.supported ? ['Some TSX constructs were omitted from the static projection. Review all findings manually.'] : []),
        ...(!parsed.syntaxOK ? ['The source parser reported diagnostics. Repair generation is disabled.'] : [])
      ] };
  } catch (error) {
    throw new StageFailure(error, steps);
  }
}
