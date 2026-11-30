import { serializeExport } from './export.js';
import { API_BASE_URL } from './config.js';

const apiUrl = (path) => new URL(path, API_BASE_URL || window.location.origin).href;

const byId = (id) => document.getElementById(id);
const form = byId('search-form');
const query = byId('query');
const searchButton = byId('search-button');
const demoButton = byId('demo-button');
const downloadButton = byId('download-button');
const downloadForm = byId('download-form');
const downloadPayload = byId('download-payload');
downloadForm.action = apiUrl('/api/export');
const resultsList = byId('results');
let currentExport = null;
let configured = false;
let busy = false;

function setBusy(value) {
  busy = value;
  searchButton.disabled = value || !configured;
  demoButton.disabled = value;
  downloadButton.disabled = value || !currentExport;
  byId('spinner').hidden = !value;
  byId('search-button-label').textContent = value ? 'Vyhledávám' : 'Vyhledat';
  byId('results-section').setAttribute('aria-busy', String(value));
}

function showError(message) {
  byId('error').textContent = message;
  byId('error').hidden = false;
}

function clearResults() {
  byId('results-section').hidden = false;
  currentExport = null;
  downloadPayload.value = '';
  resultsList.replaceChildren();
  resultsList.hidden = true;
  byId('demo-warning').hidden = true;
  byId('empty-state').hidden = false;
  byId('empty-title').textContent = 'Vyhledáváme…';
  byId('empty-copy').textContent = 'Připravujeme výsledky první stránky.';
  byId('results-heading').textContent = 'Výsledky vyhledávání';
  byId('result-meta').textContent = 'Čekáme na odpověď.';
}

function renderResults(data) {
  currentExport = data;
  const demo = data.source.kind === 'demo';
  byId('results-heading').textContent = demo ? 'Ukázkový výstup' : 'Výsledky pro „' + data.query + '“';
  const time = new Intl.DateTimeFormat('cs-CZ', { hour: '2-digit', minute: '2-digit' }).format(new Date(data.retrievedAt));
  const countLabel = data.count === 1 ? 'výsledek' : (data.count >= 2 && data.count <= 4 ? 'výsledky' : 'výsledků');
  byId('result-meta').textContent = data.count + ' ' + countLabel + ' · ' + (demo ? 'demonstrační data' : 'první stránka · získáno v ' + time);
  byId('demo-warning').hidden = !demo;
  byId('download-label').textContent = demo ? 'Stáhnout ukázku (.json)' : 'Stáhnout JSON';
  byId('empty-state').hidden = data.count > 0;
  byId('empty-title').textContent = 'Pro tento výraz nejsou organické výsledky';
  byId('empty-copy').textContent = 'Zkuste jiný nebo obecnější hledaný výraz. Prázdný výsledek lze také stáhnout.';
  const fragment = document.createDocumentFragment();
  for (const result of data.results) {
    const li = document.createElement('li');
    li.className = 'result';
    const number = document.createElement('span');
    number.className = 'result-number';
    number.textContent = result.position;
    number.setAttribute('aria-label', 'Pozice ' + result.position);
    const body = document.createElement('div');
    body.className = 'result-body';
    const address = document.createElement('span');
    address.className = 'result-url';
    address.textContent = result.url;
    const title = document.createElement('a');
    title.className = 'result-title';
    title.textContent = result.title;
    title.href = result.url;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
    body.append(address, title);
    if (result.snippet) {
      const snippet = document.createElement('p');
      snippet.className = 'result-snippet';
      snippet.textContent = result.snippet;
      body.append(snippet);
    }
    li.append(number, body);
    fragment.append(li);
  }
  resultsList.replaceChildren(fragment);
  resultsList.hidden = data.count === 0;
  byId('status').textContent = demo ? 'Načtena ukázková data. Nejde o živé výsledky Googlu.' : 'Vyhledávání dokončeno. Počet výsledků: ' + data.count + '.';
}

async function performSearch(demo = false) {
  if (busy) return;
  if (!demo && !query.value.trim()) { showError('Zadejte hledaný výraz.'); query.focus(); return; }
  byId('error').hidden = true;
  clearResults();
  setBusy(true);
  try {
    const response = await fetch(apiUrl(demo ? '/api/demo' : '/api/search'), demo ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: query.value }),
    });
    let data;
    try { data = await response.json(); } catch { throw new Error('Server nevrátil očekávaná data. Zkuste obnovit stránku.'); }
    if (!response.ok) throw new Error(data.error?.message || 'Vyhledávání se nepodařilo.');
    if (demo) query.value = data.query;
    renderResults(data);
  } catch (error) {
    showError(error instanceof TypeError ? 'Nepodařilo se spojit se serverem. Zkontrolujte připojení a zkuste to znovu.' : error.message);
    byId('empty-title').textContent = 'Vyhledávání se nepodařilo';
    byId('empty-copy').textContent = 'Podrobnosti najdete ve zprávě nad výsledky.';
    byId('result-meta').textContent = 'Výsledky zatím nejsou k dispozici.';
  } finally { setBusy(false); }
}

form.addEventListener('submit', (event) => { event.preventDefault(); if (configured) performSearch(); });
demoButton.addEventListener('click', () => performSearch(true));
downloadForm.addEventListener('submit', (event) => {
  if (!currentExport || busy) { event.preventDefault(); return; }
  downloadPayload.value = serializeExport(currentExport);
  byId('status').textContent = 'Předávám soubor JSON prohlížeči ke stažení.';
});

async function initialize() {
  try {
    const response = await fetch(apiUrl('/api/config'));
    if (!response.ok) throw new Error('Konfiguraci se nepodařilo načíst.');
    const config = await response.json();
    configured = config.configured === true;
    byId('connection-notice').hidden = configured;
    searchButton.disabled = !configured;
  } catch {
    showError('Nepodařilo se připojit k serveru. Obnovte prosím stránku.');
  }
}
initialize();
