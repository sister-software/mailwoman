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
