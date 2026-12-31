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

# @mailwoman/phrase-grouper

普遍的な構造的手がかりを用いて、自由記述の住所入力から一貫したフレーズ境界を検出します。地名辞書を使用せずに、通り名、市区町村・地域、郵便番号、州・地方の略称、番地、施設名のランク付き `PhraseProposal` 候補を出力します。

## インストール

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## クイックスタート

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

提案候補は重複する場合があり、後段の統合処理が最も確度の高い非重複の解析結果を選択できるよう、信頼度の高い順に並べられています。

## 提案されるフレーズ種別

| 種別                  | 構造トリガー                                                       |
| --------------------- | ------------------------------------------------------------------ |
| `STREET_PHRASE`       | 数字と先頭大文字の単語列、またはハイフン付きの通り名               |
| `LOCALITY_PHRASE`     | 区切り文字の後ろ、または地域・郵便番号に隣接する先頭大文字の単語列 |
| `VENUE_PHRASE`        | 通りフレーズの前にある先頭大文字のフレーズ                         |
| `POSTCODE`            | `QueryShape` から認識された郵便番号スパン                          |
| `REGION_ABBREVIATION` | 末尾付近の州または地方の略称                                       |
| `NUMERIC`             | 独立した数値トークン（番地候補）                                   |
| `HYPHENATED_COMPOUND` | `Winston-Salem` のようなハイフン区切りの複合名                     |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — `PhraseProposal[]` を返す同期的で純粋な境界提案関数。
- `groupPhrases(input, shape, locale?, opts?)` — `@mailwoman/core` の `RuntimePipelineStages` インターフェースに適合する非同期ラッパー。
- 個別のルール（`scoreStreetPhrase`、`scoreLocalityPhrase`、`scoreVenuePhrase`、`scorePostcodePhrase`、`scoreRegionAbbreviation`、`scoreNumeric`、`scoreHyphenatedCompound`、`tokenizeSegment`）も直接使用できるようエクスポートされています。

## 関連パッケージ

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — フレーズグルーピングとその監査を実行するランタイムパイプラインコーディネーター
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — クエリ全体の種別を分類
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` を提供
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
