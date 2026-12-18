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

# @mailwoman/resolver-wof-wasm

[`@sqlite.org/sqlite-wasm`](https://www.npmjs.com/package/@sqlite.org/sqlite-wasm) を基盤としたブラウザ向け Who's On First 地名リゾルバーです。多重化された HTTP バイトレンジリクエストを使用して、ホストされた数ギガバイト規模の SQLite データベースをブラウザから直接クエリしたり、小規模なデータベースをメモリ上で開いたりできます。

## インストール

```sh
npm install @mailwoman/resolver-wof-wasm @sqlite.org/sqlite-wasm
```

## クイックスタート

`openRangeDatabase` を使って HTTP `Range` リクエスト経由でホストされた候補データベースを開き、`WOFCandidateTableLookup` で検索します:

```ts
import { openRangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-wasm/httpvfs/resolver"

const database = await openRangeDatabase("https://example.com/candidate.db", "/sqlite")
const lookup = new WOFCandidateTableLookup(database)

const matches = await lookup.findPlace({
	text: "Springfield",
	placetype: "locality",
	country: "US",
	limit: 5,
})

lookup.close()
```

`openRangeDatabase` の第 2 引数は、配置済みの SQLite ランタイムファイル（`range-worker.js`、`fetch-helper.js`、`@sqlite.org/sqlite-wasm`）を含む同一オリジンディレクトリです。ビルド時に `@mailwoman/resolver-wof-wasm/host-assets` の `stageSQLiteRuntimeAssets` を呼び出してこれらのファイルを配置してください。データベースホストは `Range` リクエストに対して `206 Partial Content` と `Content-Range` で応答する必要があります。

## 読み込み戦略

- **バイトレンジ読み込み（`openRangeDatabase`）:** 配置されたランタイム URL ごとに 1 つの共有 Web Worker で開かれたデータベースを多重化し、64 KiB チャンク単位の 64 MiB LRU チャンクキャッシュで支えます。クロスオリジン分離（`COOP` および `COEP`）が有効な場合、ネストされた fetch ヘルパーが `SharedArrayBuffer` 経由でレンジ読み込みを非同期ストリーミングします。最後のハンドルが閉じられると、共有 Worker は終了して WebAssembly ヒープを解放します。
- **Worker 内ファイル一括読み込み（`openWholeDatabase`）:** コンパクトなデータベース（`.gz` ファイルを含む）を共有 Worker 内のメモリに取得し、単一リクエストのオフラインインデックスとして利用します。
- **メモリ上での直接 FTS5（`loadSlimWOFDatabase` + `WOFWasmPlaceLookup`）:** 小規模な WOF SQLite ファイルまたは `Uint8Array` を `@sqlite.org/sqlite-wasm` に直接読み込み、スタンドアロンの静的デプロイで利用します:

```ts
import { loadSlimWOFDatabase, WOFWasmPlaceLookup } from "@mailwoman/resolver-wof-wasm"
import wasmURL from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url"

const { db } = await loadSlimWOFDatabase({ source: "/static/wof.db", wasmURL })
using lookup = new WOFWasmPlaceLookup({ db })

const matches = await lookup.findPlace({ text: "Springfield", placetype: "locality", country: "US" })
```

## ルックアップとホストクライアント

| サブパス                                        | 役割                                                                                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `@mailwoman/resolver-wof-wasm/httpvfs/database` | `openRangeDatabase`、`openWholeDatabase`、`rangeWorkerMemory`、`isSQLiteReadFailure`      |
| `@mailwoman/resolver-wof-wasm/httpvfs/resolver` | `WOFCandidateTableLookup` および `makeRangePolygonLookup`                                 |
| `@mailwoman/resolver-wof-wasm/host-assets`      | Vite および静的ホスト向けビルドヘルパー `stageSQLiteRuntimeAssets`                        |
| `@mailwoman/resolver-wof-wasm/browser-cascade`  | `@mailwoman/codex` の郵便番号ティアに準拠したブラウザ向けピン選択カスケード               |
| `@mailwoman/resolver-wof-wasm/remote/*`         | ホストされたオートコンプリート・ジオメトリ・POI・道路ルート向けの型付き HTTP クライアント |

## 関連パッケージ

- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — ツリーレベルの解決および整合性パス
- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — Node.js 向け SQLite 実装
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。Who's On First データは別途 CC-BY 4.0 でライセンスされています。
