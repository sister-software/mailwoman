<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# create-mailwoman

Passa da una directory vuota a un progetto Mailwoman funzionante con un solo comando. Scegli tra cinque template pronti per la produzione dedicati al parsing WASM nel browser, alle API Docker, ai proxy di geocodifica drop-in, alla deduplicazione CRM e ai layer privati di indirizzi BYOD.

## Avvio rapido

Avvia la procedura guidata interattiva:

```sh
npm create mailwoman
```

Oppure passa i flag per generare il progetto senza richieste interattive:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Richiede Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Template

| Template             | Cosa ottieni                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `checkout-browser`   | Parser di indirizzi a campo singolo per browser con Vite + TypeScript basato su [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) |
| `api-docker`         | Stack Docker Compose per `ghcr.io/sister-software/mailwoman` con mount dati in sola lettura e uno script di smoke test                                                   |
| `drop-in-proxy`      | Server di compatibilità Nominatim, Photon o libpostal con uno script di confronto per il traffico shadow                                                                 |
| `warehouse-dedupe`   | Parsing batch di indirizzi CRM in CSV e JSONL e deduplicazione Fellegi-Sunter con `mailwoman` e `@mailwoman/match`                                                       |
| `byod-address-layer` | Generatore privato di layer di indirizzi SQLite (`custom-address-points` e `os-addressbase`), server OGC API e delega opzionale `--with-os` a Ordnance Survey            |

I file iniziali generati utilizzano `UNLICENSED` per impostazione predefinita, così lo scaffolding non sottopone mai il codice della tua applicazione ad AGPL. I pacchetti Mailwoman eseguiti a runtime mantengono la propria doppia licenza.

## Flag CLI

| Flag                           | Descrizione                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------- |
| `-t, --template <name>`        | Nome del template iniziale                                                       |
| `--adapter <name>`             | Adattatore proxy per `drop-in-proxy` (`nominatim`, `photon`, `libpostal`, `all`) |
| `--with-os`                    | Includi l'helper opzionale Ordnance Survey Data Hub in `byod-address-layer`      |
| `--pm <manager>`               | Gestore pacchetti per le installazioni (`npm`, `yarn`, `pnpm`, `bun`)            |
| `--mailwoman-version <semver>` | Blocca una versione specifica dei pacchetti Mailwoman                            |
| `-y, --yes`                    | Accetta i valori predefiniti senza richieste interattive                         |
| `--install` / `--no-install`   | Esegui o salta l'installazione delle dipendenze                                  |
| `--force`                      | Scrivi in una directory di destinazione non vuota                                |
| `--list`                       | Elenca i template disponibili ed esci                                            |
| `-v, --version`                | Stampa la versione ed esci                                                       |
| `-h, --help`                   | Stampa la guida ed esci                                                          |

## Passaggi successivi

Dopo la generazione, entra nel nuovo progetto e avvia il comando iniziale del template:

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti da AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
