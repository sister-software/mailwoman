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

# @mailwoman/codex

按国家/地区划分的邮政地址格式化器、版式校验器、规范键构建器与邮政参考库。覆盖 197 个国家和地区，无需网络调用或数据库，可在 Node、浏览器和边缘 Worker 中运行。

## 安装

```sh
npm install @mailwoman/codex
```

## 快速开始

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## 格式化、校验与匹配

- **`formatAddress(components, country, options?)`**（`@mailwoman/codex/address/format`）默认按信封多行格式输出；当设置 `singleLine: true` 时，按各国家/地区的单行惯例拼接各行。缺失的组件不会留下多余的分隔符，未知国家/地区返回 `""`。
- **`formatAddressRow(components, country, options?)`**（`@mailwoman/codex/address/format`）返回格式化后的字符串，以及已放置的组件、被该国家/地区版式省略的 `unplaced` 标签和所选的文字排序。
- **`validateRequiredComponents(components, country, options?)`**（`@mailwoman/codex/address/validate`）检查组件映射是否满足某国家/地区已注册邮政版式中的所有必填槽位。
- **`canonicalKey(components, options?)`**（`@mailwoman/codex/address/key`）生成确定性、小写且去除变音符号的匹配键，用于记录关联。
- **`renderAddress(layout, components)`**（`@mailwoman/codex/address/render`）返回带标签的 `AddressPiece[]` 片段，适用于高亮器或自定义 UI 渲染器。

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## 各国参考表

根导出为主要地址体系（`us`、`fr`、`gb`、`de`、`ca`、`au`、`jp`、`nz`）提供规范邮政数据表和品牌类型：

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| 命名空间 | 内容                                                                             |
| -------- | -------------------------------------------------------------------------------- |
| `us`     | USPS Pub 28 街道后缀、方向词、单元标识符、军邮地址、ZIP 类型、州代码             |
| `fr`     | La Poste 邮政编码工具、CEDEX 规则、省（département）与大区（région）表、街道类型 |
| `gb`     | Royal Mail 邮政编码工具、构成国、邮政城镇惯例                                    |
| `de`     | Deutsche Post 邮政编码（Postleitzahl）工具、联邦州（Bundesland）代码、街道后缀   |
| `ca`     | Canada Post 邮政编码工具、省代码、城市与乡村 FSA 校验                            |
| `au`     | Australia Post 邮政编码工具与州缩写                                              |
| `jp`     | 日本都道府县表与地址工具                                                         |
| `nz`     | 新西兰邮政编码与地区工具                                                         |

地址行骨架源自 Google 的 [libaddressinput](https://github.com/google/libaddressinput)（Apache-2.0）和 UPU S42 模板。

## 相关包

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 将自由文本地址解析为结构化组件
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 邮政编码语法校验、区间检测与粒度层级
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 将解析树对照地名录进行地理消歧
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 的源码公开义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
