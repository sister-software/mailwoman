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
