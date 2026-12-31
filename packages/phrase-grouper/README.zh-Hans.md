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
- 各项独立规则（`scoreStreetPhrase`、`scoreLocalityPhrase`、`scoreVenuePhrase`、`scorePostcodePhrase`、`scoreRegionAbbreviation`、`scoreNumeric`、`scoreHyphenatedCompound` 和 `tokenizeSegment`）均已导出，可直接调用。

## 相关包

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 运行时流水线协调器，执行短语分组与分组审计
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 对整体查询类型进行分类
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 提供 `computeQueryShape`
- [Mailwoman 文档](https://mailwoman.post)

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可免除 AGPL 源码公开义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
