import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, createRateLimiter } from '../src/handler.mjs';
import { startServer, loadAssets } from '../server.mjs';

const env = { SERPER_API_KEY: 'server-only-secret' };
const clock = () => new Date('2026-11-23T14:00:00.000Z');
const fakeFetch = async () => Response.json({ organic: [{ position: 1, title: 'Výsledek', link: 'https://example.com', snippet: 'Popis' }], ads: [{ title: 'Reklama', link: 'https://ad.example' }] });
const makeHandler = (options = {}) => createHandler({ assets: { '/': { type: 'text/html; charset=utf-8', body: '<h1>Test</h1>' } }, fetchImpl: fakeFetch, clock, ...options });
const post = (body, headers = {}) => new Request('https://app.example/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const download = (data, headers = {}) => new Request('https://app.example/api/export', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://app.example', ...headers },
  body: new URLSearchParams({ export: JSON.stringify(data) }),
});

test('API: vrací správný strukturovaný výstup včetně českého dotazu', async () => {
  const response = await makeHandler()(post({ query: '  české knihy ' }), env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  const data = await response.json();
  assert.equal(data.query, 'české knihy');
  assert.equal(data.source.kind, 'live');
  assert.equal(data.count, 1);
  assert.deepEqual(data.results[0], { position: 1, title: 'Výsledek', url: 'https://example.com/', snippet: 'Popis' });
  assert.equal(data.retrievedAt, clock().toISOString());
});
test('API: veřejná konfigurace nikdy nevydá klíč', async () => {
  const response = await makeHandler()(new Request('https://app.example/api/config'), env);
  const body = await response.text();
  assert.equal(body.includes('server-only-secret'), false);
  assert.equal(JSON.parse(body).configured, true);
});
test('API: chybějící klíč vrací 503, ne podvržené výsledky', async () => {
  const response = await makeHandler()(post({ query: 'test' }), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, 'SEARCH_NOT_CONFIGURED');
});
test('API: ukázka funguje bez klíče a je výslovně označená', async () => {
  const response = await makeHandler()(new Request('https://app.example/api/demo'));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.source.kind, 'demo');
  assert.equal(data.count, data.results.length);
});
test('stažení: soubor je příloha a přesně zachová zobrazené výsledky bez druhého hledání', async () => {
  let calls = 0;
  const handler = makeHandler({ fetchImpl: async (...args) => { calls += 1; return fakeFetch(...args); } });
  const displayed = await (await handler(post({ query: 'české knihy' }), env)).json();
  const response = await handler(download(displayed), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename="google-ceske-knihy-2026-11-23.json"');
  assert.match(response.headers.get('content-type'), /application\/json; charset=utf-8/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const saved = await response.text();
  assert.deepEqual(JSON.parse(saved), displayed);
  assert.match(saved, /české knihy/);
  assert.equal(saved.includes('server-only-secret'), false);
  assert.equal(calls, 1);
});
test('stažení: označenou ukázku i prázdné výsledky lze uložit bez API klíče', async () => {
  const handler = makeHandler();
  const demo = await (await handler(new Request('https://app.example/api/demo'))).json();
  const response = await handler(download(demo));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /filename="ukazka-/);
  assert.deepEqual(await response.json(), demo);
  const empty = { ...demo, count: 0, results: [] };
  assert.deepEqual(await (await handler(download(empty))).json(), empty);
});
test('stažení: odmítá neplatná data, chybnou metodu, cizí origin a příliš velké tělo', async () => {
  const handler = makeHandler();
  const demo = await (await handler(new Request('https://app.example/api/demo'))).json();
  for (const invalid of [null, {}, { ...demo, count: 100 }, { ...demo, retrievedAt: 'x' }, { ...demo, results: [{ ...demo.results[0], url: 'javascript:alert(1)' }] }]) {
    const response = await handler(download(invalid));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'INVALID_EXPORT');
    assert.equal(response.headers.has('content-disposition'), false);
  }
  assert.equal((await handler(download(demo, { Origin: 'https://other.example' }))).status, 403);
  assert.equal((await handler(download(demo, { Origin: 'null' }))).status, 403);
  assert.equal((await handler(download(demo, { 'Content-Type': 'text/plain' }))).status, 415);
  assert.equal((await handler(new Request('https://app.example/api/export'))).status, 405);
  assert.equal((await handler(download('x'.repeat(1024 * 1024)))).status, 413);
});
test('API: odmítá chybný JSON, chybný dotaz a nečekaný content-type', async () => {
  const handler = makeHandler();
  assert.equal((await handler(post('{'), env)).status, 400);
  assert.equal((await handler(post({ query: '' }), env)).status, 400);
  assert.equal((await handler(post({ query: {} }), env)).status, 400);
  assert.equal((await handler(post('x', { 'Content-Type': 'text/plain' }), env)).status, 415);
});
test('API: omezuje skutečnou délku těla a odmítá cizí origin', async () => {
  const handler = makeHandler();
  assert.equal((await handler(post({ query: 'x'.repeat(5000) }), env)).status, 413);
  assert.equal((await handler(post({ query: 'test' }, { Origin: 'https://other.example' }), env)).status, 403);
  assert.equal((await handler(post({ query: 'test' }, { Origin: 'https://app.example' }), env)).status, 200);
});
test('API: chyby poskytovatele nepředávají tajné údaje klientovi', async () => {
  const response = await makeHandler({ fetchImpl: async () => { throw new Error('server-only-secret'); } })(post({ query: 'test' }), env);
  assert.equal(response.status, 502);
  assert.equal((await response.text()).includes('server-only-secret'), false);
});
test('API: limit požadavků vrací 429 a Retry-After', async () => {
  const handler = makeHandler({ rateLimiter: createRateLimiter({ limit: 1 }) });
  assert.equal((await handler(post({ query: 'první' }), env)).status, 200);
  const response = await handler(post({ query: 'druhý' }), env);
  assert.equal(response.status, 429);
  assert.ok(Number(response.headers.get('retry-after')) > 0);
});
test('rate limiter obnoví limit po uplynutí okna', () => {
  let time = 1000;
  const limit = createRateLimiter({ limit: 1, windowMs: 1000, clock: () => time });
  assert.equal(limit(), 0);
  assert.equal(limit(), 1);
  time = 2000;
  assert.equal(limit(), 0);
});
test('HTTP: neznámá adresa, metoda, HTML, HEAD a bezpečnostní hlavičky', async () => {
  const handler = makeHandler();
  assert.equal((await handler(new Request('https://app.example/api/unknown'))).status, 404);
  assert.equal((await handler(new Request('https://app.example/missing'))).status, 404);
  const wrongMethod = await handler(new Request('https://app.example/api/search'));
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'POST');
  const html = await handler(new Request('https://app.example/'));
  assert.equal(await html.text(), '<h1>Test</h1>');
  assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(html.headers.get('referrer-policy'), 'same-origin');
  assert.ok(html.headers.get('content-security-policy'));
  assert.equal(await (await handler(new Request('https://app.example/', { method: 'HEAD' }))).text(), '');
  assert.equal((await handler(new Request('https://app.example/', { method: 'DELETE' }))).status, 405);
});
test('Node integrace: server obslouží HTML, assets a POST se stejným handlerem', async (t) => {
  const server = await startServer({ port: 0, host: '127.0.0.1', env, fetchImpl: fakeFetch });
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const html = await fetch(origin);
  assert.equal(html.status, 200);
  assert.match(await html.text(), /id="query"/);
  const css = await fetch(origin + '/style.css');
  assert.match(css.headers.get('content-type'), /text\/css/);
  const response = await fetch(origin + '/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ query: 'české knihy' }) });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.query, 'české knihy');
  const attachment = await fetch(origin + '/api/export', { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ export: JSON.stringify(data) }) });
  assert.equal(attachment.status, 200);
  assert.match(attachment.headers.get('content-disposition'), /^attachment;/);
  assert.deepEqual(await attachment.json(), data);
  assert.equal(Object.keys(await loadAssets()).length, 6);
});
