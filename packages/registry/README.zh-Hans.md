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

# @mailwoman/registry

使用带品牌标记（branded）的 TypeScript 类型对标准化地理和语言标识符进行校验、解析与交叉引用，零网络调用。涵盖 ISO 3166-1 国家/地区、IATA 机场、BCP 47 语言标签、ISO 639 语言、ISO 15924 文字、按日期生效的国家/地区分组，以及基于 SIMD 加速的 WebAssembly 批量分类器。

## 安装

```sh
npm install @mailwoman/registry
```

## 快速开始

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

## 子路径与打包体积

从细粒度子路径导入，使打包工具仅保留你实际使用的查询产物：

| 子路径                                        | 提供的内容                                                                          |
| --------------------------------------------- | ----------------------------------------------------------------------------------- |
| `@mailwoman/registry/iso3166/alpha2`          | `isCountryCodeAlpha2`, `parseCountryCodeAlpha2`（85 字节位图）                      |
| `@mailwoman/registry/iso3166/alpha3`          | `isCountryCodeAlpha3`, `parseCountryCodeAlpha3`                                     |
| `@mailwoman/registry/iso3166/records`         | `getCountryByAlpha2`, `getCountryByAlpha3`, `getCountryByNumeric`（含历史曾用代码） |
| `@mailwoman/registry/iso3166/relations`       | `alpha2ForAlpha3`, `alpha3ForAlpha2`, `alpha2ForNumeric`                            |
| `@mailwoman/registry/iata/airports/validate`  | `isAirportCode`, `parseAirportCode`                                                 |
| `@mailwoman/registry/iata/airports/records`   | `getAirportByIATA`, `airportsInCountry`                                             |
| `@mailwoman/registry/overlap/country-airport` | `isCountryAirportCollision`, `interpretCountryOrAirportCode`                        |
| `@mailwoman/registry/bcp47/tag`               | `parseLanguageTag`, `isLanguageTag`, `impliedScript`                                |
| `@mailwoman/registry/iso639/languages`        | `parseLanguageSubtag`, `getLanguage`（抑制文字、宏语言、范围）                      |
| `@mailwoman/registry/iso15924/codes`          | `parseScriptCode`, `getScript`, `unicodeScriptsOf`, `isWrittenInScript`             |
| `@mailwoman/registry/groupings`               | `getGrouping`, `groupingMembers`, `groupingsOf`, `isGroupingID`（政治与大洲分组）   |
| `@mailwoman/registry/normalize`               | `canonicalSpelling`（显式去除首尾空白与转大写，并附带审计标记）                     |

每个谓词函数都会对照编译后的快照检查规范大小写与长度，将 `string` 缩窄为其品牌标记类型。可使用 `inspectArtifact()` 读取任意产物的配置概览和覆盖范围元数据。

## WebAssembly 批量分类

使用内置的标量或 SIMD WebAssembly 模块，在单次边界调用中对大批紧密排列的 3 字母代码进行分类：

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

## 数据归属

由固定版本的开放快照编译生成：[Wikidata](https://www.wikidata.org/) 的 ISO 3166-1 与大洲归属声明（CC0）、[OurAirports](https://ourairports.com/) 的 `airports.csv`（公有领域），以及 [IANA Language Subtag Registry](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry)（CC0 1.0）。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
