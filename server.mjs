import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { createHandler } from './src/handler.mjs';

export async function loadAssets() {
  const assets = {};
  for (const [name, type] of Object.entries({ 'index.html': 'text/html; charset=utf-8', 'style.css': 'text/css; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8', 'export.js': 'text/javascript; charset=utf-8', 'config.js': 'text/javascript; charset=utf-8', 'favicon.svg': 'image/svg+xml' })) {
    assets[name === 'index.html' ? '/' : '/' + name] = { body: await readFile(new URL('./' + name, import.meta.url), 'utf8'), type };
  }
  return assets;
}

export async function startServer({ port = Number(process.env.PORT || 3000), host = process.env.HOST || '0.0.0.0', env = process.env, fetchImpl = fetch } = {}) {
  const handler = createHandler({ assets: await loadAssets(), fetchImpl });
  const server = createServer(async (incoming, outgoing) => {
    try {
      const protocol = incoming.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      const origin = env.APP_ORIGIN || protocol + '://' + (incoming.headers.host || 'localhost:' + server.address().port);
      const url = new URL(incoming.url || '/', origin);
      const init = { method: incoming.method, headers: incoming.headers };
      if (!['GET', 'HEAD'].includes(incoming.method)) { init.body = Readable.toWeb(incoming); init.duplex = 'half'; }
      const response = await handler(new Request(url, init), env);
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      outgoing.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      outgoing.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Požadavek se nepodařilo zpracovat.' } }));
    }
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : undefined;
  };
  const options = {};
  if (option('--port')) options.port = Number(option('--port'));
  if (option('--host')) options.host = option('--host');
  const server = await startServer(options);
  console.log('Local: http://localhost:' + server.address().port);
  const stop = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 5000).unref(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
