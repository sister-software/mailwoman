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
