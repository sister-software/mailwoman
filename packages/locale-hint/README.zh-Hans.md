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

# @mailwoman/locale-hint

快速、无需词典的地址查询区域设置检测。无需加载地名词典，即可根据文字组成、邮政编码格式和调用方偏好推导出按优先级排序的 `LocaleHint`。

## 安装

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## 快速开始

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## 优先级机制

`detectLocale(shape, opts?)` 同步执行并返回包含所选 `locale`、`confidence`、已排序 `alternatives`、检测到的 `script` 占比以及 `source` 的 `LocaleHint`：

1. **调用方显式提示（`opts.hint`）：** 始终优先，返回 `source: "caller"` 且置信度为 `1`，同时仍会根据输入结构填充 `alternatives`。
2. **环境区域设置（`opts.environmentLocale`）：** 未传入显式提示时优先，返回 `source: "environment"`。
3. **结构化检测：** 对非拉丁文字（`scoreByScript`）和具有区分度的邮政编码形态（`scoreByPostcode`）进行评分。
4. **设备回退（`opts.machinePreferences`）：** 仅在未匹配到任何文字或邮政编码依据时生效。

## 导出

- `detectLocale(shape, opts?)` — 返回 `LocaleHint` 的主同步检测器
- `scoreByScript(shape)` — 基于文字的区域候选评分器
- `scoreByPostcode(shape)` — 基于邮政编码格式的区域候选评分器
- `scoreFallback(shape)` — 默认回退候选评分器

## 相关包

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` 生成 `QueryShape` 输入
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 根据规范化输入和 `QueryShape` 对查询类型进行分类
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — `LocaleHint` 类型与流水线协调器
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
