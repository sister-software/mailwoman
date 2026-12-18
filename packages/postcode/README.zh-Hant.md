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

# @mailwoman/postcode

國際郵遞區號語法驗證、區間偵測、部分補全檢查，以及零拷貝二進位郵遞區號讀取器。所有操作皆在記憶體中針對字串或 `Uint8Array` 緩衝區執行，不依賴檔案系統。

## 安裝

```sh
npm install @mailwoman/postcode
```

## 快速開始

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

檢查部分郵遞區號前綴是否能補全為有效代碼，或在完整地址列中偵測郵遞區號區間：

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## 語法、歸屬與地理

`@mailwoman/postcode` 將三個截然不同的問題區分開來：

- **語法（`acceptPostcode`、`hasPostcodeForm`、`countriesFromPostcodeFormat`、`canComplete`）：** 檢查完整或部分值是否符合某國家的郵遞區號語法（包含常見書寫變體，例如不含連字號的美國 ZIP+4）。五位數字等共用格式會回傳所有相符的國家。
- **歸屬（`PostcodeBinaryLookup`、`RangePostcodeBinaryLookup`、`PostcodePrefixIndexLookup`）：** 從 `Uint8Array` 或 HTTP 位元組範圍讀取精簡的 `PCB1` 精確代碼二進位檔與 `PFX1` 前綴索引，不需載入 JavaScript 雜湊表即可驗證已分配的代碼。
- **地理（`subregionsForPostcode`、`candidateSystemsForPostcode`、`isUnitGradePostcodeHit`、`areaPostcodeLeadsLocality`）：** 將前綴對應至次區域，並提供經量測的郵遞區號粒度層級（單元級與區域級）。

## 子路徑匯出

| 子路徑                                       | 主要匯出                                                                                                                                                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | `postal` 語法族、`postalCandidates`、`acceptingCountries`、`splitPrintedPostcode`                                                                                                                                            |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape`（組合 `structure` 與 `postal` 辨識器）                                                                                                                                                                   |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`、`serializePostcodeBinary`、GB 區段彙總器                                                                                                                                                             |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## 相關套件

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — 驅動 `postal` 與 `computeQueryShape` 的 WebAssembly 語法引擎
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — 各國地址格式化與郵政對照表
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 套用郵遞區號一致性的地址樹解析器
- [Mailwoman 文件](https://mailwoman.post)

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權免除 AGPL 原始碼共享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
