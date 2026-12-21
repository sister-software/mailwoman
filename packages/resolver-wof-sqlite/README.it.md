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

# @mailwoman/resolver-wof-sqlite

Un veloce backend SQLite del gazetteer [Who's On First](https://whosonfirst.org/) per Node.js. Risolve le query di luoghi con FTS5, bounding box R*Tree e tabelle dei candidati, e include matcher di luoghi FST v7, contenimento in poligoni, geocodifica inversa e lettori di punti indirizzo con chiave.

## Installazione

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Richiede Node.js 22 o successivo per il modulo integrato `node:sqlite`.

## Avvio rapido

```ts
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFCandidateTableLookup({
	databasePath: "/path/to/candidate.db",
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

## Filtri geografici e recupero degli errori di battitura

`WOFCandidateTableLookup` risolve luoghi amministrativi, esonimi, alias di località postali e codici postali da un unico file `candidate.db`, con recupero degli errori di battitura `candidate_del1` e filtri opzionali `near` e `bbox`.

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## Costruire l'indice `place_bbox` per la geocodifica inversa

Le distribuzioni SQLite upstream di Who's On First non includono l'indice R*Tree `place_bbox`. `mailwoman gazetteer build admin` crea questi indici automaticamente, oppure puoi costruirli via codice:

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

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

Ogni `WOFCandidateTableLookup` possiede una connessione `node:sqlite` serializzata. Per server concorrenti, crea un'istanza per worker o per slot del pool.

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
