<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-active.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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

Richiede Node.js 24+ (`^24.24 || >=26.15.1`).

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

Concesso in licenza `MIT` (vedi [`LICENSE`](./LICENSE)). I pacchetti runtime di Mailwoman installati dai progetti generati mantengono la doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial` — consulta [mailwoman.post/license](https://mailwoman.post/license).
