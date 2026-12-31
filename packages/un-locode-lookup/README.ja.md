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

# @mailwoman/un-locode-lookup

`node:sqlite` を使用して、地名や座標を UN/LOCODE の貿易・輸送地点識別子（`US NYC`、`NL RTM`）へオフラインで解決します。ダイアクリティカルマークを正規化した国名・地名での照合や最寄り座標での検索に対応し、[`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations) にそのまま組み込めます。

## インストール

```sh
npm install @mailwoman/un-locode-lookup
```

## クイックスタート

UNECE UN/LOCODE の CSV コードリストから SQLite データベースを構築し、CLI または Node から照会します。

```sh
npx @mailwoman/un-locode-lookup build --csv code-list.csv --out un-locode.db
npx @mailwoman/un-locode-lookup --db un-locode.db --country NL --name "Rotterdam"
# {"unLocode":"NL RTM"}

npx @mailwoman/un-locode-lookup --db un-locode.db -- 40.7128 -74.0060
# {"unLocode":"US NYC"}
```

```ts
import { UNLocodeLookup, makeUNLocodeAnnotator } from "@mailwoman/un-locode-lookup"

using lookup = new UNLocodeLookup({ databasePath: "un-locode.db" })
lookup.byName("US", "New York") // "US NYC"
lookup.nearest(51.92, 4.48) // "NL RTM"

const annotator = makeUNLocodeAnnotator(lookup)
```

地名照合は大文字・小文字を区別せず、ダイアクリティカルマークも正規化されます。`makeUNLocodeAnnotator()` は国コードと地名がある場合にまず `byName()` を試行し、一致しない場合は `maxKm`（既定値 25 km）の範囲内で `nearest()` にフォールバックします。

## データの出典と利用条件

コードリストは [UNECE UN/LOCODE](https://unece.org/trade/cefact/unlocode-code-list-country-and-territory) の公開データに基づいています。本パッケージには UN/LOCODE データセットのコピーは含まれていません。構築したデータベースを再配布または商用利用する前に、UNECE の公開条件を確認してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
