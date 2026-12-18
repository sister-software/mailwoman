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

# @mailwoman/gazetteer

讀取 Who's On First (WOF) 記錄、比較地名類型粒度、走訪多分支行政層級，並建置驅動 Mailwoman 地理編碼器的地理圖層。

如需執行時期的 SQLite 地點查詢，請參閱 [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite)。如需地址片段解析，請參閱 [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver)。

## 安裝

```sh
npm install @mailwoman/gazetteer
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

### 比較地名類型

```ts
import {
	isAtLeastAsSpecific,
	isStrictlyFiner,
	placetypeSpecificity,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"

isStrictlyFiner("locality", "region") // true
isAtLeastAsSpecific("locality", "locality") // true
placetypeSpecificity("custom") // null
```

更高的粒度等級代表更精細的地理單元。當任一地名類型未分級時，兩個比較輔助函式都會回傳 `null`。

### 讀取本機 WOF 記錄

```ts
import { readWOFFeature, resolveWOFDataDir } from "@mailwoman/gazetteer/whosonfirst/extract-repo"

const dataDir = await resolveWOFDataDir("/data/wof-repos", "admin", "US")

if (dataDir === null) {
	throw new Error("The US administrative repository is missing")
}

const feature = await readWOFFeature(85977539, [dataDir])

if (feature !== null) {
	console.log(feature.properties["wof:name"], feature.properties["wof:placetype"])
}
```

`pluckPlacetypeSpec` 以及核心記錄型別（`WOFFeature`、`WOFProperties`、`ParsedWOFPlacetype`）均同時從套件根目錄與 `@mailwoman/gazetteer/whosonfirst/placetypes/admin` 匯出。

### 走訪多分支層級

```ts
import { agreedHierarchyAncestors, hierarchyAncestorsInAnyBranch } from "@mailwoman/gazetteer/whosonfirst/hierarchy"

const branches = [
	{ country_id: 1, region_id: 2, county_id: 3, locality_id: 5 },
	{ country_id: 1, region_id: 2, county_id: 4, locality_id: 5 },
]

agreedHierarchyAncestors(5, branches) // [2, 1]
hierarchyAncestorsInAnyBranch(5, branches) // Map { 1 => "country", 2 => "region", 3 => "county", 4 => "county" }
```

## 建置地名錄資料庫

`@mailwoman/gazetteer/tools/*` 下的建置管線透過 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 提供：

| 命令                                  | 用途                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `mailwoman gazetteer inspect sync`    | 在設定的根目錄下複製或更新 Who's On First 資料儲存庫。                     |
| `mailwoman gazetteer build admin`     | 匯入 WOF、Overture 與 GeoNames 行政資料，並進行擴充、建立索引與驗證。      |
| `mailwoman gazetteer build candidate` | 從行政圖層與補充圖層建置候選資料庫。                                       |
| `mailwoman gazetteer build fts`       | 建置 SQLite 全文檢索索引。                                                 |
| `mailwoman gazetteer build fst`       | 建置精簡的 FST v7 有限狀態名稱索引（完整格式與僅供解碼器使用的精簡格式）。 |
| `mailwoman gazetteer verify`          | 依據清單與結構檢查驗證已建置的地名錄資料庫。                               |

設定 `MAILWOMAN_DATA_ROOT` 以選擇已建置資料庫的存放位置。

## 資料出處

本套件僅散佈程式碼。建置產生的地名錄資料庫整合了包括 Who's On First、GeoNames 與 Overture Maps 在內的上游開放資料集，各自的授權條款與出處標示要求均記錄於每個資料庫的 `layer_manifest` 中。

## 相關套件

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) 將剖析後的地址片段對照地名錄候選項目進行解析。
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) 在 Node.js 中查詢 SQLite 地點資料庫。
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) 提供瀏覽器端的 SQLite 後端。
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) 提供國家參考資料與地址格式慣例。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼共享義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
