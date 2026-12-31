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

# @mailwoman/activity-lexicon

將如 `"pick up a prescription"` 之類的日常搜尋片語對應至穩定的活動概念（如 `obtain_medication`），並附帶地區範圍與可驗證的來源紀錄。每筆項目在發佈前皆已依據來源紀錄完成稽核，確保跨地區的辨識結果維持可預測性。

## 安裝

```sh
npm install @mailwoman/activity-lexicon
```

## 快速開始

```ts
import { normalizeActivityPhrase, readActivityLexicon, resolveActivityPhraseLocale } from "@mailwoman/activity-lexicon"

const lexicon = await readActivityLexicon()
const query = normalizeActivityPhrase("Pick Up A Prescription")

const match = lexicon.phrases.find(
	(entry) => normalizeActivityPhrase(entry.phrase) === query && resolveActivityPhraseLocale(entry, "en-US")
)
// { phrase: "pick up a prescription", activity: "obtain_medication", … }
```

## 內含 API

- `readActivityLexicon()` 載入並稽核內建詞典，拒絕缺乏可驗證證明的項目。
- `normalizeActivityPhrase(phrase)` 套用 NFKC 正規化、空白摺疊與小寫轉換，以確保一致的查詢結果。
- `resolveActivityPhraseLocale(entry, locale)` 將項目的地區限制與 BCP 47 標籤進行比對。
- `auditActivityLexicon(lexicon)` 於執行階段載入前驗證自訂或擴充的詞典檔案。

本套件僅涵蓋片語辨識。各國哪些場所類型可提供特定活動定義於 [`@mailwoman/geographic-model`](https://www.npmjs.com/package/@mailwoman/geographic-model)，而地點名詞則定義於 [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy)。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
