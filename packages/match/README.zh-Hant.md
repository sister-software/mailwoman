<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
