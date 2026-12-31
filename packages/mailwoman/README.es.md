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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versión de npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Pruebas" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licencia" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versión de Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Analice, geocodifique y empareje direcciones internacionales sin conexión en Node.js, contenedores y navegadores.

`mailwoman` se distribuye en un único `npm install` con una CLI, una biblioteca de TypeScript y el modelo neuronal global de ~22 MiB con cobertura en más de 215 regiones en alfabetos latino y CJK. Combínelo con capas locales de datos SQLite para geocodificación a escala planetaria en menos de 1 GB de RAM, con `@mailwoman/match` y `@mailwoman/entity-resolution` para emparejamiento de registros basado en componentes, o con servidores compatibles directos de Nominatim, Photon, libpostal y OGC API.

## Inicio rápido

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

Requiere Node.js 24+ (`^24.24 || >=26.15.1`).

## Cómo funciona

Mailwoman divide la comprensión de direcciones en dos mitades bien definidas:

- **Un codificador neuronal compacto aprende la gramática.** Un transformer byte-stem de 22,6 M de parámetros ejecuta clasificación de tokens BIO sobre un esquema postal de 49 etiquetas. Es no generativo, determinista y rápido en CPU.
- **Un nomenclátor local conoce la geografía.** Una base de datos SQLite de Who's On First con trazabilidad de origen resuelve los componentes analizados a lugares reales y coordenadas.

El conocimiento geográfico llega en tiempo de inferencia como anclas de entrada suaves que orientan la clasificación sin imponerse sobre el modelo. Cada nodo analizado registra una puntuación de confianza del decodificador, y una tabla opcional de calibración isotónica permite asignar puntuaciones brutas a frecuencias observadas para una versión de modelo coincidente.

## CLI

```sh
# Analizar una dirección
mailwoman parse "123 Main St, Springfield, IL 62701"

# Analizar con una configuración regional explícita
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Descargar el nomenclátor mundial de lugares y geocodificar en local
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# Listar lugares administrativos dentro de una caja delimitadora
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Buscar puntos de interés cerca de un lugar de referencia
mailwoman poi "Chinese restaurants in London"

# Deduplicar registros entre conjuntos de datos
mailwoman registry run --sources config.json --out entities.geojson

# Inspeccionar la instalación local y ver correcciones en un solo comando
mailwoman doctor
```

## API de la biblioteca

`createParser` carga el modelo global incluido una sola vez y lo mantiene preparado entre llamadas. Libérelo automáticamente con `await using`, o mantenga una única instancia en un servidor de larga duración y llame a `await parser[Symbol.asyncDispose]()` al cerrar.

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

Cada llamada devuelve un `PipelineResult` que contiene:

- `tree` — `AddressTree` jerárquico con una puntuación de confianza en cada nodo
- `kind` — tipo de consulta detectado (`structured_address`, `postcode_only`, `locality_only`, …) y confianza
- `locale` — configuración regional detectada o declarada
- `queryShape` — probabilidades previas estructurales de entrada
- `timing` — desglose de tiempo real por etapa

## Geocodificación de direcciones y capas espaciales

Descargue el nomenclátor mundial con `mailwoman data pull places` o instale `@mailwoman/resolver-wof-sqlite` para resolver coordenadas mediante código:

```sh
# Resolución de coordenadas (`mailwoman geocode` y `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

Por código, combine `WOFCandidateTableLookup` (de `@mailwoman/resolver-wof-sqlite`) con `createWOFResolver` (de `@mailwoman/resolver`) y pase el resolver a `createRuntimePipeline` desde `mailwoman/engine/runtime-pipeline`. Las raíces resueltas de `result.tree` contendrán entonces un `placeID` y coordenadas.

Cuando no coincide ninguna capa de puntos de dirección ni de interpolación de calles, la resolución recorre una escalera administrativa de coordenadas ajustada a la geografía de cada país:

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Alemania                           →   postcode, locality, dependent_locality, region, country
todos los demás países             →   locality, dependent_locality, postcode, region, country
```

Para despliegues en navegador y Worker, consulte [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) para inferencia WASM SIMD (`model.mwn1`) y un Parser Web Worker fuera del hilo principal.

## Agregación de puntos de interés

Clasifique ciudades, regiones o países a partir de `poi-rollups.db` y `admin-global-priority.db` con `mailwoman/poi/aggregate`:

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## Paquetes del ecosistema

Cada etapa del pipeline y superficie de ejecución se distribuye como su propio paquete. `mailwoman` integra la pila principal lista para usar.

| Paquete                                                                                            | Función                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | CLI principal y biblioteca `createParser`                                                                                                    |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | Generador de proyectos para flujos de navegador, Docker, proxy, deduplicación y BYOD                                                         |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | Tipos principales, coordinador de pipeline, decodificador y diccionarios                                                                     |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | Motor de inferencia neuronal (`NativeNeuralRunner` en Rust N-API por defecto en Node con respaldo en ONNX Runtime, y WASM SIMD en navegador) |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | Pesos incluidos del modelo global byte-stem en-US                                                                                            |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | Tablas postales de referencia, reglas por país y formateo de direcciones                                                                     |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | Cargador de versiones para navegador, cliente parser en Web Worker y paquetes sin conexión                                                   |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | API unificada HTTP + OGC API (Common, Features, Search, DGGS) + OpenAPI 3.1                                                                  |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | Servidor MCP local para agentes de IA                                                                                                        |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | API HTTP directa compatible con Nominatim                                                                                                    |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | API HTTP directa de autocompletado compatible con Photon                                                                                     |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | API HTTP directa de análisis y expansión compatible con libpostal                                                                            |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | Control de geocodificador MapLibre GL JS sin React y adaptador HTTP                                                                          |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | Componentes de exploración React y hooks sin interfaz                                                                                        |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | Deduplicación de direcciones y emparejamiento de registros entre conjuntos de datos                                                          |

## Documentación

- [Documentación y guías](https://mailwoman.post)
- [Descripción del producto](https://mailwoman.post/product)
- [Repositorio en GitHub](https://github.com/sister-software/mailwoman)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de publicación del código fuente de la AGPL; consulte [mailwoman.post/license](https://mailwoman.post/license).
