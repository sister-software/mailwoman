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
