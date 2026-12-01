import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { requestFrom, snapshot } from '../src/workspace.ts';
import { applyEdits, unifiedDiff } from '../src/repairs.ts';
import { example, query, temp } from './helpers.ts';

test('validates route and job shape at runtime', () => {
  assert.deepEqual(requestFrom({ workspace: 'example', route: '/' }), query);
  for (const route of ['https://example.com', '/../index', '/encoded%2fpath', '/page?a=1']) {
    assert.throws(() => requestFrom({ workspace: 'example', route }), { code: 'invalid_request' });
  }
  assert.throws(() => requestFrom({ ...query, path: 'C:/Windows' }), { code: 'invalid_request' });
});

test('snapshot detects changed source and owner intent', async () => {
  const dir = await temp();
  try {
    await example(dir.root);
    const workspaces = new Map([['example', dir.root]]);
    const before = await snapshot(workspaces, query);
    await writeFile(path.join(dir.root, 'index.html'), '<title>Changed</title>');
    const changed = await snapshot(workspaces, query);
    assert.notEqual(before.hash, changed.hash);
    await writeFile(path.join(dir.root, '.a11y-agent.json'), '{"routes":[{"route":"/","file":"index.html","language":"hi"}]}');
    assert.notEqual(changed.hash, (await snapshot(workspaces, query)).hash);
  } finally { await dir.clean(); }
});

test('rejects traversal, absolute paths, reserved names and NTFS stream forms', async () => {
  const dir = await temp();
  try {
    const workspaces = new Map([['example', dir.root]]);
    for (const filename of ['../outside.html', '/absolute.html', 'C:/file.html', 'con.html', 'index.html:stream.html']) {
      await example(dir.root, filename);
      await assert.rejects(snapshot(workspaces, query), { code: 'invalid_path' });
    }
  } finally { await dir.clean(); }
});

test('rejects directory symlink or junction to a file outside the selected workspace', async () => {
  const dir = await temp();
  try {
    const sub = await mkdtemp(path.join(dir.root, 'workspace-'));
    const outside = path.join(dir.root, 'outside');
    await mkdir(outside);
    await writeFile(path.join(outside, 'index.html'), '<title>External</title>');
    await symlink(outside, path.join(sub, 'pointer'), process.platform === 'win32' ? 'junction' : 'dir');
    await example(sub, 'pointer/index.html');
    await assert.rejects(snapshot(new Map([['example', sub]]), query), { code: 'unsafe_path' });
  } finally { await dir.clean(); }
});

test('range guard and unified diff handle changed text and missing final newline', () => {
  const original = '<input id="field">\n<label>Field</label>';
  assert.throws(() => applyEdits(original, [{ start: 1, end: 2, was: 'x', replacement: '?' }]), /Edit range/);
  const changed = applyEdits(original, [{ start: 25, end: 25, was: '', replacement: ' for="field"' }]);
  assert.equal(changed, '<input id="field">\n<label for="field">Field</label>');
  assert.match(unifiedDiff('index.html', original, changed), /^@@ -1,2 \+1,2 @@$/m);
  assert.equal(unifiedDiff('index.html', original, changed).match(/No newline at end of file/g)?.length, 2);
});
