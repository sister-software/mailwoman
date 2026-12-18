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
