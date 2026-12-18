<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/match

使用可組合的**分塊、評分與分群**原語，在雜亂的資料集中比對並去重記錄。將解析後的座標與名稱及識別碼一併比較，使位於同一地點的記錄即使地址字串有所差異也能正確關聯。

## 安裝

```sh
npm install @mailwoman/match
```

## 快速開始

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

## 管線階段

- **分塊** — `block()`、`geoCellKey()`、`exactKey()` 與 `conjunction()` 會產生去重後的候選記錄對，同時透過 `droppedBlocks` 回報過大的區塊。
- **評分** — `scorePair()`、`decide()`、`jaroWinkler()`、`nameSimilarity()`、`distanceComparison()` 與 `spatialComparison()` 會計算逐欄位的 Fellegi-Sunter 對數概似權重與比對機率。
- **無標籤校準** — `estimateParameters()` 以期望最大化（EM）擬合 `m`/`u` 權重，而 `buildTermFrequencyTable()` + `withTermFrequency()` 會自動提高罕見值的權重。
- **分群與學習模型** — `cluster()` 支援並查集（`"single"`）與平均連結（`"average"`），`representative()` 選取規範記錄，`trainGBT()` + `gbtScore()` 則提供輕量級梯度提升樹。

如需基於這些原語打造的開箱即用 CSV 轉 GeoJSON 管線，請使用 [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)。可搭配 [`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) 進行決定性精確比對聯結，並搭配 [`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record) 進行欄位正規化。

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼公開義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
