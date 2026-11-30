import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SearchError, normalizeQuery, readConfig, normalizeOrganicResults, searchGoogle, makeExport } from '../src/search.mjs';
import { serializeExport, exportFilename } from '../export.js';

const fixture = JSON.parse(await readFile(new URL('./fixtures/serper.json', import.meta.url), 'utf8'));
const config = readConfig({ SERPER_API_KEY: 'unit-test-secret' });
const now = new Date('2026-11-23T14:00:00.000Z');
const expected = [
  { position: 1, title: 'České knihy', url: 'https://example.com/knihy', snippet: 'Knihy v češtině — ukázková odpověď poskytovatele.' },
  { position: 2, title: 'Katalog knih', url: 'https://example.org/katalog', snippet: 'Přehled knih a autorů.' },
];

test('dotaz: ořeže mezery, sjednotí whitespace a zachová češtinu', () => {
  assert.equal(normalizeQuery('  české\n  knihy  '), 'české knihy');
});
test('dotaz: odmítne prázdný, příliš dlouhý a ne-textový vstup', () => {
  for (const value of ['', '   ', 'x'.repeat(201), null, undefined, 12, {}, [], '\u0000']) {
    assert.throws(() => normalizeQuery(value), (e) => e instanceof SearchError && e.status === 400);
  }
  assert.equal(normalizeQuery('x'.repeat(200)).length, 200);
});
test('konfigurace: rozlišuje oba poskytovatele a nenastavený klíč', () => {
  assert.equal(readConfig({}).configured, false);
  assert.equal(readConfig({ SERPER_API_KEY: ' ' }).configured, false);
  assert.equal(config.configured, true);
  assert.equal(readConfig({ SEARCH_PROVIDER: 'serpapi', SERPAPI_API_KEY: 'abc' }).configured, true);
  assert.equal(readConfig({ SEARCH_PROVIDER: 'neexistuje', SERPER_API_KEY: 'abc' }).configured, false);
});
test('výstup: přesně odpovídá očekávaným organickým výsledkům, reklama se neexportuje', () => {
  const results = normalizeOrganicResults(fixture, 'serper');
  assert.deepEqual(results, expected);
  assert.equal(JSON.stringify(results).includes('PLACENÁ REKLAMA'), false);
  assert.equal(JSON.stringify(results).includes('Další modul stránky'), false);
});
test('výstup: umí formát SerpApi a prázdné výsledky', () => {
  assert.deepEqual(normalizeOrganicResults({ organic_results: fixture.organic }, 'serpapi'), expected);
  assert.deepEqual(normalizeOrganicResults({ organic: [] }, 'serper'), []);
  assert.deepEqual(normalizeOrganicResults({}, 'serper'), []);
  assert.throws(() => normalizeOrganicResults({ organic: {} }, 'serper'), { code: 'INVALID_UPSTREAM_DATA' });
});
test('výstup: odmítá nebezpečné či neplatné adresy a neúplné záznamy', () => {
  const rows = [null, {}, { title: 'x', link: 'javascript:alert(1)' }, { title: 'x', link: 'data:text/html,x' }, { title: 'x', link: 'není URL' }, { title: '', link: 'https://example.com' }, { title: 'x', link: 'https://user:secret@example.com' }, { title: '  Platný  ', link: 'https://example.com', snippet: null }];
  assert.deepEqual(normalizeOrganicResults({ organic: rows }, 'serper'), [{ position: 8, title: 'Platný', url: 'https://example.com/', snippet: '' }]);
});
test('Serper: jediný požadavek na první stránku s českou lokalizací a klíčem v hlavičce', async () => {
  const calls = [];
  const results = await searchGoogle('české knihy', config, { fetchImpl: async (url, init) => {
    calls.push({ url, init });
    return Response.json(fixture);
  } });
  assert.deepEqual(results, expected);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://google.serper.dev/search');
  assert.equal(calls[0].init.headers['X-API-KEY'], 'unit-test-secret');
  assert.deepEqual(JSON.parse(calls[0].init.body), { q: 'české knihy', gl: 'cz', hl: 'cs', num: 10, page: 1 });
});
test('SerpApi: první stránka start=0, bez následování odkazu na další stránku', async () => {
  let calls = 0;
  const results = await searchGoogle('české knihy', readConfig({ SEARCH_PROVIDER: 'serpapi', SERPAPI_API_KEY: 'test' }), { fetchImpl: async (url) => {
    calls += 1;
    assert.equal(url.origin, 'https://serpapi.com');
    assert.equal(url.searchParams.get('start'), '0');
    assert.equal(url.searchParams.get('engine'), 'google');
    assert.equal(url.searchParams.get('q'), 'české knihy');
    return Response.json({ organic_results: fixture.organic, serpapi_pagination: { next: 'https://example.com/never-follow' } });
  } });
  assert.deepEqual(results, expected);
  assert.equal(calls, 1);
});
test('nenastavený klíč: služba vrátí 503 a vůbec nevolá poskytovatele', async () => {
  let called = false;
  await assert.rejects(searchGoogle('test', readConfig({}), { fetchImpl: async () => { called = true; } }), { code: 'SEARCH_NOT_CONFIGURED', status: 503 });
  assert.equal(called, false);
});
test('chyby poskytovatele: správný typ chyby bez cizí zprávy a bez úniku klíče', async () => {
  for (const [status, code, expectedStatus] of [[401, 'PROVIDER_AUTH_ERROR', 502], [403, 'PROVIDER_AUTH_ERROR', 502], [402, 'PROVIDER_LIMIT', 503], [429, 'PROVIDER_LIMIT', 503], [500, 'UPSTREAM_UNAVAILABLE', 502]]) {
    await assert.rejects(searchGoogle('test', config, { fetchImpl: async () => new Response('unit-test-secret', { status }) }), (e) => e.code === code && e.status === expectedStatus && !e.message.includes('unit-test-secret'));
  }
});
test('nečitelná, chybová a neplatná odpověď poskytovatele jsou ošetřené', async () => {
  for (const response of [new Response('<html>chyba</html>'), Response.json(null), Response.json([]), Response.json({ error: 'unit-test-secret' }), Response.json({ statusCode: 400 })]) {
    await assert.rejects(searchGoogle('test', config, { fetchImpl: async () => response }), (e) => e instanceof SearchError && !e.message.includes('unit-test-secret'));
  }
});
test('nedostupná síť a vypršení času mají odlišné chyby', async () => {
  await assert.rejects(searchGoogle('test', config, { fetchImpl: async () => { throw new TypeError('tajný detail'); } }), { code: 'UPSTREAM_UNAVAILABLE', status: 502 });
  await assert.rejects(searchGoogle('test', config, { fetchImpl: async () => { throw new DOMException('timeout', 'TimeoutError'); } }), { code: 'UPSTREAM_TIMEOUT', status: 504 });
});
test('JSON export: přesné schéma, počet, UTF-8 text a round-trip', () => {
  const output = makeExport('české knihy', expected, 'serper', { now });
  assert.deepEqual(output, { schemaVersion: 1, query: 'české knihy', searchEngine: 'google', source: { kind: 'live', provider: 'serper' }, page: 1, country: 'cz', language: 'cs', retrievedAt: now.toISOString(), count: 2, results: expected });
  assert.deepEqual(JSON.parse(serializeExport(output)), output);
  assert.equal(output.count, output.results.length);
  assert.equal(exportFilename(output), 'google-ceske-knihy-2026-11-23.json');
});
test('ukázku nelze zaměnit za živé hledání v exportu ani v názvu souboru', () => {
  const data = makeExport('test', expected, 'fixture', { now, demo: true });
  assert.equal(data.source.kind, 'demo');
  assert.match(data.source.warning, /Nejde o aktuální/);
  assert.match(exportFilename(data), /^ukazka-/);
});
test('export: prázdný výsledek je platný JSON a název souboru neobsahuje cestu', () => {
  const data = makeExport('../../?*你好', [], 'serper', { now });
  assert.deepEqual(JSON.parse(serializeExport(data)).results, []);
  assert.equal(data.count, 0);
  assert.equal(exportFilename(data), 'google-vysledky-2026-11-23.json');
});
