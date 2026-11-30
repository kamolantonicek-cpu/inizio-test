export function serializeExport(data) { return JSON.stringify(data, null, 2) + '\n'; }

export function exportFilename(data) {
  const slug = data.query.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'vysledky';
  const prefix = data.source.kind === 'demo' ? 'ukazka' : 'google';
  return prefix + '-' + slug + '-' + data.retrievedAt.slice(0, 10) + '.json';
}
