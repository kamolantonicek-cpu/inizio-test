import { build } from 'esbuild';
import { mkdir, rm } from 'node:fs/promises';
import { loadAssets } from '../server.mjs';

await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
await mkdir(new URL('../dist/server/', import.meta.url), { recursive: true });
const assets = await loadAssets();
await build({
  entryPoints: ['worker/index.js'], outfile: 'dist/server/index.js', bundle: true,
  format: 'esm', platform: 'browser', target: 'es2022', minify: false,
  plugins: [{ name: 'app-assets', setup(plugin) {
    plugin.onResolve({ filter: /^app-assets$/ }, () => ({ path: 'app-assets', namespace: 'inline-assets' }));
    plugin.onLoad({ filter: /.*/, namespace: 'inline-assets' }, () => ({ contents: 'export default ' + JSON.stringify(assets), loader: 'js' }));
  } }],
});
console.log('Worker sestaven: dist/server/index.js');
