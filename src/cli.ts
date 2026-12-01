import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { defaultAddress, request, waitForJob } from './client.ts';
import type { Report } from './model.ts';

const [command, first, second, third, fourth, fifth] = process.argv.slice(2);
const pathFor = (id?: string) => {
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('A job ID is required.');
  return '/api/jobs/' + id;
};
const format = (value: unknown) => JSON.stringify(value, null, 2);
const output = async (data: string, filename?: string) => {
  if (filename) await writeFile(filename, data, { flag: 'wx' });
  else process.stdout.write(data.endsWith('\n') ? data : data + '\n');
};
const post = (route: string, body?: object, key = randomUUID()) => request(defaultAddress, route, { method: 'POST',
  body: body ? JSON.stringify(body) : undefined, headers: { 'idempotency-key': key } });
switch (command) {
  case 'fixtures': await output(format(await request(defaultAddress, '/api/workspaces'))); break;
  case 'jobs': await output(format(await request(defaultAddress, '/api/jobs'))); break;
  case 'run': {
    const result = await post('/api/jobs', { workspace: second ?? 'fixtures', route: first ?? '/label',
      state: third ?? 'default', viewport: fourth ?? 'desktop', planner: fifth ?? 'deterministic' }) as { job: { id: string } };
    console.log(result.job.id);
    const job = await waitForJob(defaultAddress, result.job.id);
    if (job.state !== 'completed') throw new Error(format(job));
    break;
  }
  case 'inspect': await output(format(await request(defaultAddress, pathFor(first)))); break;
  case 'findings': await output(format((await request<Report>(defaultAddress, pathFor(first) + '/report')).baseline.findings)); break;
  case 'report': await output(format(await request(defaultAddress, pathFor(first) + '/report')), second); break;
  case 'patch': await output(await request<string>(defaultAddress, pathFor(first) + '/candidates/' + second + '/patch'), third); break;
  case 'approve':
  case 'reject': {
    const p = pathFor(first);
    const candidate = (await request<Report>(defaultAddress, p + '/report')).candidates.find(entry => entry.id === second);
    if (!candidate) throw new Error('Candidate ID was not found.');
    await output(format(await post(p + '/candidates/' + candidate.id + '/decision',
      { decision: command === 'approve' ? 'approved' : 'rejected', patchHash: candidate.patchHash })));
    break;
  }
  case 'cancel': await output(format(await post(pathFor(first) + '/cancel'))); break;
  case 'replay': await output(format(await post(pathFor(first) + '/replay'))); break;
  case 'evaluate': await import('./evaluate.ts'); break;
  default: console.log('Commands: fixtures, jobs, run [route workspace state viewport planner], inspect JOB, findings JOB, report JOB [FILE], approve|reject JOB CANDIDATE, patch JOB CANDIDATE [FILE], cancel JOB, replay JOB, evaluate');
}
