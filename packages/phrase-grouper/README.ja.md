<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-1d40bc?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
- 個別のルール（`scoreStreetPhrase`、`scoreLocalityPhrase`、`scoreVenuePhrase`、`scorePostcode`、`scoreRegionAbbreviation`、`scoreNumeric`、`scoreHyphenatedCompound`、`tokenizeSegment`）も直接使用できるようエクスポートされています。

## 関連パッケージ

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — フレーズグルーピングとその監査を実行するランタイムパイプラインコーディネーター
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — クエリ全体の種別を分類
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` を提供
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
