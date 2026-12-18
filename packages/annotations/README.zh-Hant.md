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

# @mailwoman/annotations

為任何地理編碼座標擴充時區、UN/LOCODE、NUTS 區域、座標格式（DMS、MGRS、geohash、Maidenhead、Web Mercator）、貨幣、國際電話區碼與日照時間——並一次序列化為原生 camelCase、相容 OpenCage 的 JSON 或 schema.org `Place` JSON-LD。

## 安裝

```sh
npm install @mailwoman/annotations
```

## 快速開始

```ts
import { composeAnnotators, toOpenCage, toSchemaOrg, type Annotator } from "@mailwoman/annotations"

const flagAnnotator: Annotator = ({ countryCode }) => (countryCode === "US" ? { flag: "🇺🇸" } : {})

const annotate = composeAnnotators([flagAnnotator])
const set = await annotate({ lat: 38.8977, lon: -77.0365, countryCode: "US" })

toOpenCage(set) // { flag: "🇺🇸" }
toSchemaOrg({
	lat: 38.8977,
	lon: -77.0365,
	streetAddress: "1600 Pennsylvania Ave NW",
	locality: "Washington",
	region: "DC",
	postalCode: "20500",
	countryCode: "US",
})
```

## 運作方式

每個擴充提供者均實作 `Annotator` 簽章 `(input: AnnotatorInput) => Partial<AnnotationSet>`，並僅回傳自身負責的欄位。`composeAnnotators()` 會並行執行所有標註器，將結果合併至 `emptyAnnotationSet()`，並隔離錯誤，使單一提供者拋出例外時絕不會中斷整體回應。

現成的標註器以獨立套件提供：

- [`@mailwoman/timezone-lookup`](https://www.npmjs.com/package/@mailwoman/timezone-lookup) — IANA 時區與 UTC 偏移量
- [`@mailwoman/nuts-lookup`](https://www.npmjs.com/package/@mailwoman/nuts-lookup) — 歐盟 NUTS 統計區域代碼
- [`@mailwoman/un-locode-lookup`](https://www.npmjs.com/package/@mailwoman/un-locode-lookup) — UN/LOCODE 貿易與運輸代碼
- [`@mailwoman/spatial`](https://www.npmjs.com/package/@mailwoman/spatial) 與 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) — 座標投影與國家參考中繼資料

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權免除 AGPL 原始碼共享義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
