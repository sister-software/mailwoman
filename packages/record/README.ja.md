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

# @mailwoman/record

ジオコード優先の照合および重複排除に向けて、簡潔な純粋 TypeScript レコードを構築します。郵便住所の正規化、敬称・接尾辞・姓の冠詞を含む人名の解析、ならびに法域やドメインを考慮した組織名からの法人格表記の除去を行います。

## インストール

```sh
npm install @mailwoman/record
```

## クイックスタート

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

## ノーマライザー

- **住所レコード**（`@mailwoman/record/address`） — `toPostalAddress()` が解析済みコンポーネントに決定的な照合キーおよび [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) の整形済み文字列を付与し、`withGeocode()` が解決済み座標と階層メタデータを追加します。
- **人名**（`@mailwoman/record/name`） — `parsePersonName()` が敬称、名・ミドルネーム、姓の冠詞（`van`、`de la`、`von`）、姓、世代・専門資格の接尾辞、ニックネームを分解し、`Last, First` の倒置表記にも対応します。
- **組織名**（`@mailwoman/record/organization`） — `canonicalizeOrganizationName()` が DBA 句を抽出し法人格（`LLC`、`GmbH`、`SAS`）を除去します。オプションの `{ jurisdiction, domain }` パック（医療略語を保持する `{ domain: "healthcare" }` など）も利用できます。

これらのノーマライザーを [`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match) または [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution) と組み合わせることで、エンドツーエンドのレコードリンケージを実現できます。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
