import { limits } from './model.ts';
import type { Candidate } from './model.ts';

export interface Option { id: string; action: string; rule: string }
export type Provider = (options: readonly Option[], signal: AbortSignal) => Promise<unknown>;
export type PlannerResult = { indexes: number[]; kind: Candidate['planner']; note: string };

export async function select(options: Option[], optional: boolean, provider?: Provider, signal?: AbortSignal): Promise<PlannerResult> {
  const deterministic = options.slice(0, limits.proposals).map((_, i) => i);
  if (!optional || !options.length) return { indexes: deterministic, kind: 'deterministic', note: 'Rule registry order.' };
  if (!provider) return { indexes: deterministic, kind: 'fallback', note: 'No provider configured.' };
  const timeout = AbortSignal.any([AbortSignal.timeout(limits.providerMs), ...(signal ? [signal] : [])]);
  let listener: (() => void) | undefined;
  try {
    timeout.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      listener = () => reject(timeout.reason);
      timeout.addEventListener('abort', listener, { once: true });
    });
    const result = await Promise.race([provider(options, timeout), aborted]);
    if (!result || typeof result !== 'object' || Object.keys(result).some(key => key !== 'ids')) throw new Error('format');
    const ids = (result as { ids?: unknown }).ids;
    if (!Array.isArray(ids) || ids.length > limits.proposals || new Set(ids).size !== ids.length
      || ids.some(id => typeof id !== 'string' || !options.some(option => option.id === id))) throw new Error('format');
    return { indexes: ids.map(id => options.findIndex(option => option.id === id)), kind: 'provider', note: 'Selected allowed actions.' };
  } catch {
    signal?.throwIfAborted();
    return { indexes: deterministic, kind: 'fallback', note: timeout.aborted ? 'Provider timed out.' : 'Provider failed or returned invalid output.' };
  } finally {
    if (listener) timeout.removeEventListener('abort', listener);
  }
}

export function configuredProvider(endpoint?: string, token?: string): Provider | undefined {
  if (!endpoint || !token) return undefined;
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw new Error('Planner endpoint must be an explicit HTTPS URL.');
  return async (options, signal) => {
    const response = await fetch(url, { method: 'POST', redirect: 'error', signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ schema: 1, options: options.map(({ id, action, rule }) => ({ id, action, rule })) }) });
    if (!response.ok || !response.body) throw new Error('Provider unavailable.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    let body = '';
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > 4096) throw new Error('Provider output exceeded its budget.');
        body += decoder.decode(chunk.value, { stream: true });
      }
      return JSON.parse(body + decoder.decode()) as unknown;
    } finally { await reader.cancel().catch(() => {}); }
  };
}
