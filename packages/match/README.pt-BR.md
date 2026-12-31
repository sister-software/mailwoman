<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/match

Faça correspondência e deduplicação de registros entre conjuntos de dados despadronizados com primitivas componíveis de **bloqueio, pontuação e agrupamento**. Compare coordenadas resolvidas junto com nomes e identificadores para que registros no mesmo local sejam vinculados mesmo quando suas strings de endereço divergirem.

## Instalação

```sh
npm install @mailwoman/match
```

## Início rápido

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

## Etapas do pipeline

- **Bloqueio** — `block()`, `geoCellKey()`, `exactKey()` e `conjunction()` geram pares candidatos deduplicados enquanto expõem blocos superdimensionados via `droppedBlocks`.
- **Pontuação** — `scorePair()`, `decide()`, `jaroWinkler()`, `nameSimilarity()`, `distanceComparison()` e `spatialComparison()` calculam pesos de log-verossimilhança de Fellegi-Sunter por campo e probabilidades de correspondência.
- **Calibração sem rótulos** — `estimateParameters()` ajusta os pesos `m`/`u` com maximização de expectativa (EM), e `buildTermFrequencyTable()` + `withTermFrequency()` atribuem automaticamente maior peso a valores raros.
- **Agrupamento e modelos treinados** — `cluster()` oferece suporte a union-find (`"single"`) e ligação média (`"average"`), `representative()` escolhe um registro canônico, e `trainGBT()` + `gbtScore()` fornecem árvores gradient-boosted leves.

Para um pipeline pronto de CSV para GeoJSON construído sobre essas primitivas, use [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution). Combine com [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) para junções determinísticas por correspondência exata e com [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) para normalizadores de campos.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
