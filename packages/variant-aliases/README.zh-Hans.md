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

# @mailwoman/variant-aliases

根据调用方的语言区域（locale），将区域俚语和本地品牌名称映射为规范的设施类别与品牌显示名称。在澳大利亚将 `servo` 映射为 `fuel`，在日本将 `マクド` 映射为 `McDonald's`，在魁北克将 `PFK` 映射为 `KFC`，查询时零外部依赖。

## 安装

```sh
npm install @mailwoman/variant-aliases
```

## 快速开始

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

设施别名会解析为类别（例如 `fuel`）。品牌别名会解析为显示名称（例如 `McDonald's`）。

## 语言区域匹配

`lookupVariantAliases` 会去除首尾空白、将输入转为小写，并将整个短语与内置别名表进行匹配。它不会从更长的查询中提取子串，也不进行模糊匹配。

| 语言区域关系     | 置信度 |
| ---------------- | ------ |
| 精确语言区域标签 | `1`    |
| 共享语言子标签   | `0.5`  |
| 不同语言         | 不匹配 |

语言区域比较区分大小写，因此请传入大小写一致的 BCP 47 标签（例如 `en-AU` 或 `fr-CA`）。例如，在 `en-US` 下查询 `servo` 仍会通过语言回退匹配 `en-AU` 条目，置信度为 `0.5`。

## API

- `lookupVariantAliases(text, locale)` 返回按置信度从高到低排序的匹配别名。
- `resolveLocaleScope(locales, locale)` 直接评估语言区域范围匹配。`null` 语言区域列表表示无限制，而受限于特定范围的条目在未检测到语言区域时返回 `null`。
- `getAllAliases()` 返回所有内置的只读别名记录。
- `VARIANT_ALIAS_VERSION` 标识内置别名表的版本。

如需完整的类别与品牌分类体系查询，请参阅 [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
