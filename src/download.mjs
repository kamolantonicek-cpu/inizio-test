import { SearchError } from './search.mjs';


export function parseDownload(value) {
  let data;
  try { data = JSON.parse(value); } catch {  }
  const validRow = (row) => {
    if (!row || !Number.isInteger(row.position) || row.position < 1 || typeof row.title !== 'string' || !row.title.trim() || typeof row.snippet !== 'string') return false;
    try {
      const url = new URL(row.url);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
    } catch { return false; }
  };
  if (!data || data.schemaVersion !== 1 || data.searchEngine !== 'google' || data.page !== 1 ||
      typeof data.query !== 'string' || !data.query.trim() || data.query.length > 200 ||
      !['live', 'demo'].includes(data.source?.kind) || typeof data.source?.provider !== 'string' ||
      typeof data.retrievedAt !== 'string' || !Number.isFinite(Date.parse(data.retrievedAt)) ||
      new Date(data.retrievedAt).toISOString() !== data.retrievedAt ||
      !Array.isArray(data.results) || data.count !== data.results.length || !data.results.every(validRow)) {
    throw new SearchError('INVALID_EXPORT', 'Data pro stažení nejsou platná. Vraťte se do aplikace a vyhledejte výsledky znovu.', 400);
  }
  return data;
}
