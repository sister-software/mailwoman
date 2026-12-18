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

# @mailwoman/soil

在任意美國座標處查詢 USDA NRCS SSURGO 土壤土地利用能力分布。本套件提供以 H3 索引的 SQLite 讀取器與 `soil.db` 建置管線，完整保留多組分土壤混合比例、調查日期與明確的缺漏狀態。

## 安裝

```sh
npm install @mailwoman/soil
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## 功能特性

- **依面積加權的能力分布：** 大多數 SSURGO 製圖單元包含多個土壤組分。每個解析度為 9 的 H3 網格皆儲存 `classShares`、`topClass`、`topClassShare`、`otherShare` 與 `mappedShare`，讓呼叫端始終清楚該網格中有多少比例支援主要類別。
- **五種明確的讀取狀態：** 將評定為不適宜耕作的土地（`classShares` 中的 `"8"` 級）與 `unratedShare`、`notRateableShare`（水域與岩石）、`noDataShare`（`NOTCOM`/`NOTPUB`）以及調查涵蓋範圍之外的 `unknown` 區分開來。
- **雙日期調查來源資訊：** 依調查區記錄 NRCS 的年度表格更新日期（`saverest`）以及底層實地調查日期（`surveySourceDate`）、標題與製圖比例尺。
- **原樣保留條件性農地詞彙：** 完整保留 NRCS 農地分類字串，並搭配 `FarmlandScope`（`farmlandScope`）區分國家定義的優質農地與州級及地方指定。
- **明確的產品限制說明：** 每次讀取皆會在 `reading.limits` 中包含 NRCS 僅供規劃用途的提醒，因為 SSURGO 資料無法取代現場土壤檢測。

## 建置資料庫

使用 [`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI 針對 USDA Soil Data Access 建置並驗證單一調查區或整個州的資料：

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## 資料歸屬

土壤調查資料是由美國農業部自然資源保護局（U.S. Department of Agriculture, Natural Resources Conservation Service，USDA NRCS SSURGO）發布的公開資訊。每個建置完成的資料庫都會在 `layer_manifest.attribution` 中保存該機構要求的署名聲明：

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼分享義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
