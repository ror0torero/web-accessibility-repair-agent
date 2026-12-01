import type { Action, Edit, Finding, Intent, Route } from './model.ts';
import type { Element, Parsed } from './source.ts';

export interface Plan {
  intent: Intent;
  element: Element;
  edits: Edit[];
  finding: Finding;
}

interface ActionSpec {
  purpose: string;
  risk: string;
  rule: string;
  verification: string;
  transform: (input: {
    source: string; parsed: Parsed; element: Element; reference?: Element; intent: Intent; route: Route;
  }) => Edit[];
}

const byId = (parsed: Parsed, id: string) => parsed.elements.filter(element => element.attrs.get('id') === id);
const safeRef = (element?: Element) => Boolean(element?.text.trim() && !element.attrs.has('aria-hidden')
  && !element.attrs.has('hidden') && element.tag !== 'script' && element.tag !== 'style');
const hasName = (element: Element) => ['aria-label', 'aria-labelledby', 'title'].some(key => element.attrs.has(key));

function attributes(source: string, element: Element, text: string): Edit {
  const selfClosing = source.slice(element.openingEnd - 2, element.openingEnd) === '/>';
  const start = element.openingEnd - (selfClosing ? 2 : 1);
  return { start, end: start, was: '', replacement: text };
}

export const actions: Record<Action, ActionSpec> = {
  'associate-label': {
    purpose: 'Connect an existing visible label to its input.',
    risk: 'Low with a unique owner-declared association.',
    rule: 'label', verification: 'Label association, computed accessible name and label focus.',
    transform: ({ source, parsed, element, reference, intent }) => {
      if (element.tag !== 'input' || ![undefined, 'text', 'email', 'search', 'tel', 'url'].includes(element.attrs.get('type'))
        || hasName(element) || !safeRef(reference) || reference?.tag !== 'label' || reference.attrs.has('for')
        || reference.location.start < element.location.start && reference.location.end > element.location.end) return [];
      return [attributes(source, reference, ' ' + (parsed.tsx ? 'htmlFor' : 'for') + '="' + intent.target + '"')];
    }
  },
  'name-button': {
    purpose: 'Name a button from the owner-identified text on the page.',
    risk: 'Low when the selected text is specific, visible and matches the expected name.',
    rule: 'button-name', verification: 'Exact computed name, reference and keyboard focus.',
    transform: ({ source, element, reference, intent }) => element.tag === 'button' && !hasName(element)
      && safeRef(reference) && intent.name && reference?.text.trim() === intent.name
      ? [attributes(source, element, ' aria-labelledby="' + intent.reference + '"')] : []
  },
  'set-language': {
    purpose: 'Set the page language declared by a workspace owner.',
    risk: 'Low when the workspace declaration reflects the primary page language.',
    rule: 'html-has-lang', verification: 'Exact document language.',
    transform: ({ source, element, route }) => element.tag === 'html' && !element.attrs.has('lang') && route.language
      ? [attributes(source, element, ' lang="' + route.language + '"')] : []
  },
  'native-button': {
    purpose: 'Replace a simple unnamed command with a native button.',
    risk: 'Higher because markup and activation behavior change.',
    rule: 'aria-command-name', verification: 'Role, exact name and one activation each for Enter and Space.',
    transform: ({ source, element, reference, intent }) => {
      if (element.tag !== 'div' || element.text.trim() || element.attrs.get('role') !== 'button'
        || [...element.attrs].some(([key]) => !['id', 'role', 'tabindex'].includes(key))
        || !safeRef(reference) || !intent.name || reference?.text.trim() !== intent.name) return [];
      const original = source.slice(element.location.start, element.location.end);
      if (!/^<div\b[^>]*><\/div>$/.test(original)) return [];
      return [{ start: element.location.start, end: element.location.end, was: original,
        replacement: '<button type="button" id="' + intent.target + '" aria-labelledby="' + intent.reference + '"></button>' }];
    }
  }
};

export function mapAndPlan(source: string, route: Route, parsed: Parsed, findings: Finding[]) {
  const plans: Plan[] = [];
  for (const finding of findings) {
    const isRoot = finding.rule === 'html-has-lang' && finding.target.length === 1 && finding.target[0] === 'html';
    const id = isRoot ? 'document' : finding.elementId;
    const sourceId = id ?? finding.domId;
    const matches = isRoot ? parsed.elements.filter(element => element.tag === 'html') : sourceId ? byId(parsed, sourceId) : [];
    finding.locations = matches.slice(0, 16).map(element => element.location);
    finding.disposition = 'manual';
    finding.nextStep = finding.rule === 'image-alt'
      ? 'Determine whether the image is informative or decorative, then supply its intended alternative.'
      : 'Check the element and confirm the intended semantics before editing.';
    if (!id || matches.length !== 1 || !parsed.supported || !parsed.syntaxOK) {
      if (finding.rule !== 'image-alt') finding.nextStep = 'Find a unique static source element and check its intended behavior.';
      continue;
    }
    const applicable = route.intents.filter(intent => intent.target === id && actions[intent.action].rule === finding.rule);
    if (applicable.length !== 1) continue;
    const [intent] = applicable;
    const refs = intent.reference ? byId(parsed, intent.reference) : [];
    if (intent.reference && refs.length !== 1) {
      finding.locations.push(...refs.slice(0, 15).map(element => element.location));
      finding.nextStep = 'Choose the intended visible reference from the matching source elements.';
      continue;
    }
    const edits = actions[intent.action].transform({ source, parsed, element: matches[0], reference: refs[0], intent, route });
    if (!edits.length) continue;
    finding.disposition = 'candidate';
    delete finding.nextStep;
    plans.push({ intent, element: matches[0], edits, finding });
  }
  return plans;
}

export function applyEdits(source: string, edits: Edit[]) {
  let result = source;
  let ceiling = source.length;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    if (edit.start < 0 || edit.end < edit.start || edit.end > ceiling || source.slice(edit.start, edit.end) !== edit.was) {
      throw new Error('Edit range or original source did not match.');
    }
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
    ceiling = edit.start;
  }
  return result;
}

export function unifiedDiff(file: string, before: string, after: string) {
  const split = (input: string) => input.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const left = split(before);
  const right = split(after);
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start++;
  if (start === left.length && start === right.length) return '';
  let suffix = 0;
  while (suffix < left.length - start && suffix < right.length - start
    && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]) suffix++;
  const contextStart = Math.max(0, start - 3);
  const contextEnd = Math.min(3, suffix);
  const oldCount = left.length - suffix + contextEnd - contextStart;
  const newCount = right.length - suffix + contextEnd - contextStart;
  const render = (prefix: string, line: string) =>
    prefix + line + (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n');
  return [
    'diff --git a/' + file + ' b/' + file + '\n',
    '--- a/' + file + '\n+++ b/' + file + '\n',
    '@@ -' + (oldCount ? contextStart + 1 : contextStart) + ',' + oldCount
      + ' +' + (newCount ? contextStart + 1 : contextStart) + ',' + newCount + ' @@\n',
    ...left.slice(contextStart, start).map(line => render(' ', line)),
    ...left.slice(start, left.length - suffix).map(line => render('-', line)),
    ...right.slice(start, right.length - suffix).map(line => render('+', line)),
    ...left.slice(left.length - suffix, left.length - suffix + contextEnd).map(line => render(' ', line))
  ].join('');
}
