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
