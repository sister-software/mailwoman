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

# @mailwoman/match

Empareje y deduplique registros en conjuntos de datos heterogéneos con primitivas componibles de **bloqueo, puntuación y agrupamiento**. Compare coordenadas resueltas junto con nombres e identificadores para que los registros de un mismo lugar se vinculen incluso cuando sus cadenas de dirección difieran.

## Instalación

```sh
npm install @mailwoman/match
```

## Inicio rápido

```ts
import {
	DEFAULT_DISTANCE_LEVELS,
	block,
	cluster,
	distanceComparison,
	exactKey,
	geoCellKey,
	scorePair,
	similarityComparison,
} from "@mailwoman/match"

const { pairs } = block(records, [geoCellKey((r) => r.coordinate), exactKey((r) => r.postalCode)])

const model = {
	lambda: 0.01,
	comparisons: [
		distanceComparison({ name: "distance", extract: (r) => r.coordinate, levels: DEFAULT_DISTANCE_LEVELS }),
		similarityComparison({
			name: "name",
			extract: (r) => r.name,
			levels: [
				{ label: "exact", minSimilarity: 1, m: 0.8, u: 0.01 },
				{ label: "high", minSimilarity: 0.88, m: 0.15, u: 0.03 },
				{ label: "different", minSimilarity: 0, m: 0.05, u: 0.96 },
			],
		}),
	],
}

const links = pairs.map(([a, b]) => ({ a, b, weight: scorePair(model, a, b).weight }))
const groups = cluster(records, links, { threshold: 2, linkage: "average" })
```

## Etapas del pipeline

- **Bloqueo** — `block()`, `geoCellKey()`, `exactKey()` y `conjunction()` generan pares candidatos deduplicados y notifican los bloques sobredimensionados mediante `droppedBlocks`.
- **Puntuación** — `scorePair()`, `decide()`, `jaroWinkler()`, `nameSimilarity()`, `distanceComparison()` y `spatialComparison()` calculan pesos de log-verosimilitud de Fellegi-Sunter por campo y probabilidades de coincidencia.
- **Calibración sin etiquetas** — `estimateParameters()` ajusta los pesos `m`/`u` mediante maximización de expectativas (EM), y `buildTermFrequencyTable()` + `withTermFrequency()` otorgan automáticamente mayor peso a los valores poco frecuentes.
- **Agrupamiento y modelos entrenados** — `cluster()` admite union-find (`"single"`) y enlace promedio (`"average"`), `representative()` selecciona un registro canónico, y `trainGBT()` + `gbtScore()` ofrecen árboles potenciados por gradiente ligeros.

Para un pipeline listo para usar de CSV a GeoJSON basado en estas primitivas, utilice [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution). Combínelo con [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) para uniones deterministas por coincidencia exacta y con [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) para normalizadores de campos.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
