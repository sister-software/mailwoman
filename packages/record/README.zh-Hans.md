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

# @mailwoman/record

为地理编码优先的匹配与去重构建简洁的纯 TypeScript 记录。规范化邮政地址，解析包含称谓、后缀和姓氏介词的人名，并结合司法管辖区与行业领域去除机构名称中的法律实体后缀。

## 安装

```sh
npm install @mailwoman/record
```

## 快速开始

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { canonicalKey: "1600 amphitheatre pkwy mountain view ca 94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## 规范化器

- **地址记录**（`@mailwoman/record/address`） — `toPostalAddress()` 将解析后的地址组成部分与确定性匹配键及来自 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) 的格式化字符串配对，`withGeocode()` 附加解析后的坐标与层级元数据。
- **人名**（`@mailwoman/record/name`） — `parsePersonName()` 拆分前缀、名与中间名、姓氏介词（`van`、`de la`、`von`）、姓氏、辈分与职业后缀及昵称，支持 `Last, First` 倒序格式。
- **机构名称**（`@mailwoman/record/organization`） — `canonicalizeOrganizationName()` 提取 DBA 子句并去除法律形式（`LLC`、`GmbH`、`SAS`），支持可选的 `{ jurisdiction, domain }` 规则包（例如 `{ domain: "healthcare" }` 以保留医学缩写）。

将这些规范化器与 [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) 或 [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) 配合使用，即可实现端到端记录关联。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
