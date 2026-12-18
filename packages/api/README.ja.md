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

# @mailwoman/api

Mailwoman の統合 HTTP API と標準準拠の OGC API（Common、Features、Search、DGGS Part 1）を、ライブ OpenAPI 3.1 ドキュメント付きの単一の軽量 Hono アプリから提供します。

`@mailwoman/api` はエンジン非依存かつ Web 標準（`fetch` ベース）で実装されているため、同じアプリを Node.js、Cloudflare Workers、Deno のいずれでも実行できます。Mailwoman のドロップイン互換パッケージ（[`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)、[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)、[`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)）とは異なり、ネイティブルートでは厳格な Zod バリデーション済みスキーマと一貫した JSON エンベロープを使用します。

## インストール

```sh
npm install @mailwoman/api @mailwoman/api-kit
```

## クイックスタート

```ts
import { createMailwomanAPI, type MailwomanAPIEngine } from "@mailwoman/api"
import { serveNode } from "@mailwoman/api-kit"

const engine: MailwomanAPIEngine = {
	parse: async (address, opts) => {
		/* return { input, components, tree, debug } from your Mailwoman pipeline */
	},
	geocode: async (address) => {
		/* return GeocodeResult */
	},
}

const app = createMailwomanAPI(engine)
serveNode({ fetch: app.fetch, port: 9895, hostname: "0.0.0.0" })
```

`MailwomanAPIEngine` のすべてのメソッドは任意です。省略されたメソッドは `501`（`/parse`）または `503`（`/geocode`、`/batch`、`/reverse`、`/resolve`、`/reload`）を返します。`/format` は [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex) からパッケージ内に組み込まれており、エンジンメソッドなしで動作します。

OGC 専用サーバーを構築する場合は、`@mailwoman/api` または `@mailwoman/api/ogc` から `createOGCApp` をインポートしてください。

## エンドポイント

### ネイティブ Mailwoman ルート

| エンドポイント  | メソッド  | ボディ / クエリ                                | エンジンメソッド未実装時 |
| --------------- | --------- | ---------------------------------------------- | ------------------------ |
| `/parse`        | GET, POST | `{ address, debug? }` または `?address=`       | `501`                    |
| `/parse/batch`  | POST      | `{ addresses: string[], debug?, input_mode? }` | `501`                    |
| `/geocode`      | POST      | `{ address }`                                  | `503`                    |
| `/batch`        | POST      | `{ addresses: string[] }`                      | `503`                    |
| `/reverse`      | GET, POST | `{ lat, lon, layers?, limit? }` またはクエリ   | `503`                    |
| `/resolve`      | POST      | `{ tree: AddressTree, opts? }`                 | `503`                    |
| `/reload`       | POST      | —                                              | `503`                    |
| `/format`       | POST      | `{ components, country, options? }`            | 常に利用可能             |
| `/health`       | GET       | —                                              | `200`（状態 + 稼働時間） |
| `/metrics`      | GET       | —                                              | 常に利用可能             |
| `/openapi.json` | GET       | —                                              | 常に利用可能             |

### OGC API ルート（Common、Features、Search、DGGS Part 1）

`options.ogc` を渡すと自動的にマウントされます。

| エンドポイント                   | メソッド | クエリパラメータ                   | 備考                           |
| -------------------------------- | -------- | ---------------------------------- | ------------------------------ |
| `/`                              | GET      | `?f=json\|html`                    | OGC ランディングページ         |
| `/conformance`                   | GET      | `?f=json\|html`                    | OGC 適合クラス                 |
| `/api`                           | GET      | `?f=json`                          | OGC OpenAPI 3.1 ドキュメント   |
| `/collections`                   | GET      | `?f=json\|html`                    | 登録済みコレクション           |
| `/collections/{id}`              | GET      | `?f=json\|html`                    | 単一コレクションの概要         |
| `/collections/{id}/items`        | GET      | `?bbox=&limit=&offset=&f=`         | オプトイン（`ogc.serveItems`） |
| `/search`                        | GET      | `?q=&collections=&bbox=&limit=&f=` | OGC API Search                 |
| `/dggs`                          | GET      | `?f=json\|html`                    | DGGS Part 1 カタログ           |
| `/dggs/{dggrsId}`                | GET      | `?f=json\|html`                    | DGGRS メタデータ               |
| `/dggs/{dggrsId}/zones/{zoneId}` | GET      | `?f=json\|html`                    | ゾーン概要                     |

すべてのエラーレスポンスは `{ error: string, detail?: string }` を返します。リクエストのバリデーションエラーは生の Zod エラーを露出せず、同じエンベロープ形式に変換されます。

## オプション

`createMailwomanAPI(engine, options?)` の第 2 引数として渡します。

- `cors` — デフォルトで許可的な CORS ヘッダー（`Access-Control-Allow-Origin: *`、`GET, POST, OPTIONS`）を送信します。CORS を管理するリバースプロキシの背後では `false` を設定してください。
- `bodyLimitBytes` — バッファリング前のリクエストボディサイズの上限を設定します（デフォルト `2 MiB`、超過時は `413`）。
- `batchMax` — `POST /batch` と `POST /parse/batch` の `addresses` の最大件数を設定します（デフォルト `500`、超過時は `413`）。
- `osmProtection` — キーごとのレート制限と日次クォータ（`rateLimit`）、番地の連続列挙ログ（`enumeration`）、バッチからの除外（`excludeFromBatch`、デフォルト `true`）、カスタムクライアントキー抽出（`clientKey`）を設定します。
- `ogc` — `OGCEngine`、任意の `baseURL`、任意の `dggsLayerReader`、オプトインの `serveItems`（デフォルト `false`）を使用して、OGC API Common、Features、Search、DGGS Part 1 のルートをマウントします。

## 座標の来歴と OpenStreetMap 保護機能

各 `GeocodeResult` は `coordinate_source` に元のレジストリ名をそのまま記載します（行政重心、施設、Plus Codes の場合は `null`）。

```json
{
	"resolution_tier": "address_point",
	"coordinate_source": { "source": "openstreetmap:nz", "release": "2026-08-06" }
}
```

接続されたエンジンが `openstreetmap:` の結果または裏付けを返す場合、`@mailwoman/api` は非 OSM 階層には影響を与えずに、次の 4 つの保護機能を自動的に適用します。

- **キーごとのレート制限とクォータ：** クライアントキーごとに OSM 由来の結果を 1 分あたり 60 件、1 日あたり 1,000 件に制限します（超過時は `Retry-After` 付きで `429`）。
- **バッチからの除外：** `POST /batch` で `excludeOSMSources: true` を渡し、副次的な OSM の裏付けを除去します。
- **HTTP および JSON の帰属表示：** `X-Data-Attribution`、`Link: <https://www.openstreetmap.org/copyright>; rel="copyright"`、および結果ごとの `attribution` オブジェクトを付与します。
- **連続列挙のログ記録：** 有界 LRU メモリ内で通りごとの異なる番地を追跡し、`osm_enumeration_suspected` 警告を記録します。

## メトリクス

`POST /geocode` と `POST /batch` は [`@mailwoman/api-kit`](https://www.npmjs.com/package/@mailwoman/api-kit) を通じてタイミングのスナップショットを記録します。`GET /metrics` ではライブのレイテンシパーセンタイルと階層別カウントを取得できます。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
