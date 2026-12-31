<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/evidence

データソースが観測した事実とモデルが推論した結果を明確に区別します。この軽量パッケージは、観測、関係、事前確率（prior）、カバレッジ検証済みの除外、導出射影のための TypeScript 型、Zod スキーマ、コンストラクタを提供します。

## インストール

```sh
npm install @mailwoman/evidence
```

## クイックスタート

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

## エビデンスモデル

| 種別          | 表す内容                                                                              |
| ------------- | ------------------------------------------------------------------------------------- |
| `observation` | 識別されたソースから取得された値。版日付、または日付がない場合は `null` を持ちます。  |
| `relation`    | エンティティ間の権威的または推論による関連。権威的関係は数値スコアを拒否します。      |
| `prior`       | 候補を証明も除外もせずにランキングを導く確率的重み。                                  |
| `exclusion`   | カバレッジが拒否を許容する場合に限り `requireExclusionBasis()` で構築される否定証拠。 |

ルートエントリからは `EpistemicStatus`、`Assertion`、`AssertedProposition`、`StatementKind`、`foldIdentity()`、`projectDerivation()`、`buildRegionClaim()` もエクスポートされます。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
