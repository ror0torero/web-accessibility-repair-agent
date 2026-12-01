import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

let failures = 0;
async function walk(directory) {
  for (const child of await readdir(directory, { withFileTypes: true })) {
    const name = path.join(directory, child.name);
    if (child.isDirectory()) {
      await walk(name);
      continue;
    }
    if (!/\.(?:ts|js|mjs)$/.test(name)) continue;
    const code = await readFile(name, 'utf8');
    if (/[^\S\r\n]+\r?$/m.test(code) || !code.endsWith('\n') || code.includes('\t')) {
      console.error(name + ' has trailing whitespace, tabs or a missing final newline');
      failures++;
    }
    const result = spawnSync(process.execPath, ['--check', name], { encoding: 'utf8' });
    if (result.status !== 0) {
      console.error(result.stderr || result.error?.message);
      failures++;
    }
  }
}
for (const directory of ['src','test','dashboard','scripts']) await walk(directory);
if (failures) process.exitCode = 1;
