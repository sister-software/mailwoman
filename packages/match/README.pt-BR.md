<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
