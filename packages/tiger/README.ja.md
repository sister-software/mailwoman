<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/tiger

米国国勢調査（US Census）GEOID のパースおよびフォーマット、州・準州 FIPS コードの検証、TIGER/Line シェープファイルパスの構築、および米国国勢調査局の全国ガゼティアファイル取得を完全な TypeScript 型定義とともに提供します。

## インストール

```sh
npm install @mailwoman/tiger
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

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

## 主な機能

- **GEOID のパースとフォーマット:** `parseGeoID`、`parseFIPSBlockGeoID`、`parseFIPSTractGeoID`、`formatGeoID`、`isGeoIDComponent` が、ブランド付き TypeScript 型で州、郡、郡下位区分、国勢調査区（tract）、ブロックグループ、および 15 桁の集計ブロック識別子を扱います。
- **米国州・準州レジストリ:** `FIPSStateCode`、`FIPSTerritoryCode`、`AdminLevel1Code`、`StateAbbreviation`、`TerritoryAbbreviation`、`StateName` および型述語（`isStateFIPSCode`、`isStateAbbreviation`、`isStateLevelAbbreviation`）をエクスポートします。
- **TIGER メタデータテーブル:** 型付きの MAF/TIGER Feature Class Codes（`class-code`）、Legal/Statistical Area Descriptions（`legal-statistical-area`）、および機能ステータスコード（`functional-status`）を含みます。
- **TIGER/Line ファイルマニフェスト:** `TIGERStateLevelFileName`、`TIGERStateLevelZIPPath`、`TIGERNationZIPPath`、`TIGERStateManifest`、`parseTIGERRelease` を通じて、国勢調査局の正規アーカイブパスと州別シェープファイルマニフェストを生成します。
- **ダウンロードおよびガゼティア SDK（`@mailwoman/tiger/sdk/*`）:** TIGER/Line シェープファイルを取得し、GNIS と GEOID の対応関係を含む米国国勢調査局の全国ガゼティアファイル（`place`、`cousubs`、`cbsa`）をパースします。

## データ出典

米国国勢調査局（US Census Bureau）の TIGER/Line Shapefiles および Gazetteer Files は米国連邦政府の著作物であり、17 U.S.C. § 105 に基づきパブリックドメインに属します。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
