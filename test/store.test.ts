import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { limits } from '../src/model.ts';
import { Store } from '../src/store.ts';
import { candidateId, evidence, query, temp } from './helpers.ts';

test('canonical idempotency and key reuse conflict', () => {
  const store = new Store(':memory:');
  try {
    const first = store.submit(query, 'same-key-1');
    assert.equal(store.submit({ ...query }, 'same-key-1').job.id, first.job.id);
    assert.throws(() => store.submit({ ...query, route: '/another' }, 'same-key-1'), { code: 'idempotency_conflict' });
    assert.equal(store.list().length, 1);
  } finally { store.close(); }
});

test('concurrent writers deduplicate and claim only once in SQLite WAL', async () => {
  const dir = await temp();
  const setup = new Store(dir.db);
  setup.close();
  try {
    const results = await Promise.all(Array.from({ length: 4 }, () => new Promise<{ id: string; reused: boolean; lease: string | null }>((resolve, reject) => {
      const worker = new Worker(new URL('./concurrent.ts', import.meta.url), { workerData: { db: dir.db } });
      let result: { id: string; reused: boolean; lease: string | null };
      worker.once('message', value => { result = value; });
      worker.once('error', reject);
      worker.once('exit', code => { if (code || !result) reject(new Error('Writer did not complete')); else resolve(result); });
    })));
    assert.equal(new Set(results.map(row => row.id)).size, 1);
    assert.equal(results.filter(row => !row.reused).length, 1);
    assert.equal(results.filter(row => row.lease).length, 1);
  } finally { await dir.clean(); }
});

test('expired lease is reclaimed and old worker cannot publish after restart', async () => {
  const dir = await temp();
  const first = new Store(dir.db);
  try {
    const job = first.submit(query, 'interrupted-key', null, 10).job;
    const old = first.claim(11)!;
    const restarted = new Store(dir.db);
    try {
      const now = 11 + limits.leaseMs;
      const current = restarted.claim(now)!;
      assert.equal(current.attempt, 2);
      assert.notEqual(current.token, old.token);
      assert.equal(first.trace(old, { stage: 'audit', input: '/', outcome: 'completed', ms: 1 }, now), false);
      assert.equal(first.publish(old, evidence(old), now), false);
      assert.equal(restarted.publish(current, evidence(current), now), true);
      assert.deepEqual(restarted.job(job.id).attempts.map(a => a.outcome), ['expired', 'completed']);
    } finally { restarted.close(); }
  } finally { first.close(); await dir.clean(); }
});

test('three transient failures terminate and explicit replay creates a linked job', () => {
  const store = new Store(':memory:');
  try {
    const job = store.submit(query, 'retry-key', null, 0).job;
    for (const now of [100, 2_000, 4_000]) {
      const lease = store.claim(now)!;
      assert.equal(store.fail(lease, 'transient', true, now), true);
      assert.equal(store.claim(now), undefined);
    }
    assert.equal(store.job(job.id).state, 'failed');
    const replay = store.replay(job.id, 'replay-key');
    assert.notEqual(replay.job.id, job.id);
    assert.equal(replay.job.replayOf, job.id);
    assert.equal(replay.job.attempt, 0);
    assert.equal(store.replay(job.id, 'replay-key').reused, true);
  } finally { store.close(); }
});

test('cancel is terminal and fences off an in-flight worker', () => {
  const store = new Store(':memory:');
  try {
    const job = store.submit(query, 'cancel-key').job;
    const lease = store.claim()!;
    assert.equal(store.cancel(job.id).state, 'cancelled');
    assert.equal(store.publish(lease, evidence(lease)), false);
    assert.equal(store.cancel(job.id).state, 'cancelled');
    assert.equal(store.job(job.id).attempts[0].outcome, 'cancelled');
    assert.throws(() => store.replay(job.id, 'replay-key'), { code: 'replay_state' });
  } finally { store.close(); }
});

test('artifact rows roll back if a verified candidate contains failed checks', () => {
  const store = new Store(':memory:');
  try {
    const job = store.submit(query, 'atomic-key').job;
    const lease = store.claim()!;
    const invalid = evidence(lease, 'synthetic', false);
    invalid.candidates[0].status = 'verified';
    assert.throws(() => store.publish(lease, invalid), /Invalid verification evidence/);
    assert.equal(store.job(job.id).state, 'running');
    assert.throws(() => store.report(job.id), { code: 'evidence_unavailable' });
    const blocked = evidence(lease, 'synthetic', false);
    store.publish(lease, blocked);
    const hash = blocked.candidates[0].patchHash;
    assert.throws(() => store.decide(job.id, candidateId, 'approved', 'test', hash), { code: 'verification_blocked' });
    assert.equal(store.decide(job.id, candidateId, 'rejected', 'test', hash).decision, 'rejected');
  } finally { store.close(); }
});

test('outstanding capacity still admits a duplicate', () => {
  const store = new Store(':memory:');
  try {
    for (let i = 0; i < limits.outstanding; i++) store.submit(query, 'cap-test-' + i);
    assert.throws(() => store.submit(query, 'cap-test-extra'), { code: 'queue_full' });
    assert.equal(store.submit(query, 'cap-test-2').reused, true);
  } finally { store.close(); }
});

test('review records exact patch and verification hashes; stale status is sticky', () => {
  const store = new Store(':memory:');
  try {
    const job = store.submit(query, 'review-key').job;
    const lease = store.claim()!;
    const report = evidence(lease);
    store.publish(lease, report);
    const hash = report.candidates[0].patchHash;
    assert.throws(() => store.decide(job.id, candidateId, 'approved', 'test', 'wrong'), { code: 'patch_mismatch' });
    const approval = store.decide(job.id, candidateId, 'approved', 'test', hash);
    assert.equal(approval.patch_hash, hash);
    assert.match(approval.verification_hash, /^[0-9a-f]{64}$/);
    assert.deepEqual(store.decide(job.id, candidateId, 'approved', 'test', hash), approval);
    store.decide(job.id, candidateId, 'stale', 'service', hash);
    assert.throws(() => store.decide(job.id, candidateId, 'approved', 'test', hash), { code: 'decision_recorded' });
  } finally { store.close(); }
});
