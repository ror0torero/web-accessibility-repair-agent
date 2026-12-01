CREATE TABLE jobs (
  id TEXT PRIMARY KEY, request TEXT NOT NULL, fingerprint TEXT NOT NULL,
  idem_key TEXT NOT NULL UNIQUE, replay_of TEXT REFERENCES jobs(id),
  state TEXT NOT NULL CHECK (state IN ('queued','running','completed','failed','cancelled')),
  attempt INTEGER NOT NULL DEFAULT 0, available_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL, finished_at INTEGER, lease_until INTEGER, token TEXT, error TEXT
);
CREATE INDEX jobs_queue ON jobs(state, available_at, created_at);
CREATE TABLE attempts (
  job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE, n INTEGER,
  started_at INTEGER NOT NULL, finished_at INTEGER, outcome TEXT,
  steps TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (job_id,n)
);
CREATE TABLE artifacts (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  baseline_hash TEXT NOT NULL, report TEXT NOT NULL
);
CREATE TABLE findings (
  job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE, finding_id TEXT,
  evidence TEXT NOT NULL, PRIMARY KEY (job_id,finding_id)
);
CREATE TABLE candidates (
  job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE, candidate_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('verified','blocked')),
  patch_hash TEXT NOT NULL, verification_hash TEXT NOT NULL,
  PRIMARY KEY (job_id,candidate_id)
);
CREATE TABLE decisions (
  id INTEGER PRIMARY KEY, job_id TEXT NOT NULL, candidate_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved','rejected','stale')),
  actor TEXT NOT NULL, patch_hash TEXT NOT NULL, verification_hash TEXT NOT NULL, created_at INTEGER NOT NULL,
  FOREIGN KEY (job_id,candidate_id) REFERENCES candidates(job_id,candidate_id) ON DELETE CASCADE
);
CREATE INDEX decisions_current ON decisions(job_id,candidate_id,id DESC);
