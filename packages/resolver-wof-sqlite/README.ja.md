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

# @mailwoman/resolver-wof-sqlite

Node.js 向けの高速な SQLite [Who's On First](https://whosonfirst.org/) ガゼティアバックエンドです。FTS5、R*Tree バウンディングボックス、候補テーブルで地名クエリを解決し、FST v7 地名マッチャー、ポリゴン包含判定、リバースジオコーディング、キー付き住所ポイントリーダーを備えています。

## インストール

```sh
npm install @mailwoman/resolver-wof-sqlite
```

組み込みの `node:sqlite` を使用するため Node.js 22 以降が必要です。

## クイックスタート

```ts
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"

using lookup = new WOFCandidateTableLookup({
	databasePath: "/path/to/candidate.db",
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

## 地理フィルターとスペルミス回復

`WOFCandidateTableLookup` は単一の `candidate.db` から行政地名・外名・郵便都市エイリアス・郵便番号を解決し、`candidate_del1` によるスペルミス回復や `near`・`bbox` フィルタリングを提供します。

```ts
const near = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	near: { lat: 39.78, lon: -89.65, maxDistanceKm: 200 },
})
```

## リバースジオコーディング向け `place_bbox` インデックスの構築

上流の Who's On First SQLite 配布物には `place_bbox` R*Tree インデックスが含まれていません。`mailwoman gazetteer build admin` が自動で構築します。プログラムから構築することもできます:

```ts
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { DatabaseClient } from "@mailwoman/sqlite/client"

using db = new DatabaseClient("/path/to/admin-global-priority.db")
const { created, indexedRows } = buildPlaceSearchFTS(db)
```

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

各 `WOFCandidateTableLookup` は直列化された `node:sqlite` 接続を 1 つ所有します。並行サーバーではワーカーまたはプールスロットごとに 1 つのルックアップを作成してください。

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
