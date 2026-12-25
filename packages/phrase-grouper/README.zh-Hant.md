<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-active.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/phrase-grouper

運用通用結構線索，在自由文字地址輸入中發掘連貫的片語邊界。無需地名詞典即可輸出依信心度排序的 `PhraseProposal` 候選結果，涵蓋街道、城市／地區、郵遞區號、行政區縮寫、門牌號碼與場所。

## 安裝

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## 快速開始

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

候選提案可能互相重疊，並依信心度由高至低排序，以便下游整合階段選出最佳的不重疊解析結果。

## 提案片語類型

| 類型                  | 結構觸發條件                                     |
| --------------------- | ------------------------------------------------ |
| `STREET_PHRASE`       | 數字後接首字母大寫詞組，或含連字號的街道名稱     |
| `LOCALITY_PHRASE`     | 分隔符之後或行政區／郵遞區號旁的首字母大寫詞序列 |
| `VENUE_PHRASE`        | 位於街道片語之前的首字母大寫片語                 |
| `POSTCODE`            | 來自 `QueryShape` 的已辨識郵遞區號區段           |
| `REGION_ABBREVIATION` | 接近結尾的州或省縮寫                             |
| `NUMERIC`             | 獨立數字權杖（候選門牌號碼）                     |
| `HYPHENATED_COMPOUND` | 含連字號的名稱，例如 `Winston-Salem`             |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — 同步、純函式的邊界提議器，回傳 `PhraseProposal[]`。
- `groupPhrases(input, shape, locale?, opts?)` — 非同步包裝函式，符合 `@mailwoman/core` 的 `RuntimePipelineStages` 介面。
- 各項獨立規則（`scoreStreetPhrase`、`scoreLocalityPhrase`、`scoreVenuePhrase`、`scorePostcodePhrase`、`scoreRegionAbbreviation`、`scoreNumeric`、`scoreHyphenatedCompound` 與 `tokenizeSegment`）均已匯出，可供直接使用。

## 相關套件

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 執行時期管線協調器，執行片語分組與分組稽核
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 分類整體查詢類型
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 提供 `computeQueryShape`
- [Mailwoman 文件](https://mailwoman.post)

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
