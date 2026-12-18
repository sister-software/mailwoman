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

# @mailwoman/tiger

解析與格式化美國人口普查局（US Census）GEOID、驗證州與領地 FIPS 代碼、建立 TIGER/Line shapefile 路徑，並擷取美國人口普查局全國地名錄檔案，提供完整的 TypeScript 型別支援。

## 安裝

```sh
npm install @mailwoman/tiger
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速開始

```ts
import { FIPSStateCode, formatGeoID, parseGeoID, StateName, TIGERLevel, TIGERStateLevelZIPPath } from "@mailwoman/tiger"

const parsed = parseGeoID("482012231001050")
console.log(parsed?.state_code, parsed?.county_code, parsed?.tract_code, parsed?.block_code)
// "48" "201" "223100" "1050"

console.log(formatGeoID(parsed!)) // "482012231001050"
console.log(StateName.TX, FIPSStateCode.TX) // "Texas" "48"

const zipPath = TIGERStateLevelZIPPath(FIPSStateCode.TX, TIGERLevel.Tract, 2023)
// "/geo/tiger/TIGER2023/TRACT/tl_2023_48_tract.zip"
```

## 功能特性

- **GEOID 解析與格式化：** `parseGeoID`、`parseFIPSBlockGeoID`、`parseFIPSTractGeoID`、`formatGeoID` 與 `isGeoIDComponent` 以品牌化（branded）TypeScript 型別處理州、郡、郡下級分區、普查區（tract）、街區組以及 15 位統計街區識別碼。
- **美國州與領地登錄表：** 匯出 `FIPSStateCode`、`FIPSTerritoryCode`、`AdminLevel1Code`、`StateAbbreviation`、`TerritoryAbbreviation`、`StateName` 以及型別述詞（`isStateFIPSCode`、`isStateAbbreviation`、`isStateLevelAbbreviation`）。
- **TIGER 中繼資料表：** 包含強型別的 MAF/TIGER 圖徵類別代碼（`class-code`）、法定/統計區域描述（`legal-statistical-area`）以及功能狀態代碼（`functional-status`）。
- **TIGER/Line 檔案清單：** 透過 `TIGERStateLevelFileName`、`TIGERStateLevelZIPPath`、`TIGERNationZIPPath`、`TIGERStateManifest` 與 `parseTIGERRelease` 產生標準的人口普查局封存路徑及各州 shapefile 清單。
- **下載與地名錄 SDK（`@mailwoman/tiger/sdk/*`）：** 擷取 TIGER/Line shapefile 並解析包含 GNIS 與 GEOID 對照關係的美國人口普查局全國地名錄檔案（`place`、`cousubs` 與 `cbsa`）。

## 資料歸屬

美國人口普查局（US Census Bureau）的 TIGER/Line Shapefiles 與 Gazetteer Files 屬於美國政府作品，依 17 U.S.C. § 105 屬於公有領域。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 的原始碼分享義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
