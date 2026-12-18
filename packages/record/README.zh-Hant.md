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

# @mailwoman/record

為地理編碼優先的比對與去重建立簡潔的純 TypeScript 記錄。正規化郵政地址，解析包含稱謂、後綴與姓氏介詞的人名，並依據司法管轄區與產業領域移除機構名稱中的法律實體後綴。

## 安裝

```sh
npm install @mailwoman/record
```

## 快速開始

```ts
import { canonicalizeOrganizationName, parsePersonName, toPostalAddress } from "@mailwoman/record"

const address = toPostalAddress(
	{ house_number: "1600", road: "Amphitheatre Parkway", city: "Mountain View", state: "CA", postcode: "94043" },
	{ country: "US" }
)
// { canonicalKey: "1600 amphitheatre pkwy mountain view ca 94043", formatted: "…", geocode: null, … }

parsePersonName("Dr. Elena de la Vega, MD")
// { prefix: "Dr.", given: "Elena", middle: null, family: "Vega", familyParticle: "de la", suffix: "MD", nickname: null }

canonicalizeOrganizationName("Acme Health LLC dba Acme Clinic")
// { raw: "…", canonical: "acme health", designations: ["llc"], dba: "acme clinic" }
```

## 正規化器

- **地址記錄**（`@mailwoman/record/address`） — `toPostalAddress()` 會將解析後的元件與決定性比對鍵及來自 [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) 的格式化字串配對，而 `withGeocode()` 會附加解析後的座標與階層中繼資料。
- **人名**（`@mailwoman/record/name`） — `parsePersonName()` 會拆分前綴、名字與中間名、姓氏介詞（`van`、`de la`、`von`）、姓氏、世代與專業後綴及暱稱，包含 `Last, First` 倒序格式。
- **機構名稱**（`@mailwoman/record/organization`） — `canonicalizeOrganizationName()` 會擷取 DBA 子句並移除法律形式（`LLC`、`GmbH`、`SAS`），並支援選用的 `{ jurisdiction, domain }` 規則包（例如 `{ domain: "healthcare" }` 以保留醫學縮寫）。

將這些正規化器搭配 [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) 或 [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)，即可完成端對端記錄關聯。

## 授權

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可豁免 AGPL 原始碼公開義務 — 請參閱 [mailwoman.post/license](https://mailwoman.post/license)。
