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

# @mailwoman/sqlite

Node.js 組み込みの `node:sqlite` 上で動作する型付き [Kysely](https://kysely.dev/) クライアントと、読み取り専用データベースアーティファクト向けのアトミックなビルド・封印ライフサイクルを提供します。

## インストール

```sh
npm install @mailwoman/sqlite
```

Node.js `^24.22.3 || >=26.13.1` が必要です。

## クイックスタート

```ts
import { DatabaseClient } from "@mailwoman/sqlite/client"

interface PlacesDatabase {
	places: { id: number; name: string }
}

using db = DatabaseClient.temp<PlacesDatabase>()

await db.schema
	.createTable("places")
	.addColumn("id", "integer", (col) => col.primaryKey())
	.addColumn("name", "text", (col) => col.notNull())
	.execute()

await db.insertInto("places").values({ id: 1, name: "Paris" }).execute()
const place = await db.selectFrom("places").selectAll().where("id", "=", 1).executeTakeFirst()
console.log(place?.name) // "Paris"
```

永続データベースには `new DatabaseClient<PlacesDatabase>(path)` にファイルパスを渡し、インメモリ接続には `DatabaseClient.temp()` を使用します。

## ビルド済みアーティファクトを開く

読み取り専用データベースアーティファクトは `openBuiltClient` で開きます:

```ts
import { openBuiltClient } from "@mailwoman/sqlite/sealed"

using db = await openBuiltClient<PlacesDatabase>("/data/places.db")
const places = await db.selectFrom("places").selectAll().execute()
```

`openBuiltClient` はデフォルトで読み取り専用モードで開きます。未封印のステージングファイルに書き込む場合は `{ write: true }` を渡してください。封印済みアーティファクトへの書き込みは `SealedArtifactError` で拒否されます。`Symbol.dispose` が接続を同期的に閉じるため、返されたクライアントは常に `using` で管理してください。

## アトミックなビルドと封印

書き込み途中のファイルを露出させずに置換用データベースを構築するには、`@mailwoman/sqlite/sealed/build` の `buildSealedArtifact()` を使用します:

1. 出力先の隣に作成した一時ステージングデータベースへ行を取り込みます。
2. `finish` コールバックを実行してインデックスの作成、メタデータの書き込み、行の検証を行います。
3. バキューム、WAL（write-ahead log）のチェックポイント実行、パーミッションの `0444` 設定を行い、完成したファイルを所定の場所へ入れ替えます。

## SQLite の直接プリミティブ

Kysely の型付きクエリビルダーおよびスキーマビルダーに加えて、`DatabaseClient` はプラグマや仮想テーブル向けの `exec()`、同期プリペアドステートメント向けの `prepare()`、カスタム SQLite 関数を登録する `function()` を公開しています。さらに追加のサブパスとして、バッチ書き込み（`./batched`）、スキーマイントロスペクション（`./introspection`）、`SQLiteLookup` 基底クラス（`./lookup`）を提供しています。

## 関連パッケージ

- [`@mailwoman/resolver-wof-sqlite`](https://www.npmjs.com/package/@mailwoman/resolver-wof-sqlite) — このクライアント上に構築された Who's On First SQLite ルックアップ
- [Mailwoman ドキュメント](https://mailwoman.post)

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスで提供されています。商用ライセンスでは AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
