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

# @mailwoman/libpostal

C ツールチェーン、ネイティブの `libpostal` ビルド、地名辞書なしで、Mailwoman のニューラル住所パーサー上に libpostal 互換の `/parse` および `/expand` HTTP API を構築します。

1 つのコマンドでサーバーを起動し、既存の `libpostal` HTTP クライアントをそのまま接続できます。

## クイックスタート

```sh
npx @mailwoman/libpostal serve --port 8081
```

```sh
curl -s "http://localhost:8081/parse?query=1600+Pennsylvania+Ave+NW,+Washington+DC+20500"
# [
#   {"label":"house_number","value":"1600"},
#   {"label":"road","value":"Pennsylvania Ave NW"},
#   {"label":"city","value":"Washington"},
#   {"label":"state","value":"DC"},
#   {"label":"postcode","value":"20500"}
# ]
```

あるいは Node.js プロジェクトにインストールします。

```sh
npm install @mailwoman/libpostal @mailwoman/api-kit
```

## エンドポイント

| エンドポイント  | libpostal の対応機能                                     |
| --------------- | -------------------------------------------------------- |
| `/`             | エンドポイント一覧とサンプルを表示する HTML トップページ |
| `/parse`        | `parse_address` — 順序付き `[{ label, value }]` ペア     |
| `/expand`       | `expand_address` — 決定論的な正規化バリエーション        |
| `/openapi.json` | ライブ OpenAPI 3.1 ドキュメント                          |

`/parse` と `/expand` はどちらも `GET` クエリ文字列と `POST` JSON ボディを受け付けます。`/parse` は `COMPONENT_TO_LIBPOSTAL` を介して Mailwoman の `ComponentTag` ラベルを libpostal ラベル（`street` → `road`、`locality` → `city`、`region` → `state` など）にマッピングします。

Mailwoman の正規化は決定論的であるため、`/expand` は libpostal の確率的な複数候補仮説ではなく、元の入力と正規化済み・略語展開済みの形式を返します。

## 独自サーバーへの組み込み

`createLibpostalApp` は Node.js、Cloudflare Workers、Deno、Bun に対応した Web 標準の `fetch` Hono アプリを返します。

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createLibpostalApp, type LibpostalEngine } from "@mailwoman/libpostal"

const engine: LibpostalEngine = {
	async parse(query) {
		/* return [{ classification, value }] from your parser */
	},
}

const app = createLibpostalApp(engine)
serveNode({ fetch: app.fetch, port: 8081, hostname: "0.0.0.0" })
```

ブラウザクライアント向けに、デフォルトで緩やかな CORS（`Access-Control-Allow-Origin: *`）が有効になっています。リバースプロキシが CORS を処理する場合は、`--no-cors`（または `createLibpostalApp(engine, { cors: false })`）で無効化してください。

## データプロベナンス

libpostal は座標なしで解析結果と展開結果を返すため、`@mailwoman/libpostal` はアドレスポイントレイヤーを一切読み込まず、OpenStreetMap データも配信しません。プロベナンスやクレジット表記フィールドを備えたジオコーディング API については、[HTTP インターフェースリファレンス](https://mailwoman.post/reference/http)を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
