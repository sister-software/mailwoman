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

# @mailwoman/resolver-wof-sqlite

Node.js 向けの高速な SQLite [Who's On First](https://whosonfirst.org/) ガゼティアバックエンドです。FTS5、R*Tree バウンディングボックス、候補テーブルで地名クエリを解決し、FST v7 地名マッチャー、ポリゴン包含判定、リバースジオコーディング、キー付き住所ポイントリーダーを備えています。

## インストール

```sh
npm install @mailwoman/resolver-wof-sqlite
```

組み込みの `node:sqlite` を使用するため Node.js 22 以降が必要です。

## クイックスタート

```ts
import { WOFSQLitePlaceLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFSQLitePlaceLookup({
	databasePath: "/path/to/whosonfirst-data-admin-us-latest.db",
	buildFTS: true,
})

const candidates = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
})

for (const place of candidates) {
	console.log(place.id, place.name, place.lat, place.lon, place.score)
}
```

## マルチデータベースルーティングと地理フィルター

データベースパスの配列を渡すと、行政データベースと郵便データベースを 1 つの接続にアタッチできます。クエリは導出されたスキーマ名（`admin_*`、`postalcode_*`）に基づいて placetype ごとに自動ルーティングされ、明示的な `schemaName` と `placetypes` エントリを指定することもできます。

```ts
using lookup = new WOFSQLitePlaceLookup({
	databasePath: ["/data/whosonfirst-data-admin-us-latest.db", "/data/whosonfirst-data-postalcode-us-latest.db"],
})

const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

距離によるブーストと任意の半径制限には `near`、R*Tree バウンディングボックス交差には `bbox` を指定して結果を絞り込めます。素のクエリトークンはフレーズ一致となり、末尾に `*` を付けると FTS5 前方一致検索（`"902*"` など）を実行します。

## FTS5 インデックスの構築

上流の Who's On First SQLite 配布物には FTS5 インデックスが含まれていません。`mailwoman gazetteer build fts <path>` またはプログラムから `place_search` と `place_bbox` を一度構築してください:

```ts
import { DatabaseSync } from "node:sqlite"

import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"

using db = new DatabaseSync("/path/to/wof.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

`WOFSQLitePlaceLookup` は生成時に、`spr` テーブルを持つすべてのデータベースが `place_search` テーブルとルーティング可能なスキーマ名を備えていることを検証し、暗黙に空の結果を返すのではなく早期に失敗させます。

## 追加機能

| エクスポート / サブパス                                    | 役割                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `WOFCandidateTableLookup`                                  | 事前構築された候補テーブルに対する単一プローブ検索                                   |
| `WOFReverseGeocoder`                                       | 点内ポリゴン判定およびバウンディングボックスによるリバースジオコーディング           |
| `WOFPolygonStore` (`./polygon-store`)                      | キャッシュ付き GeoJSON ポリゴンジオメトリ検索および `containsPoint`                  |
| `placesIntersecting` (`./extent`)                          | カバレッジ比率付きのバウンディングボックス・ポリゴン範囲交差判定                     |
| `resolvePlacePopulations` (`./population`)                 | 年次出典情報付きの正規人口検索                                                       |
| `@mailwoman/resolver-wof-sqlite/fst`                       | オフラインオートコンプリートとデコーダ事前分布向けの FST v7 リーダー・シリアライザー |
| `@mailwoman/resolver-wof-sqlite/address/keys/point-lookup` | Node・ブラウザ・Worker 間で共有される非同期キー付き住所ポイントリーダー              |

各 `WOFSQLitePlaceLookup` は直列化された `node:sqlite` 接続を 1 つ所有します。並行サーバーではワーカーまたはプールスロットごとに 1 つのルックアップを作成してください。

## データ帰属表示

Who's On First データは [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) でライセンスされています。解決された Who's On First の結果を表示するアプリケーションには、次のようなクレジット表記が必要です:

> Place data from [Who's On First](https://whosonfirst.org/) © Mapzen and contributors, CC-BY 4.0.

## 関連パッケージ

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — ツリーレベルのランキングおよび整合性エンジン
- [`@mailwoman/resolver-wof-wasm`](https://www.npmjs.com/package/@mailwoman/resolver-wof-wasm) — ブラウザ向け WebAssembly 版
- [`@mailwoman/sqlite`](https://www.npmjs.com/package/@mailwoman/sqlite) — 型安全な Kysely SQLite クライアント
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。Who's On First データは別途 CC-BY 4.0 でライセンスされています。
