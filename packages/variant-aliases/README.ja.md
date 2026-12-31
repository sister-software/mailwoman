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
