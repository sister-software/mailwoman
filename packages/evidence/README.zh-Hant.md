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

# @mailwoman/evidence

嚴格區分資料來源觀測到的事實與模型推論出的結果。此輕量級套件提供 TypeScript 型別、Zod Schema 與建構函式，涵蓋觀測值、關聯、先驗、經覆蓋度檢查的排除項與推導投影。

## 安裝

```sh
npm install @mailwoman/evidence
```

## 快速開始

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

## 證據模型

| 類型          | 所代表的含義                                                          |
| ------------- | --------------------------------------------------------------------- |
| `observation` | 從已識別來源擷取的值，附帶版本日期，未標註日期時為 `null`。           |
| `relation`    | 實體之間的權威或推論連結。權威關聯會拒絕數值評分。                    |
| `prior`       | 用於引導排序的機率權重，但既不證明也不排除候選項目。                  |
| `exclusion`   | 僅於覆蓋度允許拒絕時，透過 `requireExclusionBasis()` 建構的負面證據。 |

根進入點亦匯出 `EpistemicStatus`、`Assertion`、`AssertedProposition`、`StatementKind`、`foldIdentity()`、`projectDerivation()` 與 `buildRegionClaim()`。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼公開義務——請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
