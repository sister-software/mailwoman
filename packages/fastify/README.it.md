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

# @mailwoman/fastify

Aggiungi parsing locale di indirizzi, geocodifica e ricerca POI a qualsiasi app Fastify 5 con una sola registrazione del plugin — senza alcun servizio di geocodifica esterno.

Registra `@mailwoman/fastify` per montare le rotte `/parse`, `/geocode`, `/poi` e `/health` conformi a [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api), oltre a un decoratore tipizzato `fastify.mailwoman` per chiamate programmatiche dirette.

## Installazione

```sh
npm install @mailwoman/fastify fastify
```

## Avvio rapido

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## Rotte

Ogni rotta condivide gli schemi di richiesta e risposta con `@mailwoman/api`:

| Rotta           | Corpo / query              | Risposta                                                                                           |
| --------------- | -------------------------- | -------------------------------------------------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | Componenti analizzati e albero (`debug` è `null`)                                                  |
| `GET /parse`    | `?address=`                | Uguale a `POST /parse`                                                                             |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult` (coordinate, livello di risoluzione, gerarchia amministrativa, candidati ordinati) |
| `POST /poi`     | `{ query }`                | Intento POI e risultati (`501` quando `poiDatabasePath` non è impostato)                           |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                                                                    |

Input `address` o `query` mancanti o vuoti restituiscono `400 { error, detail }`.

## Decoratore programmatico

Chiama lo stesso motore direttamente da qualsiasi handler Fastify:

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` accetta opzioni per singola chiamata:

| Opzione          | Tipo                                     | Effetto                                                    |
| ---------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `inputMode`      | `"auto"`, `"formatted"` o `"fragmented"` | Registro di input utilizzato durante il parsing            |
| `bias`           | `Array<{ lat, lon, weight? }>`           | Punti vicino ai quali il risolutore preferisce i candidati |
| `parentPlace`    | `{ id, source, strength }`               | Luogo genitore che delimita ogni ricerca per questa query  |
| `defaultCountry` | Codice ISO 3166-1 alpha-2                | Filtro per paese limitato a questa singola chiamata        |

## Opzioni del plugin

Il plugin inizializza il proprio motore in modo differito alla prima richiesta e lo chiude automaticamente allo spegnimento di Fastify.

| Opzione                 | Tipo               | Scopo                                                                                                                       |
| ----------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | Percorso a `candidate.db`. Abilita sessioni complete di geocodifica sui layer installati in `$MAILWOMAN_DATA_ROOT`          |
| `resolveDatabasePath`   | `string`           | Database amministrativo WOF di fallback quando nessun gazetteer di candidati risolve                                        |
| `poiDatabasePath`       | `string`           | Percorso a `poi.db`. Abilita `POST /poi` e `app.mailwoman.poi`                                                              |
| `locale`                | `string`           | Fissa una locale di pesi per questa registrazione (registra due volte con prefissi separati per più locale)                 |
| `prefix`                | `string`           | Prefisso di rotta come `"/geo"`                                                                                             |
| `pipeline`              | `InjectedPipeline` | Funzione di parsing predefinita o test double. Salta il caricamento dei pesi. Il ciclo di vita resta a carico del chiamante |

Quando sia `candidateDatabasePath` sia `resolveDatabasePath` vengono omessi, il plugin viene eseguito solo con i pesi: `/parse` funziona offline e `/geocode` restituisce i componenti analizzati con `lat` e `lon` impostati a `null`.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esenta dagli obblighi AGPL di condivisione del codice sorgente — vedi [mailwoman.post/license](https://mailwoman.post/license).
