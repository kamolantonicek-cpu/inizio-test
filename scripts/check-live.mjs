import { normalizeQuery, readConfig, searchGoogle, makeExport } from '../src/search.mjs';
const query = normalizeQuery(process.argv.slice(2).join(' ') || 'n8n automatizace');
const results = await searchGoogle(query, readConfig(process.env));
console.log(JSON.stringify(makeExport(query, results, readConfig(process.env).provider), null, 2));
