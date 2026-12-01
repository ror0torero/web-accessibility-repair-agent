import { parentPort, workerData } from 'node:worker_threads';
import { Store } from '../src/store.ts';
import { query } from './helpers.ts';

const data = workerData as { db: string };
const store = new Store(data.db);
try {
  const result = store.submit(query, 'shared-job-key');
  const lease = store.claim();
  parentPort?.postMessage({ id: result.job.id, reused: result.reused, lease: lease?.token ?? null });
} finally { store.close(); }
