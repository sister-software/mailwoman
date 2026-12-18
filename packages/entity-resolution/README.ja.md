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

# @mailwoman/entity-resolution

解決済み座標と構造化識別子を用いて、不揃いな連絡先・組織データセットの重複排除と関連付けを行います。表形式の行を取り込み、キャリブレーション済みのスコアラーでブロッキング・スコアリング・クラスタリングの全パイプラインを実行し、正規エンティティを GeoJSON やインタラクティブ地図として出力できます。

## インストール

```sh
npm install @mailwoman/entity-resolution
```

## クイックスタート

```ts
import { ingestRows, resolveEntities, toGeoJSON } from "@mailwoman/entity-resolution"

const records = await ingestRows(
	rows,
	{ organization: "Provider Name", address: ["Street Address", "City", "State", "ZIP"] },
	{ geocodeAddress }
)

const { entities, candidatePairs, droppedBlocks } = resolveEntities(records)
const featureCollection = toGeoJSON(entities)
```

ブロッキング実行前に座標を付与するため、`ingestRows()` に `geocodeAddress` を渡してください。`resolveEntities()` は同期的に実行され、`toGeoJSON()` での出力時にはジオコーディングされていないエンティティをスキップします。

## パイプラインのデフォルト設定

- **ジオファースト・ブロッキング** — 隣接セルまで拡張した空間グリッドセルと、正規化済みの住所・電話番号・メールアドレスキーを組み合わせます。
- **キャリブレーション済みスコアリング** — 学習済みの勾配ブースティング決定木モデル（`DEDUP_GBT_MODEL`）を推奨ロジット閾値（`DEDUP_GBT_META.recommendedThreshold`）でデフォルト有効化しており、ラベル不要の Fellegi-Sunter EM および出現頻度重み付けも備えています。
- **クラスタリングとエクスポート** — 単連結法または平均連結法によるクラスタリング、データセット間の `reconcile()`、`toGeoJSON()`、`toMapHTML()` によるスタンドアロン MapLibre HTML 出力に対応しています。

## CLI の使い方

[`mailwoman`](https://www.npmjs.com/package/mailwoman) CLI からエンティティ解決を実行できます:

```sh
mailwoman registry run --sources config.json --out entities.geojson
mailwoman registry run --sources source-a.json --reconcile source-b.json
```

より低レベルの構成要素については、[レコード照合ガイド](https://mailwoman.post/guides/match-records)、[`@mailwoman/match`](https://www.npmjs.com/package/@mailwoman/match)、[`@mailwoman/record`](https://www.npmjs.com/package/@mailwoman/record)、[`@mailwoman/address-id`](https://www.npmjs.com/package/@mailwoman/address-id) を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
