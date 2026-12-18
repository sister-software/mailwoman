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

# @mailwoman/codex

国別の郵便住所フォーマッター、レイアウト検証器、正規キービルダー、および郵便リファレンスライブラリです。ネットワーク通信やデータベースなしで 197 の国・地域に対応し、Node、ブラウザ、エッジワーカーで動作します。

## インストール

```sh
npm install @mailwoman/codex
```

## クイックスタート

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## フォーマット、検証、照合

- **`formatAddress(components, country, options?)`**（`@mailwoman/codex/address/format`）は、デフォルトでは封筒向けの複数行で出力し、`singleLine: true` を指定すると各国・地域の 1 行表記ルールで結合します。欠損コンポーネントがあっても余分な区切り文字を残さず、未対応の国では `""` を返します。
- **`formatAddressRow(components, country, options?)`**（`@mailwoman/codex/address/format`）は、フォーマット済み文字列に加えて、配置されたコンポーネント、その国のレイアウトで省略された `unplaced` タグ、および選択された文字体系順を返します。
- **`validateRequiredComponents(components, country, options?)`**（`@mailwoman/codex/address/validate`）は、コンポーネントマップが登録済み郵便レイアウトの必須項目をすべて満たしているか検証します。
- **`canonicalKey(components, options?)`**（`@mailwoman/codex/address/key`）は、レコード名寄せ向けに決定的で小文字化・ダイアクリティカルマーク除去済みの照合キーを生成します。
- **`renderAddress(layout, components)`**（`@mailwoman/codex/address/render`）は、ハイライターやカスタム UI レンダラー向けにタグ付き `AddressPiece[]` スパンを返します。

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## 国別リファレンステーブル

ルートエクスポートでは、主要な住所体系（`us`、`fr`、`gb`、`de`、`ca`、`au`、`jp`、`nz`）向けの規範的な郵便テーブルとブランド型を提供しています。

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| 名前空間 | 内容                                                                                                            |
| -------- | --------------------------------------------------------------------------------------------------------------- |
| `us`     | USPS Pub 28 の通り種別サフィックス、方角、部屋・区画識別子、軍事郵便住所、ZIP 種別、州コード                    |
| `fr`     | La Poste の郵便番号（code postal）ヘルパー、CEDEX ルール、県（département）・地域圏（région）テーブル、通り種別 |
| `gb`     | Royal Mail の郵便番号ヘルパー、構成国、郵便都市（post town）規約                                                |
| `de`     | Deutsche Post の郵便番号（Postleitzahl）ヘルパー、連邦州（Bundesland）コード、通りサフィックス                  |
| `ca`     | Canada Post の郵便番号ヘルパー、州コード、都市・地方 FSA 判定                                                   |
| `au`     | Australia Post の郵便番号ヘルパーおよび州略称                                                                   |
| `jp`     | 日本の都道府県テーブルおよび住所ヘルパー                                                                        |
| `nz`     | ニュージーランドの郵便番号および地域ヘルパー                                                                    |

住所行の骨格は、Google の [libaddressinput](https://github.com/google/libaddressinput)（Apache-2.0）および UPU S42 テンプレートに基づいています。

## 関連パッケージ

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — 自由記述の住所を構造化コンポーネントに解析
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — 郵便番号の構文検証、スパン検出、粒度ティア
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — 解析済みツリーを地名辞書に照合
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
