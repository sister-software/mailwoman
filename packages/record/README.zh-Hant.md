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
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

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
