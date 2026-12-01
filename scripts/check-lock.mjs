import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const get = async filename => JSON.parse(await readFile(new URL('../' + filename, import.meta.url), 'utf8'));
const manifest = await get('package.json');
const lock = await get('package-lock.json');
assert.equal(lock.lockfileVersion, 3);
assert.equal(lock.packages[''].name, manifest.name);
for (const field of ['dependencies', 'devDependencies', 'engines']) {
  assert.deepEqual(lock.packages[''][field], manifest[field]);
}
for (const [name, version] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
  assert.equal(lock.packages['node_modules/' + name].version, version);
}
for (const [name, info] of Object.entries(lock.packages)) {
  if (!name) continue;
  assert.equal(new URL(info.resolved).origin, 'https://registry.npmjs.org');
  assert.match(info.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
}
console.log('Dependency lock structure matches the package manifest.');
