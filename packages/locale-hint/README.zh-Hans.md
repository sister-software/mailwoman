<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
