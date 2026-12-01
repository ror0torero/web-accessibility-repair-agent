import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { AppError } from './model.ts';
import { Store } from './store.ts';
import { listRoutes, record, requestFrom, snapshot } from './workspace.ts';

const prefix = '/api/jobs';
const idPattern = /^[0-9a-f-]{36}$/;
const candidatePattern = /^[0-9a-f]{24}$/;
const assetDir = new URL('../dashboard/', import.meta.url);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']], ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/words.js', ['words.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']], ['/openapi.json', ['../docs/openapi.json', 'application/json']]
]);

function send(res: ServerResponse, status: number, data: unknown, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
}

async function body(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new AppError('content_type', 'Supply a JSON request.', 415);
  if (Number(req.headers['content-length']) > 16_384) throw new AppError('body_limit', 'Request exceeds 16 KiB.', 413);
  const chunks: Buffer[] = [];
  let count = 0;
  for await (const chunk of req) {
    count += chunk.length;
    if (count > 16_384) throw new AppError('body_limit', 'Request exceeds 16 KiB.', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new AppError('invalid_json', 'The JSON request could not be parsed.'); }
}

export async function serve(config: {
  port: number; data: string; workspaces: Map<string, string>; browserPath?: string; noWorker?: boolean; trustedContainer?: boolean;
}) {
  await mkdir(config.data, { recursive: true });
  const staging = path.join(config.data, 'staging');
  await mkdir(staging, { recursive: true, mode: 0o700 });
  const db = path.join(config.data, 'jobs.sqlite');
  const store = new Store(db);
  let worker: Worker | undefined;
  let workerReady = false;
  let stopping = false;
  let restart: NodeJS.Timeout | undefined;
  let failedStarts = 0;
  const launchWorker = () => {
    worker = new Worker(new URL('./worker.ts', import.meta.url), {
      workerData: { db, staging, workspaces: config.workspaces }
    });
    worker.on('message', message => {
      if (message === 'ready') { workerReady = true; failedStarts = 0; }
    });
    worker.on('error', () => process.stderr.write(JSON.stringify({ event: 'worker_error' }) + '\n'));
    worker.on('exit', () => {
      workerReady = false;
      if (!stopping) restart = setTimeout(launchWorker, Math.min(10_000, 500 * 2 ** Math.min(failedStarts++, 5)));
    });
  };
  if (!config.noWorker) launchWorker();

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 8_000, maxHeaderSize: 8192 }, async (req, res) => {
    const requestId = randomUUID();
    res.setHeader('x-request-id', requestId);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('referrer-policy', 'no-referrer');
    try {
      const host = '127.0.0.1:' + address().port;
      if (req.headers.host !== host) throw new AppError('untrusted_host', 'Open the configured loopback address.', 403);
      if (req.method !== 'GET' && req.method !== 'POST') throw new AppError('method', 'Use GET or POST.', 405);
      if (req.method === 'POST' && (req.headers['x-a11y-local'] !== '1'
        || (req.headers.origin && req.headers.origin !== 'http://' + host) || req.headers['sec-fetch-site'] === 'cross-site')) {
        throw new AppError('untrusted_origin', 'Mutations require the local request header and a same-origin client.', 403);
      }
      const url = new URL(req.url ?? '/', 'http://' + host);
      const route = url.pathname;
      if (req.method === 'GET') {
        const asset = assets.get(route);
        if (asset) {
          const content = await readFile(new URL(asset[0], assetDir), 'utf8');
          if (route === '/openapi.json') return send(res, 200, JSON.parse(content));
          return send(res, 200, content, asset[1]);
        }
        if (route === '/health') return send(res, 200, { status: 'ok' });
        if (route === '/ready') {
          const executable = config.browserPath ? await access(config.browserPath).then(() => true, () => false) : false;
          const ready = store.ready() && workerReady && executable;
          return send(res, ready ? 200 : 503, { ready, sqlite: store.ready(), worker: workerReady, browserInstalled: executable });
        }
        if (route === '/metrics') return send(res, 200, store.metrics());
        if (route === '/api/workspaces') {
          const choices = await Promise.all([...config.workspaces].map(async ([name, root]) => {
            try { return { name, routes: (await listRoutes(root)).map(({ route, state, viewport }) => ({ route, state, viewport })) }; }
            catch { return { name, routes: [], error: 'workspace_unavailable' }; }
          }));
          return send(res, 200, choices);
        }
        if (route === prefix) return send(res, 200, store.list());
      }
      const key = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : '';
      if (req.method === 'POST' && route === prefix) {
        const request = requestFrom(await body(req));
        if (!config.workspaces.has(request.workspace)) throw new AppError('workspace_missing', 'Workspace is not registered.', 404);
        const result = store.submit(request, key);
        return send(res, result.reused ? 200 : 202, result);
      }
      const [, api, jobs, id, action, candidateId, leaf, ...extras] = route.split('/');
      if (api !== 'api' || jobs !== 'jobs' || !idPattern.test(id ?? '') || extras.length) throw new AppError('not_found', 'Endpoint was not found.', 404);
      if (!candidateId && !leaf) {
        if (req.method === 'GET' && action === undefined) return send(res, 200, store.job(id));
        if (req.method === 'POST' && action === 'cancel') return send(res, 200, store.cancel(id));
        if (req.method === 'POST' && action === 'replay') {
          const result = store.replay(id, key);
          return send(res, result.reused ? 200 : 202, result);
        }
        if (req.method === 'GET' && action === 'report') {
          const report = { ...store.report(id), decisions: store.decisions(id) };
          if (url.searchParams.get('download') === '1') res.setHeader('content-disposition', 'attachment; filename="audit-' + id + '.json"');
          return send(res, 200, report);
        }
      }
      if (action !== 'candidates' || !candidatePattern.test(candidateId ?? '') || !['decision', 'patch'].includes(leaf ?? '')) {
        throw new AppError('not_found', 'Endpoint was not found.', 404);
      }
      const report = store.report(id);
      const candidate = report.candidates.find(entry => entry.id === candidateId);
      if (!candidate) throw new AppError('candidate_missing', 'Candidate was not found.', 404);
      const checkFresh = async () => {
        const fresh = await snapshot(config.workspaces, report.request).then(base => base.hash === report.baselineHash, () => false);
        if (fresh) return;
        store.decide(id, candidate.id, 'stale', 'local-service', candidate.patchHash);
        throw new AppError('stale_workspace', 'Workspace changed. Run a fresh audit before approving or exporting.', 409);
      };
      if (req.method === 'POST' && leaf === 'decision') {
        const payload = record(await body(req));
        const { decision, patchHash } = payload;
        if ((decision !== 'approved' && decision !== 'rejected') || typeof patchHash !== 'string' || !/^[0-9a-f]{64}$/.test(patchHash)) {
          throw new AppError('invalid_decision', 'Provide a valid decision and patch hash.');
        }
        if (decision === 'approved') await checkFresh();
        return send(res, 200, store.decide(id, candidate.id, decision, 'local-reviewer', patchHash));
      }
      if (req.method === 'GET' && leaf === 'patch') {
        if (store.decisions(id)[candidate.id]?.decision !== 'approved') throw new AppError('approval_required', 'Approve the verified candidate before exporting.', 409);
        await checkFresh();
        res.setHeader('content-disposition', 'attachment; filename="' + candidate.id + '.diff"');
        return send(res, 200, candidate.patch, 'text/x-diff; charset=utf-8');
      }
      throw new AppError('method', 'Wrong method for this endpoint.', 405);
    } catch (error) {
      const safe = error instanceof AppError ? error : new AppError('internal', 'The local service could not complete the request.', 500);
      if (!res.headersSent) send(res, safe.status, { error: { code: safe.code, message: safe.message, requestId } });
    } finally {
      if (req.url !== '/health' && req.url !== '/ready') process.stdout.write(JSON.stringify({ event: 'request', requestId,
        method: req.method, status: res.statusCode }) + '\n');
    }
  });
  server.maxRequestsPerSocket = 100;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.trustedContainer ? '0.0.0.0' : '127.0.0.1', () => { server.off('error', reject); resolve(); });
  }).catch(async error => {
    stopping = true;
    if (restart) clearTimeout(restart);
    await worker?.terminate();
    store.close();
    throw error;
  });
  function address() {
    const value = server.address();
    if (!value || typeof value === 'string') throw new Error('Server is not listening.');
    return value;
  }
  return {
    url: 'http://127.0.0.1:' + address().port,
    async close() {
      stopping = true;
      if (restart) clearTimeout(restart);
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      if (worker && worker.threadId !== -1) {
        const current = worker;
        await new Promise<void>(resolve => {
          const timer = setTimeout(() => { void current.terminate(); }, 8_000);
          current.once('exit', () => { clearTimeout(timer); resolve(); });
          current.postMessage('stop');
        });
      }
      store.close();
    }
  };
}
