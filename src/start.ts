import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { serve } from './server.ts';
import { workspaceMap } from './workspace.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.A11Y_PORT ?? 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Choose a local port between 1024 and 65535.');
const trustedContainer = process.env.A11Y_TRUSTED_CONTAINER === '1';
const fixtureMode = trustedContainer || process.env.A11Y_FIRST_PARTY_FIXTURES === '1';
if (fixtureMode && process.argv.length > 2) throw new Error('Fixture-only mode excludes additional workspaces.');
const workspaces = workspaceMap(path.join(root, 'fixtures', 'demo'), process.argv.slice(2));
const app = await serve({ port, data: path.resolve(process.env.A11Y_DATA ?? '.a11y-data'),
  workspaces, browserPath: chromium.executablePath(), trustedContainer });
console.log('Review dashboard available at ' + app.url);
for (const event of ['SIGINT', 'SIGTERM'] as const) process.once(event, () => { void app.close(); });
