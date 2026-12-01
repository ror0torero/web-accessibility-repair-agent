import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { AppError, limits } from './model.ts';
import type { JobRequest, Report, State, Step } from './model.ts';
import { sha } from './workspace.ts';

interface Row {
  id: string; request: string; state: State; attempt: number; created_at: number;
  finished_at: number | null; available_at: number; error: string | null;
  replay_of: string | null; token: string | null; lease_until: number | null;
}
export interface Lease {
  id: string; request: JobRequest; attempt: number; createdAt: number; token: string;
}
interface Decision { decision: 'approved' | 'rejected' | 'stale'; actor: string; created_at: number; patch_hash: string; verification_hash: string }
interface StoredCandidate { status: 'verified' | 'blocked'; patch_hash: string; verification_hash: string }

function publicJob(row: Row) {
  return { id: row.id, request: JSON.parse(row.request) as JobRequest, state: row.state, attempt: row.attempt,
    createdAt: row.created_at, finishedAt: row.finished_at, nextAttemptAt: row.state === 'queued' ? row.available_at : null,
    error: row.error, replayOf: row.replay_of };
}

export class Store {
  private db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file, { timeout: 5_000 });
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    this.transaction(() => {
      const row = this.db.prepare('PRAGMA user_version').get();
      if (row?.user_version === 0) {
        this.db.exec(readFileSync(new URL('./migrations/001.sql', import.meta.url), 'utf8'));
        this.db.exec('PRAGMA user_version=1;');
      } else if (row?.user_version !== 1) throw new Error('Unknown SQLite schema version.');
    });
  }

  close() { this.db.close(); }
  ready() { return this.db.prepare('SELECT 1 AS ready').get()?.ready === 1; }

  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private row(id: string) {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as unknown as Row | undefined;
    if (!row) throw new AppError('job_missing', 'Audit job was not found.', 404);
    return row;
  }

  submit(request: JobRequest, key: string, replayOf: string | null = null, now = Date.now()) {
    if (!/^[\w.:-]{8,100}$/.test(key)) throw new AppError('invalid_idempotency_key', 'Provide an idempotency key of 8 to 100 characters.');
    const body = JSON.stringify(request);
    const fingerprint = sha(JSON.stringify([request.workspace, request.route, request.state, request.viewport, request.planner, replayOf]));
    return this.transaction(() => {
      const previous = this.db.prepare('SELECT id,fingerprint FROM jobs WHERE idem_key=?').get(key);
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new AppError('idempotency_conflict', 'This key belongs to another request.', 409);
        return { job: publicJob(this.row(String(previous.id))), reused: true };
      }
      if (replayOf && this.row(replayOf).state !== 'failed') throw new AppError('replay_state', 'Replay requires a failed job.', 409);
      const count = this.db.prepare("SELECT count(*) AS n FROM jobs WHERE state IN ('queued','running')").get();
      if (Number(count?.n) >= limits.outstanding) throw new AppError('queue_full', 'The local queue is full.', 429);
      const id = randomUUID();
      this.db.prepare("INSERT INTO jobs(id,request,fingerprint,idem_key,replay_of,state,available_at,created_at) VALUES (?,?,?,?,?,'queued',?,?)")
        .run(id, body, fingerprint, key, replayOf, now, now);
      return { job: publicJob(this.row(id)), reused: false };
    });
  }

  replay(id: string, key: string) { return this.submit(publicJob(this.row(id)).request, key, id); }
  job(id: string) {
    return { ...publicJob(this.row(id)), attempts: this.db.prepare(
      'SELECT n,started_at,finished_at,outcome,steps FROM attempts WHERE job_id=? ORDER BY n'
    ).all(id).map(r => ({ n: r.n, startedAt: r.started_at, finishedAt: r.finished_at, outcome: r.outcome,
      steps: JSON.parse(String(r.steps)) as Step[] })) };
  }
  list() {
    return (this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC,id DESC LIMIT 50').all() as unknown as Row[]).map(publicJob);
  }

  claim(now = Date.now()): Lease | undefined {
    return this.transaction(() => {
      const expired = this.db.prepare("SELECT id,attempt FROM jobs WHERE state='running' AND lease_until<=? LIMIT ?")
        .all(now, limits.outstanding);
      for (const row of expired) {
        const retry = Number(row.attempt) < limits.attempts;
        this.db.prepare("UPDATE attempts SET outcome='expired',finished_at=? WHERE job_id=? AND n=?").run(now, row.id, row.attempt);
        this.db.prepare("UPDATE jobs SET state=?,available_at=?,finished_at=?,error='lease_expired',token=NULL,lease_until=NULL WHERE id=?")
          .run(retry ? 'queued' : 'failed', now, retry ? null : now, row.id);
      }
      const next = this.db.prepare("SELECT id FROM jobs WHERE state='queued' AND available_at<=? ORDER BY available_at,created_at LIMIT 1").get(now);
      if (!next) return undefined;
      const token = randomUUID();
      const id = String(next.id);
      this.db.prepare("UPDATE jobs SET state='running',attempt=attempt+1,token=?,lease_until=?,error=NULL WHERE id=?")
        .run(token, now + limits.leaseMs, id);
      const row = this.row(id);
      this.db.prepare('INSERT INTO attempts(job_id,n,started_at) VALUES (?,?,?)').run(id, row.attempt, now);
      return { id, request: publicJob(row).request, attempt: row.attempt, createdAt: row.created_at, token };
    });
  }

  owns(lease: Lease, now = Date.now()) {
    return Boolean(this.db.prepare("SELECT 1 FROM jobs WHERE id=? AND state='running' AND token=? AND lease_until>?")
      .get(lease.id, lease.token, now));
  }

  trace(lease: Lease, step: Step, now = Date.now()) {
    return this.transaction(() => {
      if (!this.owns(lease, now)) return false;
      this.db.prepare("UPDATE attempts SET steps=json_insert(steps,'$[#]',json(?)) WHERE job_id=? AND n=?")
        .run(JSON.stringify(step), lease.id, lease.attempt);
      return true;
    });
  }

  publish(lease: Lease, report: Report, now = Date.now()) {
    const json = JSON.stringify(report);
    if (Buffer.byteLength(json) > limits.reportBytes) throw new AppError('artifact_limit', 'Audit evidence exceeded the artifact size limit.', 422);
    if (report.jobId !== lease.id || report.attempt !== lease.attempt) throw new Error('Evidence does not match the active lease.');
    return this.transaction(() => {
      if (!this.owns(lease, now)) return false;
      this.db.prepare('INSERT INTO artifacts(job_id,baseline_hash,report) VALUES (?,?,?)').run(lease.id, report.baselineHash, json);
      const addFinding = this.db.prepare('INSERT INTO findings VALUES (?,?,?)');
      const addCandidate = this.db.prepare('INSERT INTO candidates VALUES (?,?,?,?,?)');
      for (const finding of report.baseline.findings) addFinding.run(lease.id, finding.id, JSON.stringify(finding));
      for (const candidate of report.candidates) {
        if (candidate.patchHash !== sha(candidate.patch) || (candidate.status === 'verified'
          && (!candidate.checks.length || candidate.checks.some(check => !check.passed)))) throw new Error('Invalid verification evidence.');
        addCandidate.run(lease.id, candidate.id, candidate.status, candidate.patchHash,
          sha(JSON.stringify([candidate.checks, candidate.changed, candidate.added])));
      }
      this.db.prepare("UPDATE attempts SET outcome='completed',finished_at=? WHERE job_id=? AND n=?").run(now, lease.id, lease.attempt);
      this.db.prepare("UPDATE jobs SET state='completed',finished_at=?,token=NULL,lease_until=NULL WHERE id=?").run(now, lease.id);
      return true;
    });
  }

  fail(lease: Lease, code: string, transient: boolean, now = Date.now()) {
    return this.transaction(() => {
      if (!this.owns(lease, now)) return false;
      const retry = transient && lease.attempt < limits.attempts;
      const delay = 250 * 2 ** (lease.attempt - 1) + randomInt(0, 251);
      this.db.prepare('UPDATE attempts SET outcome=?,finished_at=? WHERE job_id=? AND n=?').run(code, now, lease.id, lease.attempt);
      this.db.prepare('UPDATE jobs SET state=?,available_at=?,finished_at=?,error=?,token=NULL,lease_until=NULL WHERE id=?')
        .run(retry ? 'queued' : 'failed', now + (retry ? delay : 0), retry ? null : now, code, lease.id);
      return true;
    });
  }

  cancel(id: string, now = Date.now()) {
    return this.transaction(() => {
      const row = this.row(id);
      if (row.state === 'cancelled') return publicJob(row);
      if (row.state !== 'running' && row.state !== 'queued') throw new AppError('terminal_job', 'This job has already finished.', 409);
      this.db.prepare("UPDATE attempts SET outcome='cancelled',finished_at=? WHERE job_id=? AND n=? AND outcome IS NULL").run(now, id, row.attempt);
      this.db.prepare("UPDATE jobs SET state='cancelled',finished_at=?,token=NULL,lease_until=NULL WHERE id=?").run(now, id);
      return publicJob(this.row(id));
    });
  }

  report(id: string) {
    this.row(id);
    const row = this.db.prepare('SELECT report FROM artifacts WHERE job_id=?').get(id);
    if (!row) throw new AppError('evidence_unavailable', 'Evidence is available after the audit completes.', 409);
    return JSON.parse(String(row.report)) as Report;
  }

  decisions(id: string): Record<string, Decision> {
    return Object.fromEntries((this.db.prepare(
      'SELECT candidate_id,decision,actor,created_at,patch_hash,verification_hash FROM decisions WHERE job_id=? ORDER BY id'
    ).all(id) as unknown as (Decision & { candidate_id: string })[]).map(({ candidate_id, ...decision }) => [candidate_id, decision]));
  }

  decide(id: string, candidate: string, decision: Decision['decision'], actor: string, patchHash: string) {
    return this.transaction(() => {
      const row = this.db.prepare('SELECT status,patch_hash,verification_hash FROM candidates WHERE job_id=? AND candidate_id=?')
        .get(id, candidate) as unknown as StoredCandidate | undefined;
      if (!row) throw new AppError('candidate_missing', 'Candidate was not found.', 404);
      if (patchHash !== row.patch_hash) throw new AppError('patch_mismatch', 'Reload the evidence before deciding.', 409);
      const previous = this.decisions(id)[candidate];
      if (previous?.decision === decision) return previous;
      if (previous?.decision === 'stale' || (previous && decision !== 'stale')) {
        throw new AppError('decision_recorded', 'This candidate already has a terminal review decision.', 409);
      }
      if (decision === 'approved' && row.status !== 'verified') throw new AppError('verification_blocked', 'Required verification failed.', 409);
      const now = Date.now();
      this.db.prepare('INSERT INTO decisions(job_id,candidate_id,decision,actor,patch_hash,verification_hash,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(id, candidate, decision, actor, patchHash, row.verification_hash, now);
      return { decision, actor, created_at: now, patch_hash: patchHash, verification_hash: row.verification_hash };
    });
  }

  metrics(now = Date.now()) {
    const queue = this.db.prepare("SELECT count(*) AS queued,min(created_at) AS oldest FROM jobs WHERE state='queued'").get();
    const recent = this.db.prepare('SELECT outcome,steps FROM attempts ORDER BY rowid DESC LIMIT 100').all();
    const stages: Record<string, { count: number; ms: number }> = {};
    for (const row of recent) {
      for (const step of JSON.parse(String(row.steps)) as Step[]) {
        const stage = stages[step.stage] ??= { count: 0, ms: 0 };
        stage.count++;
        stage.ms += step.ms;
      }
    }
    const outcomes = this.db.prepare('SELECT status,count(*) AS n FROM (SELECT status FROM candidates ORDER BY rowid DESC LIMIT 100) GROUP BY status').all();
    const reports = this.db.prepare("SELECT json_extract(report,'$.planner') AS planner FROM artifacts ORDER BY rowid DESC LIMIT 100").all();
    return { queued: Number(queue?.queued ?? 0), oldestQueueMs: queue?.oldest == null ? 0 : now - Number(queue.oldest),
      sample: recent.length, scans: stages.audit?.count ?? 0, stages, candidates: outcomes,
      retries: this.db.prepare('SELECT count(*) AS n FROM (SELECT n FROM attempts ORDER BY rowid DESC LIMIT 100) WHERE n>1').get()?.n,
      providerFallbacks: reports.filter(row => row.planner === 'fallback').length };
  }
}
