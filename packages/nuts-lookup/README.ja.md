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

# @mailwoman/nuts-lookup

欧州連合（EU）内の任意の緯度・経度を、Eurostat NUTS 統計地域階層（レベル 1、2、3）へオフラインかつミリ秒単位で解決します。ローカルの `node:sqlite` データベース上でポイント・イン・ポリゴン検索を実行し、[`@mailwoman/annotations`](https://www.npmjs.com/package/@mailwoman/annotations) にそのまま組み込めます。

## インストール

```sh
npm install @mailwoman/nuts-lookup
```

## クイックスタート

[Eurostat GISCO](https://ec.europa.eu/eurostat/web/gisco) の NUTS GeoJSON ファイルから SQLite ルックアップデータベースを構築し、CLI または Node から照会します。

```sh
npx @mailwoman/nuts-lookup build --geojson NUTS_RG_03M_2021_4326.geojson --out nuts.db
npx @mailwoman/nuts-lookup --db nuts.db -- 52.52 13.405
# {"nuts":{"level1":"DE3","level2":"DE30","level3":"DE300"}}
```

```ts
import { NUTSLookup, makeNUTSAnnotator } from "@mailwoman/nuts-lookup"

using lookup = new NUTSLookup({ databasePath: "nuts.db" })
lookup.explore(52.52, 13.405)
// { level1: "DE3", level2: "DE30", level3: "DE300" }

const annotator = makeNUTSAnnotator(lookup)
```

NUTS コードはプレフィックスで階層化されているため（`DE3` → `DE30` → `DE300`）、`explore()` は最も深い包含ポリゴンを特定し、上位レベルを自動的に導出します。EU NUTS の対象範囲外の座標では `null` を返します。

## データの出典

Eurostat GISCO の NUTS 境界ファイルから構築されます（行政境界の著作権は © EuroGeographics に帰属します）。本パッケージには境界データは含まれていません。Eurostat からダウンロードした GeoJSON からデータベースを構築してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
