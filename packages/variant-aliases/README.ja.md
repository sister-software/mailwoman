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

# @mailwoman/variant-aliases

呼び出し元のロケールを使って、地域固有の俗語やローカルのブランド名を正規の施設カテゴリやブランド表示名へマッピングします。オーストラリアの `servo` を `fuel` に、日本の `マクド` を `McDonald's` に、ケベックの `PFK` を `KFC` に、参照時の外部依存なしで変換します。

## インストール

```sh
npm install @mailwoman/variant-aliases
```

## クイックスタート

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

施設エイリアスは `fuel` のようなカテゴリに解決されます。ブランドエイリアスは `McDonald's` のような表示名に解決されます。

## ロケール一致

`lookupVariantAliases` は前後の空白を取り除き、入力を小文字に変換して、フレーズ全体をバンドル済みのエイリアス表と照合します。より長いクエリから部分文字列を抽出したり、あいまい一致を適用したりすることはありません。

| ロケールの関係       | 信頼度   |
| -------------------- | -------- |
| ロケールタグ完全一致 | `1`      |
| 言語サブタグ一致     | `0.5`    |
| 異なる言語           | 一致なし |

ロケール比較は大文字・小文字を区別するため、`en-AU` や `fr-CA` のように一貫した表記の BCP 47 タグを渡してください。たとえば、`en-US` で `servo` を検索した場合でも、言語フォールバックによって信頼度 `0.5` で `en-AU` エントリに一致します。

## API

- `lookupVariantAliases(text, locale)` は一致するエイリアスを信頼度の高い順に返します。
- `resolveLocaleScope(locales, locale)` はロケールスコープの一致を直接評価します。ロケール一覧が `null` の場合は無制限であり、スコープ付きエントリでロケールが検出されない場合は `null` を返します。
- `getAllAliases()` はバンドル済みの読み取り専用エイリアスレコードをすべて返します。
- `VARIANT_ALIAS_VERSION` はバンドル済みテーブルのバージョンを示します。

カテゴリおよびブランドの完全なタクソノミ検索については、[`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy) を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソース共有義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
