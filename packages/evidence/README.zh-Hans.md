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

# @mailwoman/evidence

严格区分数据源观测到的事实与模型推断出的结论。这个轻量级软件包提供 TypeScript 类型、Zod Schema 以及构造函数，用于表示观测值、关系、先验、经覆盖度校验的排除项以及推导投影。

## 安装

```sh
npm install @mailwoman/evidence
```

## 快速开始

```ts
import { Assertion, EvidenceSchema, observation, prior, relation } from "@mailwoman/evidence"

const observed = observation("example-register", null, { locality: "Paris" })
const membership = relation({
	source: "example-register",
	vintage: "2026-01-01",
	relationship: "locality belongs to region",
	assertion: Assertion.Authoritative,
})
const preference = prior("example-model", "locality", 0.8)

EvidenceSchema.parse(observed)
console.log(membership.score) // null
console.log(preference.kind) // "prior"
```

## 证据模型

| 类型          | 含义                                                                  |
| ------------- | --------------------------------------------------------------------- |
| `observation` | 从已标识来源检索到的值，附带数据版本日期，未标注日期时为 `null`。     |
| `relation`    | 实体之间的权威或推断关联。权威关系拒绝数值评分。                      |
| `prior`       | 用于引导排序的概率权重，但既不证明也不排除候选对象。                  |
| `exclusion`   | 仅当覆盖度允许拒绝时，通过 `requireExclusionBasis()` 构造的负面证据。 |

根入口还导出了 `EpistemicStatus`、`Assertion`、`AssertedProposition`、`StatementKind`、`foldIdentity()`、`projectDerivation()` 和 `buildRegionClaim()`。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可豁免 AGPL 源码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
