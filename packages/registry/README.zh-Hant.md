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

# @mailwoman/registry

透過具品牌標記（branded）的 TypeScript 型別驗證、解析並交叉參照標準化地理與語言識別碼，無須任何網路呼叫。涵蓋 ISO 3166-1 國家／地區、IATA 機場、BCP 47 語言標籤、ISO 639 語言、ISO 15924 文字、依日期界定的國家／地區分組，以及採用 SIMD 加速的 WebAssembly 批次分類器。

## 安裝

```sh
npm install @mailwoman/registry
```

## 快速開始

```ts
import {
	alpha2ForAlpha3,
	groupingMembers,
	interpretCountryOrAirportCode,
	isCountryCodeAlpha2,
	parseLanguageTag,
	unicodeScriptsOf,
} from "@mailwoman/registry"

isCountryCodeAlpha2("GB") // true (narrows to ISO.CountryCode_3166_1_Alpha2)
alpha2ForAlpha3("AUS") // "AU"
interpretCountryOrAirportCode("AUS") // both Australia (ISO 3166-1) and Austin-Bergstrom Airport (IATA)
parseLanguageTag("JA-JPAN-JP") // canonical RFC 5646 tag: "ja-Jpan-JP"
unicodeScriptsOf("Jpan") // ["Hani", "Hira", "Kana"]
groupingMembers("eu", { at: "2026-12-10" }) // active EU member states on that date
```

## 子路徑與打包大小

從細粒度子路徑匯入，讓打包工具僅保留實際使用的查詢成品：

| 子路徑                                        | 提供內容                                                                            |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2`（85 位元組位元集）                  |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                     |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric`（含過往曾用代碼） |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                            |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                 |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                             |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                        |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage`（抑制文字、巨語言、範圍）                      |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`             |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID`（政治與洲別分組）   |
| `@mailwoman/registry/normalize`               | `canonicalSpelling`（明確修剪空白與轉大寫並附帶稽核旗標）                           |

每個述詞函式都會針對編譯後的快照檢查規範大小寫與長度，將 `string` 限縮為對應的品牌標記型別。可使用 `inspectArtifact()` 讀取任何成品的設定檔與涵蓋範圍中繼資料。

## WebAssembly 批次分類

使用內建的純量或 SIMD WebAssembly 模組，在單次邊界呼叫中分類大批緊密排列的 3 字母代碼：

```ts
import { readFile } from "node:fs/promises"

import { ClassifyMask, createRegistry, preferredWasmVariant, registryWasmURL } from "@mailwoman/registry/wasm"

const wasm = await readFile(registryWasmURL(preferredWasmVariant()))
const registry = await createRegistry({ wasm })

const packed = new TextEncoder().encode("AUSSFOGBR")
const masks = new Uint8Array(3)
registry.countryAirport.classifyManyInto(packed, masks)
// masks[0] === ClassifyMask.Country | ClassifyMask.Airport | ClassifyMask.Collision
```

## 資料來源標示

編譯自固定版本的開放快照：[Wikidata](https://www.wikidata.org/) 的 ISO 3166-1 與洲別歸屬宣告（CC0）、[OurAirports](https://ourairports.com/) 的 `airports.csv`（公眾領域）、[IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry)（CC0 1.0），以及[世界銀行](https://www.worldbank.org/ext/en/legal/terms-conditions/datasets)國家所得組別分類（CC BY 4.0）。

## 授權

採用 `Apache-2.0` 授權——請見 [`LICENSE`](./LICENSE) 與 [`NOTICE`](./NOTICE)。
