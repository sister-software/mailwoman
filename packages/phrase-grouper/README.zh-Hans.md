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

# @mailwoman/phrase-grouper

利用通用结构线索在自由文本地址输入中发现连贯的短语边界。无需地名词典即可输出按置信度排序的 `PhraseProposal` 候选结果，涵盖街道、城市/地区、邮政编码、行政区缩写、门牌号和场所。

## 安装

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## 快速开始

```ts
import { normalize } from "@mailwoman/normalize"
import { groupPhrasesSync } from "@mailwoman/phrase-grouper"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Parkway, Mountain View, CA 94043")
const proposals = groupPhrasesSync(input, computeQueryShape(input))

for (const proposal of proposals.slice(0, 4)) {
	console.log(proposal.kindHypothesis, proposal.span.body, proposal.confidence)
}
```

候选提案可能存在重叠，并按置信度从高到低排序，便于下游消解阶段选择最优的非重叠解析结果。

## 提案短语类型

| 类型                  | 结构触发条件                                    |
| --------------------- | ----------------------------------------------- |
| `STREET_PHRASE`       | 数字后接首字母大写的词组，或带连字符的街道名称  |
| `LOCALITY_PHRASE`     | 分隔符之后或行政区/邮政编码旁的首字母大写词序列 |
| `VENUE_PHRASE`        | 位于街道短语之前的首字母大写短语                |
| `POSTCODE`            | 来自 `QueryShape` 的已识别邮政编码片段          |
| `REGION_ABBREVIATION` | 接近末尾的州或省缩写                            |
| `NUMERIC`             | 独立数字词元（候选门牌号）                      |
| `HYPHENATED_COMPOUND` | 带连字符的名称，例如 `Winston-Salem`            |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — 同步、无副作用的边界提议器，返回 `PhraseProposal[]`。
- `groupPhrases(input, shape, locale?, opts?)` — 异步包装函数，符合 `@mailwoman/core` 的 `RuntimePipelineStages` 接口。
- 各项独立规则（`scoreStreetPhrase`、`scoreLocalityPhrase`、`scoreVenuePhrase`、`scorePostcode`、`scoreRegionAbbreviation`、`scoreNumeric`、`scoreHyphenatedCompound` 和 `tokenizeSegment`）均已导出，可直接调用。

## 相关包

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 运行时流水线协调器，执行短语分组与分组审计
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 对整体查询类型进行分类
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 提供 `computeQueryShape`
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可免除 AGPL 源码公开义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
