import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handler.mjs';
import { isAllowedOrigin } from '../src/cors.mjs';

const origin = 'https://kamil-example.github.io';
const env = { SERPER_API_KEY: 'server-only-secret' };
const makeHandler = () => createHandler({
  assets: { '/': { body: '<h1>Google výsledky do JSON</h1>', type: 'text/html' } },
  fetchImpl: async () => Response.json({ organic: [{ title: 'Výsledek', link: 'https://example.com', snippet: 'Popis', position: 1 }] }),
});
const request = (path, options = {}) => new Request('https://api.example' + path, { ...options, headers: { Origin: origin, ...options.headers } });

test('Pages: povoluje HTTPS github.io a odmítá podobné cizí domény', () => {
  assert.equal(isAllowedOrigin(origin, 'https://api.example'), true);
  for (const invalid of ['http://kamil-example.github.io', 'https://kamil-example.github.io.attacker.test', 'https://github.io', 'null']) {
    assert.equal(isAllowedOrigin(invalid, 'https://api.example'), false);
  }
  assert.equal(isAllowedOrigin('https://api.example', 'https://api.example'), true);
});

test('Pages: předběžný požadavek pro hledání povolí POST a Content-Type', async () => {
  const response = await makeHandler()(request('/api/search', { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } }), env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.match(response.headers.get('access-control-allow-methods'), /POST/);
  assert.equal(response.headers.get('vary'), 'Origin');
  assert.equal(response.headers.has('access-control-allow-credentials'), false);
});

test('Pages: konfigurace je čitelná přes CORS a nevrací API klíč', async () => {
  const response = await makeHandler()(request('/api/config'), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  const body = await response.text();
  assert.equal(JSON.parse(body).configured, true);
  assert.equal(body.includes(env.SERPER_API_KEY), false);
});

test('Pages: živý POST vrátí strukturované výsledky s CORS', async () => {
  const response = await makeHandler()(request('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'české knihy' }) }), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  const body = await response.json();
  assert.equal(body.query, 'české knihy');
  assert.equal(body.source.kind, 'live');
  assert.equal(body.count, 1);
});

test('Pages: stažení přes cizí formulář zachová data a vytvoří přílohu', async () => {
  const handler = makeHandler();
  const data = await (await handler(request('/api/demo'))).json();
  const response = await handler(request('/api/export', { method: 'POST', body: new URLSearchParams({ export: JSON.stringify(data) }) }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.match(response.headers.get('content-disposition'), /^attachment;/);
  assert.deepEqual(await response.json(), data);
});

test('Pages: chyby mají CORS hlavičky a lze je zobrazit uživateli', async () => {
  const response = await makeHandler()(request('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: '' }) }), env);
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.equal((await response.json()).error.code, 'INVALID_QUERY');
});

test('Pages: vlastní seznam originů může omezit přístup na konkrétní web', async () => {
  const restricted = { ...env, ALLOWED_ORIGINS: 'https://my-page.github.io, https://custom.example' };
  const handler = makeHandler();
  const denied = await handler(request('/api/config'), restricted);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.has('access-control-allow-origin'), false);
  const allowed = await handler(request('/api/config', { headers: { Origin: 'https://my-page.github.io' } }), restricted);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://my-page.github.io');
});

test('Pages: předběžný požadavek odmítne cizí hlavičky, metody a adresy', async () => {
  const handler = makeHandler();
  for (const [path, headers] of [
    ['/api/search', { 'Access-Control-Request-Method': 'DELETE' }],
    ['/api/search', { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization' }],
    ['/api/missing', { 'Access-Control-Request-Method': 'GET' }],
  ]) {
    assert.equal((await handler(request(path, { method: 'OPTIONS', headers }), env)).status, 403);
  }
});
