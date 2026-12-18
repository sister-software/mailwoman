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

# @mailwoman/fastify

プラグインを 1 つ登録するだけで、任意の Fastify 5 アプリにローカルの住所パース、ジオコーディング、POI 検索を追加できます — 外部のジオコーディングサービスは不要です。

`@mailwoman/fastify` を登録すると、[`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) に準拠した `/parse`、`/geocode`、`/poi`、`/health` ルートがマウントされ、直接プログラムから呼び出せる型付き `fastify.mailwoman` デコレーターも提供されます。

## インストール

```sh
npm install @mailwoman/fastify fastify
```

## クイックスタート

```ts
import mailwomanFastify from "@mailwoman/fastify"
import Fastify from "fastify"

const app = Fastify()
await app.register(mailwomanFastify, {
	prefix: "/geo",
	candidateDatabasePath: "/data/wof/candidate.db",
})
await app.listen({ port: 8080 })
```

```sh
curl -sX POST http://localhost:8080/geo/geocode \
  -H "content-type: application/json" \
  -d '{"address":"350 5th Ave, New York, NY 10118"}'
```

## ルート

すべてのルートは `@mailwoman/api` とリクエストおよびレスポンススキーマを共有します。

| ルート          | ボディ / クエリ            | レスポンス                                                  |
| --------------- | -------------------------- | ----------------------------------------------------------- |
| `POST /parse`   | `{ address, input_mode? }` | パース済みコンポーネントとツリー（`debug` は `null`）       |
| `GET /parse`    | `?address=`                | `POST /parse` と同じ                                        |
| `POST /geocode` | `{ address, input_mode? }` | `GeocodeResult`（座標、解決階層、行政階層、ランク付け候補） |
| `POST /poi`     | `{ query }`                | POI 意図と結果（`poiDatabasePath` 未設定時は `501`）        |
| `GET /health`   | —                          | `{ status, uptime_s, version }`                             |

`address` または `query` が未指定または空白の場合は `400 { error, detail }` を返します。

## プログラム用デコレーター

Fastify ハンドラーのどこからでも同じエンジンを直接呼び出せます。

```ts
const parsed = await app.mailwoman.parse("350 5th Ave, New York, NY 10118")
const geo = await app.mailwoman.geocode("Paris", { defaultCountry: "US" })
const poi = await app.mailwoman.poi("coffee near Union Square")
```

`geocode(text, options?)` は呼び出しごとのリクエストオプションを受け取ります。

| オプション       | 型                                             | 効果                                        |
| ---------------- | ---------------------------------------------- | ------------------------------------------- |
| `inputMode`      | `"auto"`、`"formatted"`、または `"fragmented"` | パース時に使用する入力形式                  |
| `bias`           | `Array<{ lat, lon, weight? }>`                 | リゾルバーが近傍候補を優先する座標点        |
| `parentPlace`    | `{ id, source, strength }`                     | このクエリの各参照範囲を絞り込む親地域      |
| `defaultCountry` | ISO 3166-1 alpha-2 コード                      | この 1 回の呼び出しに限定される国フィルター |

## プラグインオプション

プラグインは最初のリクエスト時にエンジンを遅延初期化し、Fastify のシャットダウン時に自動でクローズします。

| オプション              | 型                 | 用途                                                                                                           |
| ----------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `candidateDatabasePath` | `string`           | `candidate.db` へのパス。`$MAILWOMAN_DATA_ROOT` 配下の導入済みレイヤー全体で完全なジオコードセッションを有効化 |
| `resolveDatabasePath`   | `string`           | 候補地名辞書で解決できない場合の WOF 行政データベースフォールバック                                            |
| `poiDatabasePath`       | `string`           | `poi.db` へのパス。`POST /poi` と `app.mailwoman.poi` を有効化                                                 |
| `locale`                | `string`           | この登録の重みロケールを固定する（複数ロケールを使う場合は別プレフィックスで複数回登録）                       |
| `prefix`                | `string`           | `"/geo"` などのルートプレフィックス                                                                            |
| `pipeline`              | `InjectedPipeline` | 構築済みのパース関数またはテストダブル。重みの読み込みをスキップし、ライフサイクルは呼び出し側が管理           |

`candidateDatabasePath` と `resolveDatabasePath` の両方を省略した場合、プラグインは重みのみで動作します。`/parse` はオフラインで機能し、`/geocode` は `lat` と `lon` を `null` にしたパース済みコンポーネントを返します。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
