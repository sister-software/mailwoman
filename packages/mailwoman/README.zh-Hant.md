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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

在 Node.js、容器與瀏覽器中完全離線解析、地理編碼並比對國際地址。

只需一次 `npm install`，`mailwoman` 即隨附 CLI、TypeScript 函式庫，以及涵蓋超過 215 個地區拉丁文與 CJK 文字的 ~22 MiB 全球神經網路模型。搭配本機 SQLite 資料層即可在不到 1 GB RAM 內執行全球地理編碼，搭配 `@mailwoman/match` 與 `@mailwoman/entity-resolution` 執行欄位感知的紀錄比對，或啟動即插即用的 Nominatim、Photon、libpostal 與 OGC API 伺服器。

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

需要 Node.js 24+（`^24.24 || >=26.15.1`）。

## 運作方式

Mailwoman 將地址理解清楚地切分為兩個部分：

- **精巧的神經編碼器負責學習語法。** 一個 2,260 萬參數的 byte-stem Transformer 在 49 個標籤的郵政結構上執行 BIO 詞元分類。它是非生成式、具確定性的，且在 CPU 上執行迅速。
- **本機地名錄負責掌握地理資訊。** 一個具來源追蹤的 Who's On First SQLite 資料庫會將解析出的元件對應至真實地點與座標。

地理知識在推論時以軟性輸入錨點的形式傳入——它引導分類而不會覆寫模型判斷。每個解析節點皆記錄解碼器信心分數，並可選用保序校準表，將對應模型版本的原始分數映射至實測頻率。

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
mailwoman registry run --sources config.json --out entities.geojson

# Inspect your local install and see one-command fixes
mailwoman doctor
```

## 函式庫 API

`createParser` 只會載入一次隨附的全球模型，並在多次呼叫之間保持暖機狀態。您可以使用 `await using` 自動釋放，或在長駐伺服器中保留單一執行個體，並於關閉時呼叫 `await parser[Symbol.asyncDispose]()`。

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

- `tree` — 階層式 `AddressTree`，每個節點皆附帶信心分數
- `kind` — 偵測到的查詢類型（`structured_address`、`postcode_only`、`locality_only` 等）與信心分數
- `locale` — 偵測或明確指定的地區設定
- `queryShape` — 結構化輸入先驗資訊
- `timing` — 各階段的實際耗時細分

## 地址地理編碼與空間圖層

使用 `mailwoman data pull places` 下載全球地名錄，或安裝 `@mailwoman/resolver-wof-sqlite` 以透過程式執行座標解析：

```sh
# Coordinate resolution (`mailwoman geocode` and `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

以程式呼叫時，可將 `WOFCandidateTableLookup`（來自 `@mailwoman/resolver-wof-sqlite`）與 `createWOFResolver`（來自 `@mailwoman/resolver`）搭配使用，並將此定位解析器傳入 `mailwoman/engine/runtime-pipeline` 的 `createRuntimePipeline`。完成解析後，`result.tree` 的根節點將包含 `placeID` 與座標。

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

每個管線階段與執行時期介面皆以獨立套件發布。`mailwoman` 已預先整合核心堆疊，安裝即可使用。

| 套件                                                                                               | 用途                                                                                                             |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | 整合 CLI 與 `createParser` 函式庫                                                                                |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | 瀏覽器、Docker、代理、去重與 BYOD 工作流程的專案鷹架工具                                                         |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | 核心型別、管線協調器、解碼器與詞典                                                                               |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | 神經推論執行時期（Node 預設採用 Rust N-API `NativeNeuralRunner` 並支援 ONNX Runtime 備援，瀏覽器採用 WASM SIMD） |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | 隨附的 en-US 全球 byte-stem 模型權重                                                                             |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | 郵政參考表、國家規則與地址格式化                                                                                 |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | 瀏覽器版本載入器、Web Worker 解析用戶端與離線套件                                                                |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | 統一 HTTP + OGC API（Common、Features、Search、DGGS）+ OpenAPI 3.1                                               |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | 適用於 AI 代理的本機 MCP 伺服器                                                                                  |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | 相容 Nominatim 的即插即用 HTTP API                                                                               |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | 相容 Photon 的即插即用自動完成 HTTP API                                                                          |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | 相容 libpostal 的即插即用解析與展開 HTTP API                                                                     |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | 無 React 依賴的 MapLibre GL JS 地理編碼控制項與 HTTP 轉接器                                                      |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | React 探索元件與無介面 Hooks                                                                                     |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | 跨資料集地址去重與紀錄比對                                                                                       |

## 文件

- [文件與指南](https://mailwoman.post)
- [產品概覽](https://mailwoman.post/product)
- [GitHub 儲存庫](https://github.com/sister-software/mailwoman)

## 授權條款

採 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼公開義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
