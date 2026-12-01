import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configuredProvider, select } from '../src/planner.ts';

const options = [{ id: 'a', action: 'associate-label', rule: 'label' }, { id: 'b', action: 'set-language', rule: 'html-has-lang' }];

test('provider may rank only declared actions', async () => {
  assert.deepEqual((await select(options, true, async () => ({ ids: ['b', 'a'] }))).indexes, [1, 0]);
  for (const ids of [['unknown'], ['a', 'a'], [1]]) {
    const result = await select(options, true, async () => ({ ids }));
    assert.equal(result.kind, 'fallback');
    assert.deepEqual(result.indexes, [0, 1]);
  }
});

test('missing provider or failure uses deterministic fallback', async () => {
  assert.equal((await select(options, true)).kind, 'fallback');
  const result = await select(options, true, async () => { throw new Error('provider secret marker'); });
  assert.equal(result.kind, 'fallback');
  assert.doesNotMatch(result.note, /secret/);
  assert.throws(() => configuredProvider('http://example.invalid', 'key'), /HTTPS/);
});

test('provider timeout returns a deterministic plan when provider never settles', async () => {
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const result = await select(options, true, () => new Promise(() => {}));
    assert.equal(result.kind, 'fallback');
    assert.match(result.note, /timed out/);
    assert.deepEqual(result.indexes, [0, 1]);
  } finally { clearInterval(keepAlive); }
});
