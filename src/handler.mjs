import { SearchError, normalizeQuery, readConfig, searchGoogle, makeExport } from './search.mjs';
import { DEMO_QUERY, DEMO_RESULTS } from './demo.mjs';
import { parseDownload } from './download.mjs';
import { isAllowedOrigin, corsHeaders } from './cors.mjs';
import { serializeExport, exportFilename } from '../export.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'",
};
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
}

async function readBody(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) throw new SearchError('INVALID_JSON', 'Chybí tělo požadavku.', 400);
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) { await reader.cancel(); throw new SearchError('BODY_TOO_LARGE', 'Požadavek je příliš velký.', 413); }
    chunks.push(value);
  }
  const bodyBytes = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { bodyBytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bodyBytes);
}


export function createRateLimiter({ limit = 20, windowMs = 60000, clock = () => Date.now() } = {}) {
  let start = clock();
  let used = 0;
  return () => {
    const now = clock();
    if (now - start >= windowMs) { start = now; used = 0; }
    if (used >= limit) return Math.max(1, Math.ceil((start + windowMs - now) / 1000));
    used += 1;
    return 0;
  };
}


export function createHandler({ assets, fetchImpl = fetch, clock = () => new Date(), rateLimiter = createRateLimiter() }) {
  const handleRequest = async function handle(request, env = {}) {
    const url = new URL(request.url);
    const config = readConfig(env);
    const pathname = url.pathname;
    const method = request.method;
    try {
      if (pathname === '/api/health' && method === 'GET') return json({ status: 'ok' });
      if (pathname === '/api/config' && method === 'GET') return json({ configured: config.configured, provider: config.provider, demoAvailable: true, country: 'cz', language: 'cs' });
      if (pathname === '/api/demo' && method === 'GET') return json(makeExport(DEMO_QUERY, DEMO_RESULTS, 'fixture', { now: clock(), demo: true }));
      if (pathname === '/api/export') {
        if (method !== 'POST') return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Použijte tlačítko Stáhnout JSON v aplikaci.' } }, 405, { Allow: 'POST' });
        if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/x-www-form-urlencoded')) throw new SearchError('INVALID_CONTENT_TYPE', 'Export musí být odeslán formulářem.', 415);
        const form = new URLSearchParams(await readBody(request, 1024 * 1024));
        const data = parseDownload(form.get('export'));
        return new Response(serializeExport(data), { headers: {
          ...SECURITY_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="' + exportFilename(data) + '"',
          'Cache-Control': 'no-store',
        } });
      }
      if (pathname === '/api/search') {
        if (method !== 'POST') return json({ error: { code: 'METHOD_NOT_ALLOWED', message: 'Použijte metodu POST.' } }, 405, { Allow: 'POST' });
        if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) throw new SearchError('INVALID_CONTENT_TYPE', 'Požadavek musí mít formát JSON.', 415);
        const bodyText = await readBody(request, 4096);
        let body;
        try { body = JSON.parse(bodyText); } catch { throw new SearchError('INVALID_JSON', 'Požadavek není platný JSON.', 400); }
        const query = normalizeQuery(body?.query);
        if (!config.configured) throw new SearchError('SEARCH_NOT_CONFIGURED', 'Živé vyhledávání zatím není připojené. Na serveru je potřeba nastavit vyhledávací API klíč.', 503);
        const retryAfter = rateLimiter();
        if (retryAfter) return json({ error: { code: 'RATE_LIMITED', message: 'Příliš mnoho hledání za sebou. Počkejte prosím chvíli.' } }, 429, { 'Retry-After': String(retryAfter) });
        const results = await searchGoogle(query, config, { fetchImpl });
        return json(makeExport(query, results, config.provider, { now: clock() }));
      }
      if (pathname.startsWith('/api/')) return json({ error: { code: 'NOT_FOUND', message: 'Tato adresa neexistuje.' } }, 404);
      const asset = assets[pathname];
      if (!asset) return new Response('Stránka nebyla nalezena.', { status: 404, headers: SECURITY_HEADERS });
      if (!['GET', 'HEAD'].includes(method)) return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, Allow: 'GET, HEAD' } });
      return new Response(method === 'HEAD' ? null : asset.body, { headers: { ...SECURITY_HEADERS, 'Content-Type': asset.type, 'Cache-Control': 'no-cache' } });
    } catch (error) {
      if (error instanceof SearchError) return json({ error: { code: error.code, message: error.message } }, error.status);
      return json({ error: { code: 'INTERNAL_ERROR', message: 'Došlo k neočekávané chybě. Zkuste to prosím znovu.' } }, 500);
    }
  };
  return async function handleWithCors(request, env = {}) {
    const pathname = new URL(request.url).pathname;
    const origin = request.headers.get('origin');
    if (!pathname.startsWith('/api/')) return handleRequest(request, env);
    if (!isAllowedOrigin(origin, request.url, env)) {
      return json({ error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Tento požadavek není povolen.' } }, 403);
    }
    const crossOrigin = origin && origin !== new URL(request.url).origin;
    if (request.method === 'OPTIONS') {
      const routes = ['/api/search', '/api/export', '/api/config', '/api/demo', '/api/health'];
      const method = request.headers.get('access-control-request-method');
      const headers = (request.headers.get('access-control-request-headers') || '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);
      const expectedMethod = ['/api/search', '/api/export'].includes(pathname) ? 'POST' : 'GET';
      if (!routes.includes(pathname) || (method && method !== expectedMethod) || headers.some((value) => value !== 'content-type')) {
        return json({ error: { code: 'PREFLIGHT_NOT_ALLOWED', message: 'Tento požadavek není povolen.' } }, 403);
      }
      return new Response(null, { status: 204, headers: crossOrigin ? corsHeaders(origin) : {} });
    }
    const response = await handleRequest(request, env);
    if (!crossOrigin) return response;
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(corsHeaders(origin))) headers.set(name, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };
}
