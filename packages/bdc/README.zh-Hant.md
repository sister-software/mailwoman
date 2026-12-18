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

# @mailwoman/bdc

依普查區塊或 H3 網格查詢 FCC Broadband Data Collection (BDC) 可用性申報資料，檢視業者速率等級，並將申報紀錄與實體電信基礎設施證據配對分析。

## 安裝

```sh
npm install @mailwoman/bdc
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { BroadbandTechnologyCode, filingLandscape, pluckBroadbandTechnologyCategoryFromCode } from "@mailwoman/bdc"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/bdc.db", { readOnly: true })

const landscape = await filingLandscape(db, {
	geoids: ["360470504012000"],
})

console.log(landscape.vintage, landscape.surveyed_block_count, landscape.filings)
console.log(pluckBroadbandTechnologyCategoryFromCode(BroadbandTechnologyCode.OpticalCarrierFiber)) // "FIBER"
```

## 功能特色

- **區塊申報摘要（`filingLandscape`、`geoidCellResolver`）：** 依技術代碼與下載速率區間（`under-25`、`25-100`、`100-1000`、`gigabit`）彙整不同業者的區塊數，同時明確區分已調查區塊與未調查區域。
- **寬頻宣告證據（`plausibilityCheck`、`nearestInfrastructure`）：** 將 BDC 申報摘要與最近的 k 個電信基礎設施 POI（`telecom_exchange`、`telecom_cabinet`、`data_center`、`tower_comms`）結合，在缺乏調查資料時回傳棄權結果。
- **Dossier 整合（`bdcLayerReadings`、`bdcTechnologyLayer`）：** 將區塊層級的有線與光纖申報轉換為附帶日期的圖層讀數，供 [`@mailwoman/dossier`](https://www.npmjs.com/package/@mailwoman/dossier) 使用。
- **具型別的 FCC 技術定義：** 匯出 `BroadbandTechnologyCode`、`BroadbandTechnologyCategory` 以及涵蓋 DSL、有線、光纖、固定無線與衛星代碼的類別查詢輔助函式。
- **資料庫建置 SDK（`@mailwoman/bdc/sdk/*`）：** 擷取、解析並匯入 FCC 可用性 CSV，產生依 15 位數普查區塊 GEOID 與 H3 網格建立索引的唯讀封裝 `bdc.db` SQLite 圖層。

## CostQuest Fabric 邊界

FCC BDC Fabric（將 Broadband Serviceable Location 的 `location_id` 值對應至建築屋頂點與地塊）由 CostQuest Associates 授權。本套件絕不匯入、散佈或衍生來自 Fabric 的資料。每個儲存的 `location_id` 僅作為不透明的關聯鍵，已取得 Fabric 授權的使用者可自行與其自有副本進行關聯，而所有內建空間索引皆以普查區塊與 H3 粒度運作。

## 資料出處標示

公開的 FCC Broadband Data Collection 可用性申報資料屬於美國政府（Federal Communications Commission）的著作。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
