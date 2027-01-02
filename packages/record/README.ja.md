<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
// { blockingKey: "hn=1600|st=amphitheatre parkway|loc=mountain view|reg=ca|pc=94043", formatted: "…", geocode: null, … }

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
