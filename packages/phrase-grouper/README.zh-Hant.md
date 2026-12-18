<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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
- 各項獨立規則（`scoreStreetPhrase`、`scoreLocalityPhrase`、`scoreVenuePhrase`、`scorePostcode`、`scoreRegionAbbreviation`、`scoreNumeric`、`scoreHyphenatedCompound` 與 `tokenizeSegment`）均已匯出，可供直接使用。

## 相關套件

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — 執行時期管線協調器，執行片語分組與分組稽核
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — 分類整體查詢類型
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 提供 `computeQueryShape`
- [Mailwoman 文件](https://mailwoman.post)

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——詳見 [mailwoman.post/license](https://mailwoman.post/license)。
