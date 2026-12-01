import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../fixtures/', import.meta.url));
const cases = [];
const document = (body, { lang = 'en', style = '' } = {}) => [
  '<!doctype html>', '<html' + (lang ? ' lang="' + lang + '"' : '') + '>', '<head>',
  '<meta charset="utf-8">', '<title>Accessibility fixture</title>', style ? '<style>' + style + '</style>' : '',
  '</head>', '<body>', '<main>', '<h1>Accessibility fixture</h1>', body, '</main>', '</body>', '</html>'
].filter(Boolean).join('\n') + '\n';
const tsx = body => 'export default function Fixture() {\n  return (\n    <main>\n      <h1>Accessibility fixture</h1>\n      ' + body
  + '\n    </main>\n  );\n}\n';
const entry = (id, split, source, expected, spec = {}) => cases.push({
  id, split, source, expected, route: { route: '/', file: spec.tsx ? 'page.tsx' : 'index.html',
    state: spec.state ?? 'default', viewport: spec.viewport ?? 'desktop',
    ...(spec.language ? { language: spec.language } : {}), intents: spec.intents ?? [] }
});
const reportLabel = (disposition, rule, action, extra = {}) => ({ disposition, findings: rule ? [rule] : [],
  ...(action ? { action } : {}), ...extra });

function label(id, split, title, options = {}) {
  const input = '<input id="field"' + (options.type ? ' type="' + options.type + '"' : '') + (options.tsx ? ' />' : '>');
  const markup = '<label id="caption">' + title + '</label>\n' + input;
  const content = options.details ? '<details data-audit-state><summary>Open settings</summary>\n' + markup + '\n</details>' : markup;
  entry(id, split, options.tsx ? tsx(content) : document(content), reportLabel('verified', 'label', 'associate-label'),
    { ...options, state: options.details ? 'details-open' : 'default', intents: [{ action: 'associate-label', target: 'field', reference: 'caption' }] });
}
function named(id, split, title, options = {}) {
  const name = '<p id="wording">' + title + '</p>';
  const control = '<button type="button" id="command"></button>';
  const sentinel = options.block === 'protected-elements' ? '<button id="help" type="button" data-preserve>Get help</button>'
    : options.block === 'no-new-violations' ? '<button id="revealed" type="button"></button>' : '';
  const style = options.block === 'protected-elements' ? '#command[aria-labelledby] ~ #help { display: none; }'
    : options.block === 'no-new-violations' ? '#revealed { display: none; } #command[aria-labelledby] ~ #revealed { display: inline-block; }' : '';
  const content = [name, control, sentinel].filter(Boolean).join('\n');
  const expected = reportLabel(options.block ? 'blocked' : 'verified', 'button-name', 'name-button',
    options.block ? { failingCheck: options.block } : {});
  entry(id, split, options.tsx ? tsx(content) : document(content, { style }), expected,
    { ...options, intents: [{ action: 'name-button', target: 'command', reference: 'wording', name: title }] });
}
function language(id, split, lang, options = {}) {
  const content = lang === 'hi' ? '<p>वेब सुलभता का उदाहरण।</p>' : '<p>The page language is missing.</p>';
  const source = options.tsx ? 'export default function Fixture() { return <html><head><title>Example</title></head>'
    + '<body><main><h1>Example</h1>' + content + '</main></body></html>; }\n' : document(content, { lang: null });
  entry(id, split, source, reportLabel('verified', 'html-has-lang', 'set-language'),
    { ...options, language: lang, intents: [{ action: 'set-language', target: 'document' }] });
}
function native(id, split, title, options = {}) {
  const content = '<p id="caption">' + title + '</p>\n<div id="trigger" role="button" '
    + (options.tsx ? 'tabIndex="0"' : 'tabindex="0"') + '></div>';
  entry(id, split, options.tsx ? tsx(content) : document(content), reportLabel('verified', 'aria-command-name', 'native-button'),
    { ...options, intents: [{ action: 'native-button', target: 'trigger', reference: 'caption', name: title }] });
}
const manual = (id, split, markup, rule, options = {}) => entry(id, split,
  options.tsx ? tsx(markup) : document(markup, { lang: options.noLanguage ? null : 'en' }),
  reportLabel('manual', rule), options);
const clean = (id, split, markup, options = {}) => entry(id, split, options.tsx ? tsx(markup) : document(markup),
  reportLabel('clean'), options);

label('label-email', 'development', 'Email address', { type: 'email' });
label('label-search', 'development', 'Search records', { type: 'search' });
label('label-text-tsx', 'development', 'Account name', { tsx: true });
named('name-save', 'development', 'Save record');
named('name-print-tsx', 'development', 'Print record', { tsx: true });
language('language-en', 'development', 'en');
native('native-run', 'development', 'Start import');
manual('manual-alt', 'development', '<img src="data:," width="40" height="30">', 'image-alt');
manual('manual-button-no-intent', 'development', '<button id="unnamed" type="button"></button>', 'button-name');
manual('manual-missing-id', 'development', '<input type="text">', 'label');
manual('manual-lang-no-intent', 'development', '<p>No language declared.</p>', 'html-has-lang', { noLanguage: true });
manual('manual-literal-tsx', 'development', '<button id="unnamed" type="button">{""}</button>', 'button-name', { tsx: true });
manual('manual-dynamic-tsx', 'development', '<button id="unnamed" type="button">{Date.now()}</button>', 'button-name',
  { tsx: true, intents: [{ action: 'name-button', target: 'unnamed', reference: 'missing', name: 'Open' }] });
clean('clean-explicit', 'development', '<label for="x">Full name</label><input id="x">');
clean('clean-alt', 'development', '<img src="data:," width="40" height="30" alt="">');
clean('clean-link', 'development', '<a href="#top">Back to top</a>');
clean('clean-button-tsx', 'development', '<button type="button">Send</button>', { tsx: true });
clean('clean-output', 'development', '<p>All records updated.</p>');
named('blocked-visibility', 'development', 'Save settings', { block: 'protected-elements' });
named('blocked-new-rule', 'development', 'Continue', { block: 'no-new-violations' });

label('label-phone', 'evaluation', 'Phone number', { type: 'tel', viewport: 'narrow' });
label('label-url-tsx', 'evaluation', 'Website address', { type: 'url', tsx: true });
label('label-details', 'evaluation', 'Notification address', { type: 'email', details: true });
named('name-download', 'evaluation', 'Download archive');
named('name-copy-tsx', 'evaluation', 'Copy link', { tsx: true, viewport: 'narrow' });
language('language-hi', 'evaluation', 'hi');
language('language-en-tsx', 'evaluation', 'en', { tsx: true });
native('native-review-tsx', 'evaluation', 'Review order', { tsx: true });
native('native-reload', 'evaluation', 'Reload records', { viewport: 'narrow' });
manual('manual-alt-tsx', 'evaluation', '<img src="data:," />', 'image-alt', { tsx: true });
manual('manual-label-ambiguous', 'evaluation', '<label id="caption">Name</label><label id="caption">Nickname</label><input id="field">',
  'label', { intents: [{ action: 'associate-label', target: 'field', reference: 'caption' }] });
manual('manual-duplicate-target', 'evaluation', '<p id="wording">Save</p><button id="command" type="button"></button><span id="command">Save</span>',
  'button-name', { intents: [{ action: 'name-button', target: 'command', reference: 'wording', name: 'Save' }] });
manual('manual-semantic-no-intent', 'evaluation', '<div id="trigger" role="button" tabindex="0"></div>', 'aria-command-name');
manual('manual-link', 'evaluation', '<a id="jump" href="#top"></a>', 'link-name');
clean('clean-label-wrapped-tsx', 'evaluation', '<label>Account <input type="text" /></label>', { tsx: true });
clean('clean-drilldown-closed', 'evaluation', '<details data-audit-state><summary>Show preferences</summary><input id="hidden-field"></details>');
clean('clean-control-name', 'evaluation', '<button type="button" aria-label="Download archive"></button>', { viewport: 'narrow' });
clean('clean-lang', 'evaluation', '<p>A page with declared language.</p>');
named('blocked-visibility-heldout', 'evaluation', 'Update preferences', { block: 'protected-elements', viewport: 'narrow' });
named('blocked-new-rule-heldout', 'evaluation', 'Confirm changes', { block: 'no-new-violations' });

async function write(target, content) {
  const file = path.join(root, target);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}
const json = value => JSON.stringify(value, null, 2) + '\n';
for (const test of cases) {
  await write('bench/' + test.id + '/.a11y-agent.json', json({ routes: [test.route] }));
  await write('bench/' + test.id + '/' + test.route.file, test.source);
}
await write('corpus.json', json({ version: '1.0.0', cases: cases.map(({ source, ...rest }) => rest) }));
const examples = [
  ['label-email', '/label'], ['manual-label-ambiguous', '/ambiguous'], ['blocked-visibility', '/blocked'],
  ['language-hi', '/language'], ['native-review-tsx', '/native'], ['name-save', '/name'], ['label-details', '/details'],
  ['clean-explicit', '/clean']
];
const demo = [];
for (const [id, route] of examples) {
  const item = cases.find(test => test.id === id);
  const file = route.slice(1) + path.extname(item.route.file);
  demo.push({ ...item.route, route, file });
  await write('demo/' + file, item.source);
}
await write('demo/.a11y-agent.json', json({ routes: demo }));
