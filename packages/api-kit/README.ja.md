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
