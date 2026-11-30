export class SearchError extends Error {
  constructor(code, message, status = 502) {
    super(message);
    this.name = 'SearchError';
    this.code = code;
    this.status = status;
  }
}

export const SEARCH_SETTINGS = Object.freeze({ country: 'cz', language: 'cs', page: 1, limit: 10 });

export function normalizeQuery(value) {
  if (typeof value !== 'string') throw new SearchError('INVALID_QUERY', 'Zadejte hledaný výraz jako text.', 400);
  const query = value.trim().replace(/\s+/gu, ' ');
  if (!query || query.length > 200 || /[\u0000-\u001f\u007f]/u.test(query)) {
    throw new SearchError('INVALID_QUERY', 'Hledaný výraz musí mít 1 až 200 znaků.', 400);
  }
  return query;
}

export function readConfig(env = {}) {
  const provider = String(env.SEARCH_PROVIDER || 'serper').trim().toLowerCase();
  const keyName = provider === 'serpapi' ? 'SERPAPI_API_KEY' : 'SERPER_API_KEY';
  const supported = ['serper', 'serpapi'].includes(provider);
  const apiKey = String(env[keyName] || '').trim();
  return { provider, apiKey, configured: supported && Boolean(apiKey) };
}


export function normalizeOrganicResults(payload, provider) {
  const rows = provider === 'serpapi' ? payload.organic_results : payload.organic;
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) throw new SearchError('INVALID_UPSTREAM_DATA', 'Vyhledávač vrátil neočekávaný formát výsledků.');
  return rows.flatMap((row, index) => {
    if (!row || typeof row.title !== 'string' || typeof row.link !== 'string') return [];
    let url;
    try { url = new URL(row.link); } catch { return []; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return [];
    const title = row.title.trim();
    if (!title) return [];
    return [{
      position: Number.isInteger(row.position) && row.position > 0 ? row.position : index + 1,
      title,
      url: url.href,
      snippet: typeof row.snippet === 'string' ? row.snippet.trim() : '',
    }];
  });
}

export async function searchGoogle(query, config, { fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  if (!config.configured) throw new SearchError('SEARCH_NOT_CONFIGURED', 'Živé vyhledávání zatím není připojené. Na serveru je potřeba nastavit vyhledávací API klíč.', 503);
  const signal = AbortSignal.timeout(timeoutMs);
  let response;
  try {
    if (config.provider === 'serper') {
      response = await fetchImpl('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-KEY': config.apiKey },
        body: JSON.stringify({ q: query, gl: 'cz', hl: 'cs', num: 10, page: 1 }),
        signal,
      });
    } else {
      const url = new URL('https://serpapi.com/search.json');
      for (const [key, value] of Object.entries({ engine: 'google', q: query, gl: 'cz', hl: 'cs', start: '0', api_key: config.apiKey })) url.searchParams.set(key, value);
      response = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal });
    }
  } catch (error) {
    if (signal.aborted || ['TimeoutError', 'AbortError'].includes(error?.name)) throw new SearchError('UPSTREAM_TIMEOUT', 'Vyhledávání trvá příliš dlouho. Zkuste to prosím znovu.', 504);
    throw new SearchError('UPSTREAM_UNAVAILABLE', 'Vyhledávací služba nyní není dostupná. Zkuste to prosím později.');
  }
  if ([401, 403].includes(response.status)) throw new SearchError('PROVIDER_AUTH_ERROR', 'Vyhledávací služba odmítla přístup. Správce musí zkontrolovat API klíč.');
  if ([402, 429].includes(response.status)) throw new SearchError('PROVIDER_LIMIT', 'Vyhledávací služba vyčerpala limit požadavků. Zkuste to prosím později.', 503);
  if (!response.ok) throw new SearchError('UPSTREAM_UNAVAILABLE', 'Vyhledávací služba nyní není dostupná. Zkuste to prosím později.');
  let payload;
  try { payload = await response.json(); } catch { throw new SearchError('INVALID_UPSTREAM_DATA', 'Vyhledávač vrátil nečitelnou odpověď.'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new SearchError('INVALID_UPSTREAM_DATA', 'Vyhledávač vrátil neočekávanou odpověď.');
  if (payload.error || (payload.statusCode && Number(payload.statusCode) >= 400)) throw new SearchError('UPSTREAM_ERROR', 'Vyhledávací služba nemohla dotaz zpracovat. Zkontrolujte její nastavení.');
  return normalizeOrganicResults(payload, config.provider);
}

export function makeExport(query, results, provider, { now = new Date(), demo = false } = {}) {
  return {
    schemaVersion: 1,
    query,
    searchEngine: 'google',
    source: demo ? { kind: 'demo', provider: 'fixture', warning: 'Ukázková data. Nejde o aktuální výsledky Googlu.' } : { kind: 'live', provider },
    page: SEARCH_SETTINGS.page,
    country: SEARCH_SETTINGS.country,
    language: SEARCH_SETTINGS.language,
    retrievedAt: now.toISOString(),
    count: results.length,
    results,
  };
}
