import { words } from './words.js';

const $ = id => document.getElementById(id);
let locale = localStorage.getItem('a11y-lang') === 'hi' ? 'hi' : 'en';
let choices = [], selected, timer, sequence = 0;
const t = key => words[key]?.[locale === 'hi' ? 1 : 0] ?? key;
const say = value => { $('announcement').textContent = value; };
const error = e => say(t(words[e.code] ? e.code : 'generic'));
const base = id => '/api/jobs/' + id;
const element = (tag, value, technical = false) => {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (technical) node.lang = 'en';
  return node;
};
function link(value, href) {
  const node = element('a', value);
  node.href = href;
  return node;
}
function disclosure(title, ...content) {
  const node = element('details');
  node.append(element('summary', title), ...content);
  return node;
}
function button(label, run) {
  const node = element('button', t(label));
  node.type = 'button';
  node.addEventListener('click', async () => {
    node.disabled = true;
    try { await run(); } catch (e) { error(e); } finally { node.disabled = false; }
  });
  return node;
}
async function api(url, method = 'GET', data) {
  const response = await fetch(url, { method, headers: method === 'POST' ? {
    'x-a11y-local': '1', 'idempotency-key': crypto.randomUUID(), 'content-type': 'application/json'
  } : {}, body: data ? JSON.stringify(data) : undefined });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error?.message), { code: payload.error?.code });
  return payload;
}
function staticText() {
  document.documentElement.lang = locale;
  document.title = t('title');
  document.querySelectorAll('[data-text]').forEach(node => { node.textContent = t(node.dataset.text); });
}
function available() { return choices.find(item => item.name === $('workspace').value)?.routes ?? []; }
function populateRoutes(preferred) {
  const routes = available();
  $('route').replaceChildren(...routes.map((entry, index) =>
    new Option(entry.route + ' · ' + t(entry.state) + ' · ' + t(entry.viewport), index)));
  if (routes[Number(preferred)]) $('route').value = preferred;
  if (!routes.length) $('route').append(new Option(t('noRoutes'), ''));
  $('audit').querySelector('button').disabled = !routes.length;
}
async function recent() {
  const jobs = await api('/api/jobs');
  const rows = jobs.map(job => {
    const row = element('li');
    const anchor = link(job.request.route + ' · ' + t(job.state) + ' · ' + new Date(job.createdAt).toLocaleString(locale), '?job=' + job.id);
    if (job.id === selected) anchor.setAttribute('aria-current', 'page');
    row.append(anchor);
    return row;
  });
  $('history').replaceChildren(...(rows.length ? rows : [element('li', t('noHistory'))]));
}
const criteria = { '1.1.1':'non-text-content', '1.3.1':'info-and-relationships', '1.4.3':'contrast-minimum',
  '2.4.4':'link-purpose-in-context', '3.1.1':'language-of-page', '4.1.2':'name-role-value' };
const pre = value => element('pre', value || '—', true);
function findings(values) {
  if (!values.length) return element('p', t('clean'));
  const list = element('ul');
  for (const finding of values) {
    const row = element('li');
    const links = element('p');
    for (const id of finding.wcag) links.append(link('WCAG ' + id, 'https://www.w3.org/TR/WCAG21/#' + criteria[id]), ' ');
    const source = (finding.locations ?? []).map(loc => loc.file + ':' + loc.line).join(', ');
    row.append(element('strong', finding.rule, true), finding.disposition ? ' · ' + t(finding.disposition) : '',
      disclosure(t('evidence'), element('p', finding.summary + ' · ' + (finding.impact ?? '—'), true),
        element('p', [finding.id, finding.target.join(' → '), source].filter(Boolean).join(' · '), true),
        links, pre(finding.html), element('p', finding.nextStep, true)));
    list.append(row);
  }
  return list;
}
function reportPanel(panel, job, report) {
  panel.append(element('p', t(report.planner)), link(t('report'), base(job.id) + '/report?download=1'),
    element('h3', t('findings')), findings(report.baseline.findings),
    disclosure(t('incomplete') + ' (' + report.baseline.incomplete.length + ')', findings(report.baseline.incomplete)),
    disclosure(t('before'), pre(report.baseline.aria)), element('p', t('pendingManual')), element('h3', t('candidates')));
  for (const warning of report.sourceWarnings ?? []) panel.append(element('p', warning, true));
  if (!report.candidates.length) panel.append(element('p', t('empty')));
  for (const candidate of report.candidates) {
    const endpoint = base(job.id) + '/candidates/' + candidate.id;
    const recorded = report.decisions[candidate.id]?.decision;
    const card = element('article');
    const checks = element('ul');
    for (const check of candidate.checks) {
      const item = element('li', t(check.passed ? 'pass' : 'fail') + ' · ');
      item.append(element('span', check.name + ' · ' + check.evidence, true));
      checks.append(item);
    }
    card.append(element('h4', candidate.action, true), element('p', t(recorded ?? candidate.status)),
      disclosure(t('diff'), pre(candidate.patch)), disclosure(t('checks'), checks));
    if (candidate.changed) card.append(disclosure(t('after'), pre(candidate.changed.aria)),
      disclosure(t('changed'), findings(candidate.changed.findings)),
      disclosure(t('newFindings') + ' (' + candidate.added.length + ')', findings(candidate.added)));
    const actions = element('div');
    actions.className = 'actions';
    if (recorded === 'approved') actions.append(link(t('export'), endpoint + '/patch'));
    if (!recorded) {
      const decide = decision => async () => {
        try { await api(endpoint + '/decision', 'POST', { decision, patchHash: candidate.patchHash }); }
        catch (e) { if (e.code === 'stale_workspace') await open(job.id); throw e; }
        await open(job.id);
        say(t(decision));
        $('evidence-title').focus();
      };
      if (candidate.status === 'verified') actions.append(button('approve', decide('approved')));
      actions.append(button('reject', decide('rejected')));
    }
    card.append(actions);
    panel.append(card);
  }
}
async function open(id, previous) {
  selected = id;
  clearTimeout(timer);
  const active = ++sequence;
  const job = await api(base(id));
  if (active !== sequence) return;
  if (job.state !== previous) say(t(job.state));
  const panel = $('review');
  if (job.state !== previous) panel.replaceChildren(element('p', job.request.route + ' · ' + t(job.state)));
  if (job.state === 'completed') {
    const report = await api(base(id) + '/report');
    if (active !== sequence) return;
    reportPanel(panel, job, report);
  } else if (job.state === 'queued' || job.state === 'running') {
    if (job.state !== previous) panel.append(button('cancel', async () => {
      await api(base(id) + '/cancel', 'POST'); await open(id);
    }));
    timer = setTimeout(() => open(id, job.state).catch(error), 1000);
  } else if (job.state === 'failed') {
    panel.append(element('p', t(words[job.error] ? job.error : 'generic')), button('replay', async () => {
      const result = await api(base(id) + '/replay', 'POST'); location.search = '?job=' + result.job.id;
    }));
  }
  if (job.state !== previous) {
    for (const attempt of job.attempts) {
      const trace = element('ol');
      for (const step of attempt.steps) trace.append(element('li', step.stage + ' · ' + step.outcome + ' · ' + step.ms + ' ms · ' + step.input, true));
      panel.append(disclosure(t('trace') + ' ' + attempt.n, trace));
    }
    await recent();
  }
}
$('audit').addEventListener('submit', async event => {
  event.preventDefault();
  const entry = available()[Number($('route').value)];
  if (!entry) return;
  const submit = event.submitter;
  submit.disabled = true;
  try {
    const result = await api('/api/jobs', 'POST', { workspace: $('workspace').value, ...entry, planner: $('planner').value });
    window.history.replaceState({}, '', '?job=' + result.job.id);
    await open(result.job.id);
  } catch (e) { error(e); } finally { submit.disabled = false; }
});
$('workspace').addEventListener('change', () => populateRoutes());
$('refresh').addEventListener('click', () => recent().catch(error));
$('language').value = locale;
$('language').addEventListener('change', () => {
  locale = $('language').value;
  localStorage.setItem('a11y-lang', locale);
  staticText();
  populateRoutes($('route').value);
  (selected ? open(selected) : recent()).catch(error);
});
staticText();
try {
  choices = await api('/api/workspaces');
  $('workspace').replaceChildren(...choices.map(item => new Option(item.name, item.name)));
  populateRoutes();
  const id = new URL(location.href).searchParams.get('job');
  if (id && /^[a-f0-9-]{36}$/.test(id)) await open(id);
  else await recent();
} catch (e) { error(e); }
