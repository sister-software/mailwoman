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

# @mailwoman/core

[Mailwoman](https://mailwoman.post) 地址解析器的运行时核心。它提供分阶段流水线协调器、BIO 到解析树解码器、序列化器、分词原语以及数据根目录路径解析能力。

大多数应用可以直接安装顶层包 [`mailwoman`](https://www.npmjs.com/package/mailwoman)。当你需要组装自定义解析流水线，或围绕解码后的 `AddressTree` 值构建工具时，请使用 `@mailwoman/core`。

## 安装

```sh
npm install @mailwoman/core
```

## 快速开始

将带标签的 BIO 词元解码为结构化的 `AddressTree` 并序列化为 JSON：

```ts
import { buildAddressTree, decodeAsJSON } from "@mailwoman/core/decoder"

const tree = buildAddressTree("1600 Amphitheatre Pkwy, Mountain View, CA 94043", [
	{ piece: "1600", label: "B-house_number", start: 0, end: 4, confidence: 0.99 },
	{ piece: "Amphitheatre", label: "B-street", start: 5, end: 17, confidence: 0.98 },
	{ piece: "Pkwy", label: "I-street", start: 18, end: 22, confidence: 0.97 },
	{ piece: "Mountain", label: "B-locality", start: 24, end: 32, confidence: 0.99 },
	{ piece: "View", label: "I-locality", start: 33, end: 37, confidence: 0.99 },
	{ piece: "CA", label: "B-region", start: 39, end: 41, confidence: 0.99 },
	{ piece: "94043", label: "B-postcode", start: 42, end: 47, confidence: 0.99 },
])

console.log(decodeAsJSON(tree))
```

使用 `runPipeline` 组合自定义的运行时阶段：

```ts
import { runPipeline } from "@mailwoman/core/pipeline"
import { normalize } from "@mailwoman/normalize"

const result = await runPipeline("1600 Amphitheatre Pkwy, Mountain View, CA 94043", {
	normalize,
})

console.log(result.normalized.normalized, result.timing)
```

## 子路径导出

| 子路径                         | 用途                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `@mailwoman/core/pipeline`     | `runPipeline`、阶段执行器、`RequestContext`、故障跟踪与流水线类型                                         |
| `@mailwoman/core/decoder`      | `buildAddressTree`、`decodeAsJSON`、`decodeAsTuples`、`decodeAsXML`、`createCalibrator` 与 `validateTree` |
| `@mailwoman/core/tokenization` | `Span`、`Graph`、`TextFragment` 与片段归一化辅助函数                                                      |
| `@mailwoman/core/resolver`     | `ResolverBackend`、`ResolveOpts`、`ResolvedPlace` 与地点 ID 编解码器                                      |
| `@mailwoman/core/data-root`    | 感知环境的数据、缓存与临时根目录路径构建器                                                                |
| `@mailwoman/core/layers`       | 空间图层清单模式与来源辅助函数                                                                            |
| `@mailwoman/core/types`        | `Classification`、`ClassificationsMatchMap` 与共享映射类型                                                |

## 数据根目录

`@mailwoman/core/data-root` 将数据划分为四个根目录，使构建产物、缓存与快照彼此隔离：

| 类型     | 环境变量               | 作用                                     |
| -------- | ---------------------- | ---------------------------------------- |
| 临时目录 | `MAILWOMAN_TEMP_ROOT`  | 临时构建暂存文件                         |
| 当前源   | `MAILWOMAN_CACHE_ROOT` | 可重新抓取的上游数据源与下载缓存         |
| 快照源   | `MAILWOMAN_DATA_ROOT`  | 位于 `snapshots/` 下的带日期只读上游快照 |
| 构建产物 | `MAILWOMAN_DATA_ROOT`  | 可复现的地名词典、地址与语料产物         |

## 相关包

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 完整的 CLI 与高层解析器 API
- [`@mailwoman/normalize`](https://www.npmjs.com/package/@mailwoman/normalize) — 确定性输入归一化
- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) — 适用于 Node、浏览器与 Workers 的神经分类器运行时
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
