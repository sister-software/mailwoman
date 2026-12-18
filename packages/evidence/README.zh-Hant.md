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
