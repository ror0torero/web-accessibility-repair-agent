import axe from 'axe-core';
import { chromium } from 'playwright';
import type { Browser, Page } from 'playwright';
import { AppError, limits } from './model.ts';
import type { Check, Finding, Route, Scan } from './model.ts';
import type { Plan } from './repairs.ts';
import { sha } from './workspace.ts';

const origin = 'http://127.0.0.1:49152';
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

export function launchBrowser() {
  return chromium.launch({ timeout: 9_000,
    chromiumSandbox: process.env.A11Y_TRUSTED_CONTAINER !== '1' && process.env.A11Y_FIRST_PARTY_FIXTURES !== '1' });
}
const wcag: Record<string, string[]> = {
  label: ['1.3.1', '4.1.2'], 'button-name': ['4.1.2'], 'aria-command-name': ['4.1.2'],
  'html-has-lang': ['3.1.1'], 'image-alt': ['1.1.1'], 'color-contrast': ['1.4.3'],
  'link-name': ['2.4.4', '4.1.2'], 'html-lang-valid': ['3.1.1']
};

export async function inBrowser<T>(
  html: string, route: Route, fn: (page: Page, version: string, errors: string[]) => Promise<T>, signal?: AbortSignal
): Promise<T> {
  const deadline = AbortSignal.any([AbortSignal.timeout(limits.scanMs), ...(signal ? [signal] : [])]);
  deadline.throwIfAborted();
  let browser: Browser | undefined;
  const close = () => { void browser?.close().catch(() => {}); };
  deadline.addEventListener('abort', close, { once: true });
  try {
    browser = await launchBrowser();
    deadline.throwIfAborted();
    const context = await browser.newContext({
      viewport: route.viewport === 'narrow' ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      locale: 'en-US', serviceWorkers: 'block', acceptDownloads: false
    });
    context.setDefaultTimeout(2_500);
    const url = origin + route.route;
    let served = false;
    await context.route('**/*', async intercepted => {
      const req = intercepted.request();
      if (!served && req.url() === url && req.isNavigationRequest() && req.method() === 'GET') {
        served = true;
        await intercepted.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html,
          headers: { 'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-src 'none'" } });
      } else await intercepted.abort();
    });
    await context.routeWebSocket('**/*', ws => ws.close());
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => { if (errors.length < 12) errors.push(error.message.slice(0, 400)); });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    if (route.state === 'details-open') {
      const summary = page.locator('details[data-audit-state] > summary');
      await summary.click();
      if (!(await summary.evaluate(node => (node.parentElement as HTMLDetailsElement).open))) {
        throw new AppError('state_failed', 'The declared details state could not be opened.', 422);
      }
    }
    return await fn(page, browser.version(), errors);
  } finally {
    deadline.removeEventListener('abort', close);
    await browser?.close().catch(() => {});
  }
}

export async function scan(page: Page, version: string, errors: string[], route: Route): Promise<Scan> {
  await page.evaluate(axe.source);
  const result = await page.evaluate(async tags => {
    const instance = (globalThis as typeof globalThis & { axe: typeof axe }).axe;
    const data = await instance.run({ runOnly: { type: 'tag', values: tags }, resultTypes: ['violations', 'incomplete'] });
    const trim = (rules: typeof data.violations) => rules.map(rule => ({
      id: rule.id, impact: rule.impact ?? null, help: rule.help,
      nodes: rule.nodes.map(node => {
        const selectors = node.target.map(part => Array.isArray(part) ? part.join(' > ') : part);
        let element: Element | null = null;
        try { if (selectors.length === 1) element = document.querySelector(selectors[0]); } catch { /* complex selector */ }
        const candidate = element?.id || null;
        const id = candidate && document.querySelectorAll('#' + CSS.escape(candidate)).length === 1 ? candidate : null;
        return { selectors: selectors.map(s => s.slice(0, 220)), html: node.html.slice(0, 280), id, domId: candidate?.slice(0, 80) ?? null };
      })
    }));
    return { version: data.testEngine.version, violations: trim(data.violations), incomplete: trim(data.incomplete) };
  }, axeTags);
  const pack = (rules: typeof result.violations): Finding[] => {
    if (rules.reduce((count, rule) => count + rule.nodes.length, 0) > 60) {
      throw new AppError('finding_limit', 'This page exceeded the findings budget.', 422);
    }
    return rules.flatMap(rule => rule.nodes.map(node => ({
      id: sha(JSON.stringify([route.route, route.state, route.viewport, rule.id, node.id ?? node.selectors])).slice(0, 24),
      rule: rule.id, impact: rule.impact, summary: rule.help, target: node.selectors, html: node.html,
      elementId: node.id, domId: node.domId, wcag: wcag[rule.id] ?? []
    })));
  };
  return { route: route.route, state: route.state, viewport: route.viewport, axeVersion: result.version, browserVersion: version,
    findings: pack(result.violations), incomplete: pack(result.incomplete),
    aria: (await page.locator('body').ariaSnapshot({ timeout: 2_000 })).slice(0, 4_000), runtimeErrors: [...errors] };
}

export async function protectedElements(page: Page) {
  return page.locator('[data-preserve]').evaluateAll(nodes => {
    if (nodes.length > 20) throw new Error('Regression sentinel budget exceeded.');
    return nodes.map(node => ({
      id: node.id, text: (node.textContent ?? '').trim().slice(0, 120),
      visible: node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible',
      disabled: node.matches(':disabled'), tabIndex: (node as HTMLElement).tabIndex
    }));
  });
}

export async function verifyTarget(page: Page, plan: Plan, route: Route): Promise<Check> {
  const { intent } = plan;
  const check = (passed: boolean, evidence: string): Check => ({ name: 'target-behavior', passed, evidence });
  if (intent.action === 'set-language') {
    const observed = await page.locator('html').getAttribute('lang');
    return check(observed === route.language, 'Document language: ' + (observed ?? 'missing'));
  }
  const target = page.locator('[id=' + JSON.stringify(intent.target) + ']');
  const reference = page.locator('[id=' + JSON.stringify(intent.reference ?? '') + ']');
  if (await target.count() !== 1 || await reference.count() !== 1 || !(await reference.isVisible()) || !(await target.isVisible())) {
    return check(false, 'Target and visible reference must each match once.');
  }
  if (intent.action === 'associate-label') {
    const name = (await reference.innerText()).replace(/\s+/g, ' ').trim();
    const linked = await reference.evaluate(node => (node as HTMLLabelElement).control?.id);
    await reference.click();
    const focused = await target.evaluate(node => node === document.activeElement);
    const labelMatchesTarget = await target.and(page.getByLabel(name, { exact: true })).count() === 1;
    const role = await target.getAttribute('type') === 'search' ? 'searchbox' : 'textbox';
    const computed = await target.and(page.getByRole(role, { name, exact: true })).count() === 1;
    return check(Boolean(name && linked === intent.target && focused && labelMatchesTarget && computed),
      'Visible label: ' + name + '. Label click focuses input: ' + focused);
  }
  const name = intent.name ?? '';
  const match = page.getByRole('button', { name, exact: true });
  const referenceId = await target.getAttribute('aria-labelledby');
  if (await match.count() !== 1 || await match.getAttribute('id') !== intent.target || referenceId !== intent.reference
    || await target.evaluate(node => (node as HTMLElement).tabIndex) < 0) return check(false, 'Expected a unique keyboard-reachable button named ' + name + '.');
  if (intent.action === 'name-button') return check(true, 'Computed name: ' + name + '. The button participates in tab order.');
  await target.evaluate(node => {
    node.addEventListener('click', event => {
      event.preventDefault();
      node.setAttribute('data-audit-click-count', String(Number(node.getAttribute('data-audit-click-count')) + 1));
    });
  });
  await target.press('Enter');
  const enter = await target.getAttribute('data-audit-click-count');
  await target.press('Space');
  const space = await target.getAttribute('data-audit-click-count');
  return check(enter === '1' && space === '2', 'Native activations after Enter and Space: ' + enter + ', ' + space);
}
