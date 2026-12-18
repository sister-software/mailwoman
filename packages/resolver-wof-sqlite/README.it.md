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

# @mailwoman/resolver-wof-sqlite

Un veloce backend SQLite del gazetteer [Who's On First](https://whosonfirst.org/) per Node.js. Risolve le query di luoghi con FTS5, bounding box R*Tree e tabelle dei candidati, e include matcher di luoghi FST v7, contenimento in poligoni, geocodifica inversa e lettori di punti indirizzo con chiave.

## Installazione

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Richiede Node.js 22 o successivo per il modulo integrato `node:sqlite`.

## Avvio rapido

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## Instradamento multi-database e filtri geografici

Passa un array di percorsi di database per collegare database amministrativi e postali su una sola connessione. Le query vengono instradate automaticamente per tipo di luogo in base ai nomi di schema derivati (`admin_*`, `postalcode_*`), oppure puoi assegnare voci esplicite `schemaName` e `placetypes`.

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

Filtra i risultati con `near` per la ponderazione in base alla distanza e un raggio massimo opzionale, oppure passa `bbox` per l'intersezione tramite bounding box R*Tree. I token semplici corrispondono a frasi, mentre un `*` finale esegue una ricerca FTS5 per prefisso (come `"902*"`).

## Costruire l'indice FTS5

Le distribuzioni SQLite upstream di Who's On First non includono un indice FTS5. Crea `place_search` e `place_bbox` una sola volta con `mailwoman gazetteer build fts <path>` oppure via codice:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` verifica al momento della costruzione che ogni database dotato di una tabella `spr` disponga anche di una tabella `place_search` e di un nome di schema instradabile, fallendo subito invece di restituire silenziosamente risultati vuoti.

## Funzionalità aggiuntive

| Esportazione / sottopercorso                               | Ruolo                                                                                    |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | Ricerca a singolo accesso su tabelle di candidati precompilate                           |
| `WOFReverseGeocoder`                                       | Geocodifica inversa point-in-polygon e per bounding box                                  |
| `WOFPolygonStore` (`./polygon-store`)                      | Ricerche in cache di geometrie poligonali GeoJSON e `containsPoint`                      |
| `placesIntersecting` (`./extent`)                          | Intersezione di estensioni bounding box e poligono con quote di copertura                |
| `resolvePlacePopulations` (`./population`)                 | Ricerche canoniche della popolazione con provenienza dell'edizione                       |
| `@mailwoman/resolver-wof-sqlite/fst`                       | Lettore e serializzatore FST v7 per completamento automatico offline e prior del decoder |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Lettore asincrono di punti indirizzo con chiave condiviso tra Node, browser e Worker     |

Ogni `WOFSQLitePlaceLookup` possiede una connessione `node:sqlite` serializzata. Per server concorrenti, crea un'istanza per worker o per slot del pool.

## Attribuzione dei dati

I dati di Who's On First sono concessi in licenza con [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). Le applicazioni che mostrano risultati risolti da Who's On First devono includere un'attribuzione come:

> Dati sui luoghi da [Who's On First](https://whosonfirst.org/) © Mapzen e collaboratori, CC-BY 4.0.

## Correlati

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — motore di ranking e coerenza a livello di albero
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — controparte WebAssembly per browser
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — client SQLite tipizzato con Kysely
- [Documentazione di Mailwoman](https://mailwoman.post)

## Licenza

Doppia licenza sotto `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale esonera dagli obblighi di condivisione del codice sorgente AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license). I dati di Who's On First sono concessi in licenza separatamente sotto CC-BY 4.0.
