<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/resolver-wof-sqlite

Un rápido backend SQLite del nomenclátor [Who's On First](https://whosonfirst.org/) para Node.js. Resuelve consultas de lugares mediante FTS5, cuadros delimitadores R*Tree y tablas de candidatos, e incluye comparadores de lugares FST v7, contención en polígonos, geocodificación inversa y lectores de puntos de dirección con clave.

## Instalación

```sh
npm install @mailwoman/resolver-wof-sqlite
```

Requiere Node.js 22 o posterior para usar el módulo integrado `node:sqlite`.

## Inicio rápido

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

## Filtros geográficos y recuperación de errores tipográficos

`WOFCandidateTableLookup` resuelve lugares administrativos, exónimos, alias de ciudades postales y códigos postales desde un único archivo `candidate.db`, con recuperación de errores tipográficos `candidate_del1` y filtrado opcional por `near` o `bbox`.

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## Construir el índice `place_bbox` para geocodificación inversa

Las distribuciones SQLite originales de Who's On First omiten el índice R*Tree `place_bbox`. `mailwoman gazetteer build admin` crea estos índices automáticamente, o puedes construirlos mediante código:

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

## Capacidades adicionales

| Exportación / subruta                                      | Rol                                                                                            |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `WOFCandidateTableLookup`                                  | Consulta de un solo paso sobre tablas de candidatos preconstruidas                             |
| `WOFReverseGeocoder`                                       | Geocodificación inversa de punto en polígono y por cuadro delimitador                          |
| `WOFPolygonStore` (`./polygon-store`)                      | Consultas en caché de geometrías de polígonos GeoJSON y `containsPoint`                        |
| `placesIntersecting` (`./extent`)                          | Intersección de extensiones por cuadro delimitador y polígono con cuotas de cobertura          |
| `resolvePlacePopulations` (`./population`)                 | Consultas canónicas de población con procedencia temporal                                      |
| `@mailwoman/resolver-wof-sqlite/fst`                       | Lector y serializador FST v7 para autocompletado sin conexión y previos del decodificador      |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Lector asíncrono de puntos de dirección con clave compartido entre Node, navegadores y Workers |

Cada instancia de `WOFCandidateTableLookup` posee una conexión serializada de `node:sqlite`. Para servidores concurrentes, crea una instancia de búsqueda por worker o ranura del pool.

## Atribución de datos

Los datos de Who's On First están licenciados bajo [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). Las aplicaciones que muestren resultados resueltos de Who's On First deben incluir una atribución como:

> Datos de lugares de [Who's On First](https://whosonfirst.org/) © Mapzen y colaboradores, CC-BY 4.0.

## Relacionados

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — motor de clasificación y coherencia a nivel de árbol
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — equivalente en WebAssembly para navegador
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — cliente SQLite tipado con Kysely
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license). Los datos de Who's On First se licencian por separado bajo CC-BY 4.0.
