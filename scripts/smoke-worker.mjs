import assert from 'node:assert/strict';
const { default: worker } = await import('../dist/server/index.js');
const page = await worker.fetch(new Request('https://example.test/'), {});
assert.equal(page.status, 200);
assert.match(await page.text(), /Google výsledky do JSON/);
const config = await (await worker.fetch(new Request('https://example.test/api/config'), {})).json();
assert.equal(config.configured, false);
const demo = await (await worker.fetch(new Request('https://example.test/api/demo'), {})).json();
assert.equal(demo.source.kind, 'demo');
assert.equal(demo.count, demo.results.length);
const attachment = await worker.fetch(new Request('https://example.test/api/export', {
  method: 'POST', headers: { Origin: 'https://example.test' },
  body: new URLSearchParams({ export: JSON.stringify(demo) }),
}), {});
assert.equal(attachment.status, 200);
assert.match(attachment.headers.get('content-disposition'), /^attachment; filename="ukazka-/);
assert.deepEqual(await attachment.json(), demo);
console.log('Worker smoke: HTML, konfigurace, ukázka a stažení JSON přílohy OK.');
