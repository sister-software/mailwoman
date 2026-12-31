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

# mailwoman

<p>
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

Node.js、コンテナ、ブラウザ上で国際住所のパース、ジオコーディング、レコード照合をオフラインで実行します。

`mailwoman` は 1 回の `npm install` で CLI、TypeScript ライブラリ、およびラテン文字・CJK 文字の 215 以上の地域をカバーする ~22 MiB のグローバル・ニューラルモデルを提供します。ローカル SQLite データレイヤーと組み合わせれば 1 GB 未満の RAM で全世界ジオコーディングを実行でき、`@mailwoman/match` や `@mailwoman/entity-resolution` によるコンポーネント単位のレコード照合、さらには Nominatim、Photon、libpostal、OGC API 互換のドロップインサーバーにも対応します。

## クイックスタート

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

```sh
npm install mailwoman
```

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// {
//   house_number: "1600",
//   street: "Amphitheatre",
//   street_suffix: "Parkway",
//   locality: "Mountain View",
//   region: "CA",
//   postcode: "94043"
// }
```

Node.js 24 以上（`^24.24 || >=26.15.1`）が必要です。

## 仕組み

Mailwoman は住所理解を 2 つの明確な役割に分割しています。

- **コンパクトなニューラルエンコーダが文法を学習します。** 2,260 万パラメータのバイトステム Transformer が 49 ラベルの郵便スキーマ上で BIO トークン分類を実行します。非生成型かつ決定論的で、CPU 上で高速に動作します。
- **ローカル地名辞典が地理を把握します。** 来歴を追跡する Who's On First の SQLite データベースが、パース済みコンポーネントを実在の場所と座標に解決します。

地理知識は推論時にソフト入力アンカーとして渡され、モデルを上書きすることなく分類を導きます。パースされた各ノードにはデコーダの信頼度スコアが記録され、オプトインの等調キャリブレーションテーブルを用いることで、一致するモデルバージョンの観測頻度へ生スコアを写像できます。

## CLI

```sh
# Parse an address
mailwoman parse "123 Main St, Springfield, IL 62701"

# Parse with an explicit locale
mailwoman parse "10 Rue de la Paix, 75002 Paris" --locale fr-FR

# Pull the worldwide places gazetteer and geocode locally
mailwoman data pull places
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"

# List administrative places in a bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Search points of interest near an anchor place
mailwoman poi "Chinese restaurants in London"

# Deduplicate records across datasets
mailwoman registry run --sources config.json --out entities.geojson

# Inspect your local install and see one-command fixes
mailwoman doctor
```

## ライブラリ API

`createParser` は同梱のグローバルモデルを一度だけ読み込み、呼び出し間でウォーム状態を維持します。`await using` で自動的に解放するか、常駐サーバーで単一インスタンスを保持してシャットダウン時に `await parser[Symbol.asyncDispose]()` を呼び出してください。

```ts
import { createParser, decodeAsJSON, decodeAsTuples } from "mailwoman"

await using parser = await createParser({
	locale: "en-US",
	caseNormalization: "title-case",
})

const result = await parser.parse("350 5th Ave, New York, NY 10118", {
	locale: "en-US",
	placerCountryUse: "filter",
})

const json = decodeAsJSON(result.tree)
const tuples = decodeAsTuples(result.tree)

for (const root of result.tree.roots) {
	console.log(`${root.tag}: "${root.value}" (${root.confidence.toFixed(2)})`)
}
```

各呼び出しは以下を含む `PipelineResult` を返します。

- `tree` — 各ノードに信頼度スコアを持つ階層型 `AddressTree`
- `kind` — 検出されたクエリ種別（`structured_address`、`postcode_only`、`locality_only` など）と信頼度
- `locale` — 検出または明示されたロケール
- `queryShape` — 構造的な入力事前分布
- `timing` — ステージごとの実時間内訳

## 住所のジオコーディングと空間レイヤー

`mailwoman data pull places` で世界の地名辞典を取得するか、プログラムから座標解決を行う場合は `@mailwoman/resolver-wof-sqlite` をインストールします。

```sh
# Coordinate resolution (`mailwoman geocode` and `--resolve`)
npm install @mailwoman/resolver-wof-sqlite
```

プログラムからは、`WOFCandidateTableLookup`（`@mailwoman/resolver-wof-sqlite`）と `createWOFResolver`（`@mailwoman/resolver`）を組み合わせ、そのリゾルバを `mailwoman/engine/runtime-pipeline` の `createRuntimePipeline` に渡します。解決された `result.tree` のルートには `placeID` と座標が格納されます。

住所ポイントレイヤーや道路補間レイヤーに一致しない場合、解決処理は各国の地理に合わせて調整された行政座標ラダーを順にたどります。

```text
GB unit / NL PC6 / CA urban LDU   →   postcode, locality, dependent_locality, region, country
Germany                            →   postcode, locality, dependent_locality, region, country
all other countries                →   locality, dependent_locality, postcode, region, country
```

ブラウザおよび Worker 環境へのデプロイについては、WASM SIMD 推論（`model.mwn1`）とオフメインスレッドの Parser Web Worker を提供する [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) を参照してください。

## POI（スポット情報）の集計

`mailwoman/poi/aggregate` を使用して、`poi-rollups.db` と `admin-global-priority.db` から都市・地域・国をランキングできます。

```ts
import { wofExtractPathsByName } from "@mailwoman/resolver-wof-sqlite/paths"
import { poiRollupsDatabasePath, type POIRollupDatabase } from "@mailwoman/resolver-wof-sqlite/poi"
import type { PopulationDatabase } from "@mailwoman/resolver-wof-sqlite/population"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import { aggregatePOIs, POIAggregateGroupBy, POIAggregateMetric } from "mailwoman/poi/aggregate"

using rollupsDB = await openBuiltClient<POIRollupDatabase>(poiRollupsDatabasePath())
using adminDB = await openBuiltClient<PopulationDatabase>(wofExtractPathsByName().adminGlobalPriority)

const result = await aggregatePOIs(
	{
		category: "Chinese restaurants",
		groupBy: POIAggregateGroupBy.Country,
		grouping: "europe",
		metric: POIAggregateMetric.PerCapita,
		limit: 10,
	},
	{ rollupsDB, adminDB }
)
```

## エコシステムパッケージ

パイプラインの各ステージおよびランタイムサーフェスは個別のパッケージとして提供されます。`mailwoman` はコアスタックをすぐに使える状態で統合します。

| パッケージ                                                                                         | 役割                                                                                                                                   |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| [`mailwoman`](https://www.npmjs.com/package/mailwoman)                                             | 統合 CLI と `createParser` ライブラリ                                                                                                  |
| [`create-mailwoman`](https://www.npmjs.com/package/create-mailwoman)                               | ブラウザ、Docker、プロキシ、重複排除、BYOD ワークフロー向けプロジェクトスキャフォールド                                                |
| [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core)                                 | コア型定義、パイプラインコーディネータ、デコーダ、辞書                                                                                 |
| [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural)                             | ニューラル推論ランタイム（Node では Rust N-API `NativeNeuralRunner` を既定とし ONNX Runtime フォールバック対応、ブラウザは WASM SIMD） |
| [`@mailwoman/neural-weights-en-us`](https://www.npmjs.com/package/@mailwoman/neural-weights-en-us) | 同梱の en-US グローバル・バイトステムモデル重み                                                                                        |
| [`@mailwoman/codex`](https://www.npmjs.com/package/@mailwoman/codex)                               | 郵便リファレンステーブル、国別ルール、住所フォーマット                                                                                 |
| [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime)           | ブラウザリリースローダー、Web Worker パーサークライアント、オフラインパック                                                            |
| [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api)                                   | 統合 HTTP + OGC API（Common、Features、Search、DGGS）+ OpenAPI 3.1                                                                     |
| [`@mailwoman/mcp`](https://www.npmjs.com/package/@mailwoman/mcp)                                   | AI エージェント向けローカル MCP サーバー                                                                                               |
| [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim)                       | Nominatim 互換のドロップイン HTTP API                                                                                                  |
| [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon)                             | Photon 互換のドロップイン自動補完 HTTP API                                                                                             |
| [`@mailwoman/libpostal`](https://www.npmjs.com/package/@mailwoman/libpostal)                       | libpostal 互換のドロップイン・パースおよび展開 HTTP API                                                                                |
| [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder)       | React 不要の MapLibre GL JS ジオコーダーコントロールおよび HTTP アダプター                                                             |
| [`@mailwoman/react`](https://www.npmjs.com/package/@mailwoman/react)                               | React エクスプローラーコンポーネントとヘッドレスフック                                                                                 |
| [`@mailwoman/entity-resolution`](https://www.npmjs.com/package/@mailwoman/entity-resolution)       | データセット横断の住所重複排除およびレコード照合                                                                                       |

## ドキュメント

- [ドキュメントとガイド](https://mailwoman.post)
- [製品概要](https://mailwoman.post/product)
- [GitHub リポジトリ](https://github.com/sister-software/mailwoman)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されます。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
