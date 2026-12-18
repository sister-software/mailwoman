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

# @mailwoman/nominatim

PostgreSQL も `osm2pgsql` インポートも不要で、Mailwoman 上に Nominatim 互換のジオコーディングおよび逆ジオコーディング API を構築します。

既存の Nominatim クライアント（`geopy`、Leaflet、独自の HTTP コード）の接続先を `@mailwoman/nominatim` に向けるだけで、構造化ジオコーディングと豊富な OpenCage 風アノテーションをそのまま利用できます。

## クイックスタート

世界中の地名辞書を一度ダウンロードしてから、サーバーを起動します。

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

任意の Nominatim クライアントからクエリを実行します。

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

あるいは Node.js プロジェクトにインストールします。

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## エンドポイント

| エンドポイント  | 動作                                                           | ステータス |
| --------------- | -------------------------------------------------------------- | ---------- |
| `/`             | エンドポイント一覧とサンプルクエリを表示する HTML トップページ | 提供済み   |
| `/search`       | フリーテキスト `q` および構造化ジオコーディング                | 提供済み   |
| `/reverse`      | `lat`/`lon` による点・ポリゴン判定の逆ジオコーディング         | 提供済み   |
| `/status`       | ヘルスチェックと組み込みデータベースのビルド日時               | 提供済み   |
| `/openapi.json` | ライブ OpenAPI 3.1 ドキュメント                                | 提供済み   |
| `/lookup`       | 既知のプレイス ID の解決                                       | 予定       |

`addressdetails=1` は、データが存在する場合に `house_number` および `road` まで解決します。入力補完（オートコンプリート）が必要な場合は、[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon) と組み合わせてご利用ください。

## 独自サーバーへの組み込み

`@mailwoman/nominatim` はエンジン非依存であり、Web 標準の `fetch` インターフェースを持つ Hono アプリを公開します。

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

ブラウザクライアント向けに、デフォルトで緩やかな CORS（`Access-Control-Allow-Origin: *`）が有効になっています。CORS ヘッダーを管理するリバースプロキシの背後で実行する場合は、`--no-cors`（または `createNominatimApp(engine, { cors: false })`）を指定してください。

## 豊富なアノテーションとデータ鮮度

- **OpenCage 風の `annotations`：** DMS、MGRS、geohash、Maidenhead、Mercator 座標、日の出・日の入り時刻、キブラ方角、国旗、国際電話番号、通貨を含みます。さらに、対応バンドルがインストールされている場合は IANA タイムゾーン、UN/LOCODE、EU NUTS コードも付与されます。
- **組み込み `/status` プロベナンス：** 各データベースのシール済み `layer_manifest` から `data_updated` を報告し、ネイティブの `mailwoman.artifacts` インベントリとあわせて正確なビルド日時をいつでも確認できます。
- **座標プロベナンスと OSM クレジット：** アドレスポイントの結果には `mailwoman.coordinate_source` が含まれます。運用者が `$MAILWOMAN_DATA_ROOT/db/osm/` 配下にローカルの OpenStreetMap レイヤーを接続している場合、該当結果の `licence` に ODbL クレジットが自動付与されます。OSM レイヤーを持たない構成では OSM データやクレジットは一切出力されません。詳細は [HTTP インターフェースリファレンス](https://mailwoman.post/reference/http) を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
