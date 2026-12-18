<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/tiger

解析与格式化美国人口普查局（US Census）GEOID、校验州和领地 FIPS 代码、构建 TIGER/Line shapefile 路径，并获取美国人口普查局全国地名录文件，提供完整的 TypeScript 类型支持。

## 安装

```sh
npm install @mailwoman/tiger
```

需要 Node.js `^24.22.3 || >=26.13.1`。

## 快速开始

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

- **GEOID 解析与格式化：** `parseGeoID`、`parseFIPSBlockGeoID`、`parseFIPSTractGeoID`、`formatGeoID` 和 `isGeoIDComponent` 使用带品牌标记的 TypeScript 类型处理州、县、县下级分区、普查区（tract）、街区组以及 15 位统计街区标识符。
- **美国州与领地注册表：** 导出 `FIPSStateCode`、`FIPSTerritoryCode`、`AdminLevel1Code`、`StateAbbreviation`、`TerritoryAbbreviation`、`StateName` 以及类型谓词（`isStateFIPSCode`、`isStateAbbreviation`、`isStateLevelAbbreviation`）。
- **TIGER 元数据表：** 包含带类型的 MAF/TIGER 要素类代码（`class-code`）、法定/统计区域描述（`legal-statistical-area`）以及功能状态代码（`functional-status`）。
- **TIGER/Line 文件清单：** 通过 `TIGERStateLevelFileName`、`TIGERStateLevelZIPPath`、`TIGERNationZIPPath`、`TIGERStateManifest` 和 `parseTIGERRelease` 生成标准的人口普查局归档路径和按州划分的 shapefile 清单。
- **下载与地名录 SDK（`@mailwoman/tiger/sdk/*`）：** 下载 TIGER/Line shapefile 并解析包含 GNIS 与 GEOID 对应关系的美国人口普查局全国地名录文件（`place`、`cousubs` 和 `cbsa`）。

## 数据归属

美国人口普查局（US Census Bureau）的 TIGER/Line Shapefiles 和 Gazetteer Files 属于美国政府作品，依据 17 U.S.C. § 105 属于公有领域。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
