export const defaultAddress = 'http://127.0.0.1:' + (process.env.A11Y_PORT ?? '4317');

export async function request<T>(base: string, path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(base + path, { ...options, signal: options.signal ?? AbortSignal.timeout(8_000),
    headers: { 'x-a11y-local': '1', ...(options.body ? { 'content-type': 'application/json' } : {}), ...options.headers } });
  const data = response.headers.get('content-type')?.startsWith('application/json') ? await response.json() : await response.text();
  if (!response.ok) throw Object.assign(new Error(data.error?.message ?? 'HTTP ' + response.status), { status: response.status, detail: data });
  return data as T;
}

export async function waitForJob(base: string, id: string, timeout = 300_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const job = await request<{ state: string; error?: string }>(base, '/api/jobs/' + id);
    if (['completed', 'failed', 'cancelled'].includes(job.state)) return job;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error('Audit is still pending after the wait budget.');
}
