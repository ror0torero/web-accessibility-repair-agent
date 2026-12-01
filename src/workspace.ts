import { createHash } from 'node:crypto';
import { constants, lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { AppError, limits } from './model.ts';
import type { Action, Intent, JobRequest, Route } from './model.ts';

export const sha = (input: string) => createHash('sha256').update(input).digest('hex');
const routePattern = /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/;
const idPattern = /^[A-Za-z][\w:.-]{0,79}$/;
const actions = new Set<Action>(['associate-label', 'name-button', 'set-language', 'native-button']);

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new AppError('invalid_input', 'Expected an object.');
  }
  return value as Record<string, unknown>;
}

export function requestFrom(value: unknown): JobRequest {
  const data = record(value);
  const { workspace, route, state = 'default', viewport = 'desktop', planner = 'deterministic' } = data;
  if (typeof workspace !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(workspace)
    || typeof route !== 'string' || route.length > 120 || !routePattern.test(route)
    || (state !== 'default' && state !== 'details-open')
    || (viewport !== 'desktop' && viewport !== 'narrow')
    || (planner !== 'deterministic' && planner !== 'optional')
    || Object.keys(data).some(key => !['workspace', 'route', 'state', 'viewport', 'planner'].includes(key))) {
    throw new AppError('invalid_request', 'Select a registered workspace, valid route, state and viewport.');
  }
  return { workspace, route, state, viewport, planner };
}

function parseIntent(value: unknown): Intent {
  const data = record(value);
  const { action, target, reference, name } = data;
  if (typeof action !== 'string' || !actions.has(action as Action)
    || typeof target !== 'string' || !idPattern.test(target)
    || (reference !== undefined && (typeof reference !== 'string' || !idPattern.test(reference)))
    || (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 100))) {
    throw new AppError('invalid_manifest', 'A repair intent has an invalid action, ID, or name.');
  }
  return { action: action as Action, target, reference, name };
}

function inside(root: string, file: string) {
  const relative = path.relative(root, file);
  return Boolean(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

async function readBounded(root: string, relative: string, max: number) {
  const parts = relative.split('/');
  if (parts.some(part => part === '..' || part === '.' || !/^[\w.-]+$/.test(part)
    || part.endsWith('.') || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw new AppError('invalid_path', 'Use ordinary relative file paths.');
  }
  let target = root;
  for (const part of parts) {
    target = path.join(target, part);
    if ((await lstat(target)).isSymbolicLink()) throw new AppError('unsafe_path', 'Symbolic links are excluded.');
  }
  if (!inside(root, await realpath(target))) throw new AppError('unsafe_path', 'File is outside the selected workspace.');
  const before = await lstat(target);
  if (!before.isFile() || before.size > max || before.nlink !== 1) {
    throw new AppError('unsafe_file', 'Expected a bounded regular file with one link.');
  }
  const flags = constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW);
  const file = await open(target, flags);
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > max || stats.ino !== before.ino || stats.dev !== before.dev) {
      throw new AppError('unsafe_file', 'File changed while it was being opened.');
    }
    const bytes = Buffer.alloc(max + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > max) throw new AppError('source_too_large', 'File exceeds the workspace size limit.');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
  } finally { await file.close(); }
}

export interface Snapshot {
  route: Route;
  source: string;
  hash: string;
}

export async function listRoutes(root: string): Promise<Route[]> {
  const manifest = record(JSON.parse(await readBounded(await realpath(root), '.a11y-agent.json', limits.manifestBytes)));
  if (!Array.isArray(manifest.routes) || !manifest.routes.length || manifest.routes.length > limits.routes) {
    throw new AppError('invalid_manifest', 'Declare between 1 and 12 routes.');
  }
  const routes: Route[] = manifest.routes.map(item => {
    const data = record(item);
    const spec = requestFrom({ workspace: 'workspace', route: data.route, state: data.state, viewport: data.viewport });
    if (typeof data.file !== 'string' || !/\.(html|tsx)$/.test(data.file)
      || (data.language !== undefined && data.language !== 'en' && data.language !== 'hi')
      || (data.intents !== undefined && (!Array.isArray(data.intents) || data.intents.length > 24))) {
      throw new AppError('invalid_manifest', 'Routes require a relative HTML or TSX file and bounded intents.');
    }
    return { route: spec.route, state: spec.state, viewport: spec.viewport, file: data.file,
      language: data.language, intents: (data.intents as unknown[] | undefined ?? []).map(parseIntent) };
  });
  if (new Set(routes.map(route => JSON.stringify([route.route, route.state, route.viewport]))).size !== routes.length) {
    throw new AppError('invalid_manifest', 'Route, state and viewport combinations must be unique.');
  }
  return routes;
}

export async function snapshot(workspaces: Map<string, string>, request: JobRequest): Promise<Snapshot> {
  const root = workspaces.get(request.workspace);
  if (!root) throw new AppError('workspace_missing', 'Workspace is not registered.', 404);
  const resolved = await realpath(root);
  const routes = await listRoutes(resolved);
  const route = routes.find(item => item.route === request.route && item.state === request.state && item.viewport === request.viewport);
  if (!route) throw new AppError('route_missing', 'Route, state and viewport are not declared together.', 404);
  const source = await readBounded(resolved, route.file, limits.sourceBytes);
  return { route, source, hash: sha(JSON.stringify({ routes, file: route.file, source })) };
}

export function workspaceMap(fixtures: string, args: string[]) {
  const entries = new Map([['fixtures', path.resolve(fixtures)]]);
  for (const arg of args) {
    const match = /^([a-z][a-z0-9-]{0,63})=(.+)$/.exec(arg);
    if (!match || entries.has(match[1])) throw new AppError('workspace_registration', 'Register unique workspaces as name=path.');
    entries.set(match[1], path.resolve(match[2]));
  }
  return entries;
}
