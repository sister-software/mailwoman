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
