<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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

## Enrutamiento multibase y filtros geográficos

Pasa un arreglo de rutas de bases de datos para adjuntar bases administrativas y postales en una sola conexión. Las consultas se enrutan automáticamente por tipo de lugar según los nombres de esquema derivados (`admin_*`, `postalcode_*`), o puedes asignar entradas explícitas de `schemaName` y `placetypes`.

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

Filtra los resultados con `near` para priorizar por distancia y establecer radios máximos opcionales, o pasa `bbox` para intersección de cuadros delimitadores R*Tree. Los tokens simples coinciden por frase y un `*` al final ejecuta una búsqueda por prefijo FTS5 (como `"902*"`).

## Construir el índice FTS5

Las distribuciones SQLite originales de Who's On First omiten el índice FTS5. Construye `place_search` y `place_bbox` una vez con `mailwoman gazetteer build fts <path>` o mediante código:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` comprueba al construirse que toda base de datos con tabla `spr` tenga también una tabla `place_search` y un nombre de esquema enrutable, fallando de inmediato en lugar de devolver resultados vacíos en silencio.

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

Cada instancia de `WOFSQLitePlaceLookup` posee una conexión serializada de `node:sqlite`. Para servidores concurrentes, crea una instancia de búsqueda por worker o ranura del pool.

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
