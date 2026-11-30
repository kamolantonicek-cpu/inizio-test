# Google výsledky do JSON

Jednoduchá webová aplikace pro získání organických výsledků první stránky Googlu a stažení do JSON.

## GitHub Pages

1. Nahrajte celý obsah tohoto projektu do kořene repozitáře.
2. V GitHubu otevřete Settings > Pages.
3. Vyberte Deploy from a branch, větev main a složku / (root).
4. Uložte nastavení a otevřete odkaz, který GitHub zobrazí po nasazení.

Soubor index.html je přímo v kořeni. Odkazy na skripty a styly jsou relativní, takže stránka funguje také pod názvem repozitáře.

Stránka používá nasazené vyhledávací API nastavené v config.js. Vyhledávání a API klíč zůstávají na tomto serveru. Pro samotné nahrání stránky na GitHub Pages není potřeba nastavovat klíč. Pokud se server nebo poskytovatel vyhledávání vypne či vyčerpá kredit, živé hledání nebude dostupné.

## Spuštění celého projektu lokálně

Je potřeba Node.js 22.14 nebo novější.

```sh
cp .env.example .env
npm start
```

Aplikace běží na http://localhost:3000. Pro lokální živé hledání doplňte SERPER_API_KEY do .env. Bez klíče lze otevřít označenou ukázku. Soubor .env se do GitHubu nenahrává.

## Testy

```sh
npm test
```

Testy ověřují výstup, vynechání reklam, první stránku, HTTP rozhraní, export JSON a požadavky z GitHub Pages. Volání poskytovatele je v testech nahrazené řízenými odpověďmi.

## Sestavení serveru pro Worker

```sh
npm ci
npm run build
npm run validate
npm run test:worker
```

Výsledný Worker je v dist/server/index.js. Při vlastním nasazení se API klíč nastavuje v prostředí serveru. V config.js se potom změní adresa API.

## Docker

Po vytvoření .env spusťte `docker compose up --build`. Aplikace bude na http://localhost:3000. Zastavení: `docker compose down`.

## Rozhraní a omezení

- POST /api/search získá první stránku organických výsledků s českou lokalizací.
- POST /api/export vrací už zobrazená data jako JSON a nehledá podruhé.
- GET /api/config vrací dostupnost hledání, nikoli klíč.
- GET /api/demo vrací jasně označenou ukázku.
- GET /api/health kontroluje dostupnost serveru.

Přístup z prohlížeče je povolen stejnému serveru a HTTPS webům na github.io. Volitelná serverová proměnná ALLOWED_ORIGINS může obsahovat přesný seznam povolených originů oddělený čárkou. Limit 20 hledání za minutu je v paměti procesu; není distribuovaný. Výsledky a dostupnost vyhledávání závisí na poskytovateli API.
