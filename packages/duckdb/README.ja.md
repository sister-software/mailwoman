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

# @mailwoman/duckdb

ホスト上限に基づくメモリ・スレッド制限、データルート配下のスピルディレクトリ設定、SQL エスケープ関数を備えた `Disposable` なインメモリ DuckDB 接続ラッパーです。

## インストール

```sh
npm install @mailwoman/duckdb @duckdb/node-api
```

`@duckdb/node-api` はオプションのピア依存関係で、`openDuckDB` 呼び出し時に遅延読み込みされます。

## 使い方

```ts
import { escapeSQLString, openDuckDB } from "@mailwoman/duckdb"

using db = await openDuckDB()
const reader = await db.runAndReadAll(`SELECT ${escapeSQLString("hello")} AS greeting`)
```

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。詳細は [mailwoman.post/license](https://mailwoman.post/license) を参照してください。
