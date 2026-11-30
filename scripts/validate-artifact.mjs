import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workerPath = new URL('../dist/server/index.js', import.meta.url);
const source = await readFile(workerPath, 'utf8');
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const workerModule = await import(moduleUrl);
assert.equal(typeof workerModule.default?.fetch, 'function');
console.log('Worker je platný ES modul s fetch handlerem.');
