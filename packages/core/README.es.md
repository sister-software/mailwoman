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

# @mailwoman/core

La columna vertebral en tiempo de ejecución del analizador de direcciones [Mailwoman](https://mailwoman.post). Proporciona el coordinador de pipeline por etapas, el decodificador de BIO a árbol, serializadores, primitivas de tokenización y resolución de rutas de raíces de datos.

La mayoría de las aplicaciones instalan directamente el paquete principal [`mailwoman`](https://www.npmjs.com/package/mailwoman). Usa `@mailwoman/core` cuando ensambles pipelines de análisis personalizados o construyas herramientas en torno a valores `AddressTree` decodificados.

## Instalación

```sh
npm install @mailwoman/core
```

## Inicio rápido

Decodifica tokens BIO etiquetados en un `AddressTree` estructurado y serialízalo a JSON:

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

Compón tus propias etapas en tiempo de ejecución con `runPipeline`:

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## Exportaciones de subruta

| Subruta                        | Propósito                                                                                                |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`, ejecutores de etapa, `RequestContext`, seguimiento de fallos y tipos de pipeline          |
| `@mailwoman/core/decoder`      | `buildAddressTree`, `decodeAsJSON`, `decodeAsTuples`, `decodeAsXML`, `createCalibrator` y `validateTree` |
| `@mailwoman/core/tokenization` | `Span`, `Graph`, `TextFragment` y utilidades de normalización de fragmentos                              |
| `@mailwoman/core/resolver`     | `ResolverBackend`, `ResolveOpts`, `ResolvedPlace` y códecs de identificadores de lugar                   |
| `@mailwoman/core/data-root`    | Constructores de rutas dependientes del entorno para raíces de datos, caché y archivos temporales        |
| `@mailwoman/core/layers`       | Esquemas de manifiestos de capas espaciales y utilidades de procedencia                                  |
| `@mailwoman/core/types`        | `Classification`, `ClassificationsMatchMap` y tipos compartidos de mapeo                                 |

## Raíces de datos

`@mailwoman/core/data-root` separa los datos en cuatro raíces para que las compilaciones, cachés e instantáneas permanezcan aisladas:

| Tipo                   | Variable de entorno    | Rol                                                                  |
| ---------------------- | ---------------------- | -------------------------------------------------------------------- |
| Temporal               | `MAILWOMAN_TEMP_ROOT`  | Archivos efímeros de preparación de compilación                      |
| Fuente actual          | `MAILWOMAN_CACHE_ROOT` | Fuentes originales recargables y cachés de descarga                  |
| Fuente de instantáneas | `MAILWOMAN_DATA_ROOT`  | Instantáneas originales fechadas y de solo lectura bajo `snapshots/` |
| Artefacto compilado    | `MAILWOMAN_DATA_ROOT`  | Artefactos reproducibles de nomenclátor, direcciones y corpus        |

## Relacionado

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — la CLI completa y la API de análisis de alto nivel
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — normalización determinista de entradas
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — entorno de ejecución del clasificador neuronal para Node, navegadores y Workers
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de publicación de código fuente de AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
