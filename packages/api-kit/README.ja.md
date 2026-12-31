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

# @mailwoman/api-kit

ライブ OpenAPI 3.1/3.0.3 生成、Node.js ホスティング、一貫したエラーエンベロープ、軽量なレイテンシメトリクスを備えた Web 標準準拠の Hono API を構築します。

`@mailwoman/api-kit` は、[`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)、[`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)、[`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)、および [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal) で共通して使われる HTTP 基盤を提供します。ドメインスキーマとルートは、それらを所有する各パッケージ内に留まります。

## インストール

```sh
npm install @mailwoman/api-kit @hono/zod-openapi hono
```

## クイックスタート

```ts
import { OpenAPIHono } from "@hono/zod-openapi"
import { attachOpenAPIDocs, serveNode } from "@mailwoman/api-kit"

const app = new OpenAPIHono()
// Register routes with app.openapi(...)

attachOpenAPIDocs(app, { title: "my-api", version: "1.0.0" })
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

`serveNode` は唯一の Node 固有のエントリーポイントです。`OpenAPIHono` アプリはそのままプレーンな `fetch` ハンドラであり、変更なしで Cloudflare Workers、Deno、または Bun に直接デプロイできます。

## 含まれる機能

- **Node ホスティング（`serveNode`）** — Web 標準の `fetch` アプリを Node HTTP サーバーにバインドします。
- **OpenAPI エミッタ（`attachOpenAPIDocs`、`emitOpenAPIDocuments`）** — ライブのルートテーブルから直接 `/openapi.json`（OpenAPI 3.1）を配信するか、レガシーな 3.0.3 コードジェネレータ向けに `{ v31, v30 }` の両ドキュメントを出力します。
- **リクエスト正規化と制限** — 検証前に GET クエリパラメータと JSON POST ボディを正規化し、共通の `bodyLimit` 制限（サイズ超過のペイロードには `413`）を適用します。
- **一貫したエラーとメトリクス** — `errorResponse` で `{ error, detail? }` エンベロープを出力し、`/metrics` エンドポイント向けに階層別レイテンシヒストグラムを記録します。
- **OSM 抽出ガード** — OpenStreetMap レイヤーを接続するジオコーディング API 向けの共通レート制限、帰属表示、および列挙対策ヘルパーです。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます。詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
