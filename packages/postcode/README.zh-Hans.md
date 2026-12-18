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

# @mailwoman/postcode

国际邮政编码语法校验、区间检测、部分补全检查以及零拷贝二进制邮编读取器。所有操作均在内存中针对字符串或 `Uint8Array` 缓冲区执行，不依赖文件系统。

## 安装

```sh
npm install @mailwoman/postcode
```

## 快速开始

```ts
import { acceptPostcode, countriesFromPostcodeFormat, subregionsForPostcode } from "@mailwoman/postcode"

acceptPostcode("SW1A 1AA", "GB") // true
countriesFromPostcodeFormat("110 00") // ["CZ", "SK", "SE", "GR"]
subregionsForPostcode("35203", "US") // [{ key: "AL", isoid: "AL" }]
```

检查部分邮编前缀是否能够补全为有效编码，或在完整地址行中检测邮编区间：

```ts
import { canComplete } from "@mailwoman/postcode"
import { findPostcodeSpans } from "@mailwoman/postcode/postal-spans"

canComplete("SW1A", { countries: ["GB"] })
findPostcodeSpans("10 Downing Street, London SW1A 2AA")
```

## 语法、归属与地理

`@mailwoman/postcode` 将三个不同的问题清晰分离：

- **语法（`acceptPostcode`、`hasPostcodeForm`、`countriesFromPostcodeFormat`、`canComplete`）：** 检查完整值或部分值是否符合某国的邮编语法（包括常见书写变体，例如不带连字符的美国 ZIP+4）。五位数字等共享格式会返回所有匹配的国家。
- **归属（`PostcodeBinaryLookup`、`RangePostcodeBinaryLookup`、`PostcodePrefixIndexLookup`）：** 从 `Uint8Array` 或 HTTP 字节范围读取紧凑的 `PCB1` 精确编码二进制文件与 `PFX1` 前缀索引，无需加载 JavaScript 哈希表即可验证已分配的编码。
- **地理（`subregionsForPostcode`、`candidateSystemsForPostcode`、`isUnitGradePostcodeHit`、`areaPostcodeLeadsLocality`）：** 将前缀映射到子区域，并提供经实测的邮编粒度层级（单元级与区域级）。

## 子路径导出

| 子路径                                       | 主要导出                                                                                                                                                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/postcode`                        | `acceptPostcode`, `hasPostcodeForm`, `canComplete`, `countriesFromPostcodeFormat`, `subregionsForPostcode`, `normalizePostcodeDisplay`, `candidateSystemsForPostcode`, `isUnitGradePostcodeHit`, `areaPostcodeLeadsLocality` |
| `@mailwoman/postcode/postal-spans`           | `findPostcodeSpans`                                                                                                                                                                                                          |
| `@mailwoman/postcode/recognizer/postal`      | `postal` 语法族、`postalCandidates`、`acceptingCountries`、`splitPrintedPostcode`                                                                                                                                            |
| `@mailwoman/postcode/recognizer/query-shape` | `computeQueryShape`（组合 `structure` 与 `postal` 识别器）                                                                                                                                                                   |
| `@mailwoman/postcode/binary-resolver`        | `PostcodeBinaryLookup`、`serializePostcodeBinary`、GB 邮编扇区聚合器                                                                                                                                                         |
| `@mailwoman/postcode/range-binary-resolver`  | `RangePostcodeBinaryLookup`, `httpPostcodeRangeReader`                                                                                                                                                                       |
| `@mailwoman/postcode/prefix`                 | `PostcodePrefixIndexLookup`, `serializePostcodePrefixIndex`                                                                                                                                                                  |

## 相关包

- [`@mailwoman/recognizer`](https://www.npmjs.com/package/@mailwoman/recognizer) — 驱动 `postal` 与 `computeQueryShape` 的 WebAssembly 语法引擎
- [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — 按国家划分的地址格式与邮政参考表
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 应用邮编一致性的地址树解析器
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
