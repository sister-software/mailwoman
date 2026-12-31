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

# @mailwoman/photon

Elasticsearch 不要で、GeoJSON `FeatureCollection` レスポンスを返す Photon 互換のオートコンプリートおよび逆ジオコーディング API を Mailwoman 上で提供します。

`leaflet-control-geocoder` や [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder) などの地図検索ウィジェットのバックエンドとして `@mailwoman/photon` を配置したり、構造化検索のために [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) と組み合わせたりできます。

## クイックスタート

世界中の地名辞書を一度ダウンロードしてから、サーバーを起動します。

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

ジオコーディングおよび逆ジオコーディングのクエリをすぐに試せます。

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

セルフホストする前に試してみたい場合は、ホスト版トライアルエンドポイント [https://photon.mailwoman.post](https://photon.mailwoman.post) をテストしてください。

あるいは Node.js プロジェクトにインストールします。

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## エンドポイント

| エンドポイント  | 動作                                                              |
| --------------- | ----------------------------------------------------------------- |
| `/`             | エンドポイント一覧とサンプルクエリを表示する HTML トップページ    |
| `/api`          | GeoJSON `FeatureCollection` 形式のジオコーディングおよび入力補完  |
| `/reverse`      | GeoJSON `FeatureCollection` 形式の `lat`/`lon` 逆ジオコーディング |
| `/openapi.json` | ライブ OpenAPI 3.1 ドキュメント                                   |

クエリは Mailwoman の FST オートコンプリート層と解析・解決パイプラインを通じて実行されます。

## 独自サーバーへの組み込み

`@mailwoman/photon` は Web 標準の `fetch` インターフェースを持つ Hono アプリを公開します。

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

ブラウザの地図ウィジェット向けに、デフォルトで緩やかな CORS（`Access-Control-Allow-Origin: *`）が有効になっています。リバースプロキシ側で CORS ヘッダーを管理する場合は、`--no-cors`（または `createPhotonApp(engine, { cors: false })`）で無効化してください。

## 座標プロベナンスと OSM クレジット表記

アドレスポイントまたは道路補間レジスターから解決された主要フィーチャーには、`mailwoman.coordinate_source` プロパティが含まれます。運用者が `$MAILWOMAN_DATA_ROOT/db/osm/` 配下にローカルの OpenStreetMap レイヤーを接続している場合、該当フィーチャーには地図のクレジット表示コントロール用の `mailwoman.attribution`（`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`）も含まれます。OSM レイヤーを持たない構成では OSM データやクレジット表記は一切出力されません。詳細は [HTTP インターフェースリファレンス](https://mailwoman.post/reference/http) を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
