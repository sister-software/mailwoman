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

# mailwoman

將雜亂的郵政地址解析為結構化元件並解析為地理座標 — 完全離線運作，並輸出經校準的機率。

只需一次 `npm install`，Mailwoman 即可提供 CLI、TypeScript 函式庫以及內建的 en-US 神經網路模型。

## 快速開始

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

需要 Node.js 24+（`^24.22.3 || >=26.13.1`）。

## 運作方式

Mailwoman 將地址理解清楚地切分為兩個部分：

- **精巧的神經編碼器負責學習語法。** 一個約 30M 參數的 Transformer 在 33 標籤的郵政結構上執行 BIO 詞元分類。它是非生成式、具確定性的，且在 CPU 上執行迅速。
- **本機地名庫負責掌握地理資訊。** 一個具來源追蹤的 Who's On First SQLite 資料庫會將解析出的元件對應至真實地點與座標。

地理知識在推論時以軟性輸入錨點的形式傳入 — 它引導分類而不會覆寫模型判斷。每個解析節點皆記錄經校準的機率，而非原始分數。

## CLI

```sh
# Parse an address
mailwoman parse "123 Main St, Springfield, IL 62701"

# Parse with an explicit locale
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Pull the worldwide places gazetteer and geocode locally
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# List administrative places in a bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Search points of interest near an anchor place
mailwoman poi "Chinese restaurants in London"

# Deduplicate records across datasets
mailwoman registry --sources config.json --out entities.geojson

# Inspect your local install and see one-command fixes
mailwoman doctor
```

## 函式庫 API

`createParser` 只會載入一次 en-US 模型，並在多次呼叫之間保持暖機狀態。你可以使用 `await using` 自動釋放，或在長駐伺服器中保留單一執行個體，並於關閉時呼叫 `await parser[Symbol.asyncDispose]()`。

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

每次呼叫都會回傳一個包含下列欄位的 `PipelineResult`：

- `tree` — 階層式 `AddressTree`，每個節點皆附帶經校準的信心分數
- `kind` — 偵測到的查詢類型（`structured_address`、`postcode_only`、`locality_only` 等）與信心分數
- `locale` — 偵測或明確指定的地區設定
- `queryShape` — 結構化輸入先驗資訊
- `timing` — 各階段的實際耗時細分

## 地址地理編碼與空間圖層

使用 `mailwoman data pull places` 下載全球地名庫，或安裝選用套件以取得額外模型與圖層：

```sh
# Coordinate resolution (`mailwoman geocode` and `--resolve`)
npm install @mailwoman/resolver-wof-sqlite

# Additional locale weights (for example French)
npm install @mailwoman/neural-weights-fr-fr
```

以程式呼叫時，可將 `WOFSQLitePlaceLookup`（來自 `@mailwoman/resolver-wof-sqlite`）與 `createWOFResolver`（來自 `@mailwoman/resolver`）搭配使用，並將解析器傳入 `mailwoman/engine/runtime-pipeline` 的 `createRuntimePipeline`。完成解析後，`result.tree` 的根節點將包含 `placeID` 與座標。

當沒有相符的地址點圖層或街道內插圖層時，解析程序會依各國地理特性調校的行政座標階梯逐級查找：

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

針對瀏覽器與 Worker 部署，請參閱 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) 以使用 WASM SIMD 推論（`model.mwn1`）及非主執行緒的 Parser Web Worker。

## 興趣點（POI）彙總

使用 `mailwoman/poi/aggregate` 從 `poi-rollups.db` 與 `admin-global-priority.db` 對城市、地區或國家進行排名：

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

## 生態系套件

每個管線階段與執行時期介面皆以獨立套件發布。`mailwoman` 開箱即用地整合了核心堆疊。

| 套件                                                                                               | 角色                                                               |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | 整合 CLI 與 `createParser` 函式庫                                  |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | 瀏覽器、Docker、代理、去重與 BYOD 工作流程的專案鷹架工具           |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | 核心型別、管線協調器、解碼器與詞典                                 |
| [`@mailwoman/mtf`](https://www.npmjs.com/package/@mailwoman/mtf)                                   | 由 Rust 編譯為 WASM 的 Multilingual Token Framework 子詞分詞器     |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | 神經推論執行時期（Node 使用 ONNX Runtime，瀏覽器使用 WASM SIMD）   |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | 內建的 en-US 模型權重與校準器                                      |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | 郵政參考表、國家規則與地址格式化                                   |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | 瀏覽器版本載入器、Web Worker 解析用戶端與離線套件                  |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | 統一 HTTP + OGC API（Common、Features、Search、DGGS）+ OpenAPI 3.1 |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | 適用於 AI 代理的本機 MCP 伺服器                                    |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | 相容 Nominatim 的即插即用 HTTP API                                 |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | 相容 Photon 的即插即用自動補完 HTTP API                            |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | 相容 libpostal 的即插即用解析與展開 HTTP API                       |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | 無 React 依賴的 MapLibre GL JS 地理編碼控制項與 HTTP 轉接器        |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | React 探索元件與無介面 Hooks                                       |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | 跨資料集地址去重與紀錄比對                                         |

## 文件

- [文件與指南](https://mailwoman.post)
- [產品概覽](https://mailwoman.post/product)
- [GitHub 儲存庫](https://github.com/sister-software/mailwoman)

## 授權條款

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼公開義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
