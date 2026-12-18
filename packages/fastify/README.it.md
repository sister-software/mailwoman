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
