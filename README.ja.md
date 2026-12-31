<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-active.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>住所のパース、ジオコーディング、レコード照合を完全にオフラインで。</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>ライブデモ</strong></a> ·
  <a href="https://mailwoman.post/developers">開発者向け</a> ·
  <a href="https://mailwoman.post/start">はじめに</a> ·
  <a href="https://mailwoman.post/pricing">料金</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="ターミナル実行例：npx mailwoman parse が自由記述の住所を構造化 JSON コンポーネントに変換する様子" width="760">
</p>

Mailwoman は、多言語の住所パース、ジオコーディング、レコード照合を行うオフライン住所インテリジェンス基盤です。非構造化の国際住所を構造化フィールド（番地、部屋番号、通り名、市区町村、都道府県・州、郵便番号、国）へ分解し、公的台帳や独自台帳がある地域では建物屋根や建物入口レベルの座標まで解決し、重複する住所レコードの名寄せも自社インフラ内で完結します。検索ごとの従量課金も外部 API も不要です。

単一の npm パッケージに、ラテン文字および CJK 文字の 215 以上の地域をカバーする量子化済みグローバルモデル（~22 MiB）を同梱しています。Node.js、隔離コンテナ、ブラウザ（~22 MiB モデルを読み込む ~122 KiB の Rust WebAssembly SIMD カーネル）上でローカル実行でき、128 GB の検索クラスタや数 GB の libpostal 環境なしで、ローカル SQLite データレイヤーによる全世界ジオコーディングを 1 GB 未満の RAM で稼働させられます。

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## チームの業務に合わせて設計

- **物流・オペレーション責任者：** ルート計画の前に誤配送を削減します。乱れた配送先テキストから企業名、部屋番号、配送メモを正確に分離し、出荷前に私書箱や低精度フォールバックを検知します。独自の拠点テーブルをローカルにマウントし、配送先ごとの課金なしで日々の配送リストをジオコーディングできます。
- **経営層・セキュリティ責任者：** 予測しづらい従量制のジオコーディング請求、30 日間の座標削除条項、外部の顧客データ処理委託先を、1 法人定額のライセンスに置き換えます。外部への顧客データ送信ゼロのまま、付与した座標を自社データウェアハウスに永続保存できます。
- **公共サービス提供機関：** 自治体や国の住所台帳をオフラインで監査し、差分変更フィードを発行できます。隔離ネットワーク内で標準 OGC GIS エンドポイントを提供し、住民レコードを外部クラウドへ送ることなくデータセットのライセンス情報を自動文書化できます。
- **住所データを扱う開発者：** 軽量な単一スタック（~22 MiB モデルと 1 GB 未満 RAM の SQLite データレイヤー）を Node.js、Cloudflare Workers、ブラウザへ導入できます。ローカルで重複レコードを照合したり、既存の Nominatim、Photon、libpostal クライアントをドロップインのローカル HTTP サーバーへそのまま切り替えたりできます。

## インストール

```sh npm2yarn
npm install mailwoman
```

これにより CLI、ニューラルランタイム、およびラテン文字・CJK 文字に対応する ~22 MiB のグローバルモデルがインストールされます。座標解決を利用する場合は `@mailwoman/resolver-wof-sqlite` を追加し、`mailwoman data pull` でローカル地理データレイヤーを取得してください。

> [!IMPORTANT]
> Node.js `^24.24 || >=26.15.1` が必要です。

## CLI

```sh
# Parse an address into components
mailwoman parse "350 5th Ave, New York, NY 10118"

# Other output formats
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # or: xml, outline

# Resolve components to a Who's On First place + coordinate (needs a gazetteer DB)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocode (admin/postcode coordinate)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## ライブラリ

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

ライブラリと CLI の詳細は [`mailwoman` パッケージの README](./packages/mailwoman/README.ja.md) をご覧ください。[最初のパース](https://mailwoman.post/start)では実行済みの呼び出し例を確認でき、[ライブラリリファレンス](https://mailwoman.post/reference/library)では公開インターフェースを一覧できます。

## ドロップインサーバー

すでにジオコーディング基盤を運用している場合、既存クライアントが使っている通信フォーマットをそのまま話す 3 種類の HTTP サーバーを利用できます。PostgreSQL、Elasticsearch、`osm2pgsql` インポートはいずれも不要です。

| パッケージ                                     | 対応プロトコル                                            | 起動コマンド                     |
| ---------------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`、`/reverse`、`/status`              | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon オートコンプリート — `/api`、`/reverse`（GeoJSON） | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`、`/expand`（地名辞典不要）           | `npx @mailwoman/libpostal serve` |

geopy の `Nominatim(domain="localhost:8080")` を 1 つ目のサーバーに向けるだけで、正引き・逆引きジオコーディングがそのまま動作します。API は OpenCage 形式の `annotations` ブロックを返し、IANA タイムゾーン、UN/LOCODE、EU NUTS コード、座標表記、日の出・日の入り時刻、通貨情報を含みます。このブロックは [`@mailwoman/annotations`](./packages/annotations) が生成します。評価用にホスト済みの Photon 互換エンドポイントも公開されています。

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

3 つすべての OpenAPI 3.1 仕様書は各パッケージに同梱されており、[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json) でも公開しています。

## 他システムとの比較

この表は各システムの動作要件を比較したものであり、精度の比較ではありません。Mailwoman は Pelias Parser のフォークとして始まり、他の 3 システムに対してプロトコル互換のドロップイン実装を提供しています。

|                                        | Mailwoman                                                    | libpostal            | Nominatim                      | Photon                                |
| -------------------------------------- | ------------------------------------------------------------ | -------------------- | ------------------------------ | ------------------------------------- |
| フットプリント                         | ~22 MiB モデル + SQLite 地名辞典                             | 数 GB のデータ blob  | PostgreSQL + planet インポート | Elasticsearch/OpenSearch インデックス |
| ブラウザ実行                           | 対応（WASM）                                                 | 非対応               | 非対応                         | 非対応                                |
| パース → ラベル付きコンポーネント      | 対応（ノードスコア付き、オプトインの等調キャリブレーション） | 対応                 | —                              | —                                     |
| 正引き・逆引きジオコーディング         | 対応（Who's On First 地名辞典）                              | 非対応（パースのみ） | 対応                           | 対応                                  |
| オートコンプリート / 入力補完          | 対応（Photon 互換 API）                                      | 非対応               | 非対応                         | 対応                                  |
| アノテーション（タイムゾーン、通貨等） | 対応（OpenCage 形式ブロック）                                | 非対応               | 非対応                         | 非対応                                |

## 仕組み

処理は 2 つの役割に分かれています。

- **モデルが住所の文法を学習します。** 決定論的な 2,260 万パラメータのバイトステム Transformer（~22 MiB int8）が、49 ラベルの郵便スキーマに対して BIO トークン分類を実行し、生成モデル特有のハルシネーションなしに通り名、部屋番号、市区町村、郵便番号をラベル付けします。
- **地名辞典が場所の知識を補います。** 来歴を追跡する Who's On First SQLite データベースが、パースされたコンポーネントを実世界の場所と座標に解決します。

地名辞典の知識は推論時に*ソフト入力特徴量*（アンカー）としてモデルへ渡されます。特徴量はモデルの判断を補助するだけで、判断を上書きすることはありません。LLM における RAG をご存じであれば、トークン分類版の RAG と捉えられます。パースされた各コンポーネントにはニューラルデコーダからの生ラベルスコアが記録され、オプトインの等調キャリブレーションテーブル（`createCalibrator`）を用いることで、一致するモデルバージョンの観測ラベル頻度へ生スコアを写像できます。デフォルトの Node.js パーサーではキャリブレーションテーブルは適用されません（詳細は[信頼度スコアから分かること](https://mailwoman.post/explanation/confidence-and-limits)を参照してください）。

より詳しい解説は [Mailwoman とは](https://mailwoman.post/product)をお読みください。

## ロケール対応状況

統合グローバル・バイトステムモデルは、ラテン文字と CJK 文字の両方を単一の 49 ラベルヘッドで処理します。サポート対象は [`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json) に宣言されており、記載されたすべての国と文字体系が合格済みのテストケースとリリースチェックによって裏付けられています。

| サポート深度         | 対象国（入力文字体系）                                                               | 根拠となる評価                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| **住所ポイント単位** | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                       | フルパイプラインの検証ケース、国の住所ポイント台帳、およびホールドアウトリリース要件（`v25`/`v26`） |
| **通り単位**         | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`)       | 通り深度の検証ケースおよび国別ホールドアウト評価要件                                                |
| **市区町村単位**     | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY（ラテン文字）、US (`ja-Jpan`) | 市区町村深度の検証ケース、国別座標パネル、およびホールドアウトリリース要件                          |
| **郵便番号 / CJK**   | JP (`ja-Jpan`)、さらに KR・TW 向けの統合バイトステムパースおよび座標評価ボード       | 郵便番号深度の JP 検証ケース、および 20,000 行の JP・KR・TW 座標評価ボード                          |

[ブラウザデモ](https://mailwoman.post/demo)でも同じグローバルモデルが動作します。国別の測定結果とカバレッジの詳細は[スコープ宣言](./docs/articles/reference/support.mdx)および[評価レポート](./docs/records/evals/)に記載されています。

## エージェント向け POI 検索と空間クエリ

すべてのクエリが住所とは限りません。「ロンドンの中華料理店」はエリア検索であり、「一人あたりの中華料理店が最も多いヨーロッパの国はどこか？」は比較型の空間集計です。Mailwoman は個別の施設検索を `poi.db`（パッケージ化された Overture Places 空間レイヤー）で解決し、都市・地域・国レベルのランキングを `poi-rollups.db`（`poi.db` の隣に `mailwoman gazetteer build poi rollups` で構築）で回答します。消火栓や郵便ポストなど、許容型ライセンスのデータソースが存在しないカテゴリについては、回答のように見える空の結果を返すのではなく、意図的に棄権します。

[`@mailwoman/mcp`](./packages/mcp) は Codex CLI、Claude Code その他の MCP クライアント向けに、stdio 経由で 7 つのデフォルト読み取り専用ツールを公開します：`mailwoman_parse`、`mailwoman_geocode`、`mailwoman_places_in_bbox`、`mailwoman_poi_search`、`mailwoman_poi_aggregate`、`mailwoman_overpass_export`、`mailwoman_layer_manifest`。`mailwoman_poi_aggregate` は `source_present` 基準で観測された下限件数、Who's On First の標準人口分母、同系カテゴリ比率（`chinese_restaurant / restaurant`）、大陸横断国の明示的な帰属メタデータ、さらにカバレッジの偏りや分類粒度がランキングを歪めうる場合の構造化アブダクション仮説（`fact`、`deduction`、`estimate`、`hypothesis`）を返します。

```sh
# Search individual venues in or near a place
mailwoman poi "gas station near Springfield, IL" --db poi.db

# List administrative places intersecting a WGS-84 bounding box
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Build the sealed poi-rollups.db sidecar for multi-city and multi-country rankings
mailwoman gazetteer build poi rollups
```

詳細は [MCP セットアップガイド](https://mailwoman.post/guides/use-mcp)、[POI ランキング・集計ガイド](https://mailwoman.post/guides/aggregate-pois)、および[バウンディングボックス内プレイス検索ガイド](https://mailwoman.post/guides/find-places-in-bbox)を参照してください。

## レコード照合、データ補強、エコシステムパッケージ

`mailwoman` は `@mailwoman/*` 住所インテリジェンスツールキットのメインエントリーポイントです。追加パッケージにより、レコード照合、フォーマット整形、地理データ補強、エージェント連携までカバーできます。

| パッケージ                                                     | 役割                                                                                         |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | ジオコード優先のレコード照合：ブロッキング → スコアリング → クラスタリング（Fellegi-Sunter） |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | 表記揺れの多い住所レコードをジオコード済みエンティティへ解決し、GeoJSON を出力               |
| [`@mailwoman/address-id`](./packages/address-id)               | 結合・重複排除のための安定した住所主キー（`<state>.<H3-cell>.<hash>`）                       |
| [`@mailwoman/annotations`](./packages/annotations)             | ドロップインサーバーの背後で動く OpenCage 形式アノテーション生成器                           |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | 座標 → IANA タイムゾーン（`node:sqlite` による点在判定）                                     |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | 場所 → UN/LOCODE 貿易地点コード                                                              |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | EU 座標 → NUTS 統計地域                                                                      |
| [`@mailwoman/codex`](./packages/codex)                         | 郵便住所フォーマッタ（コンポーネント → 国別の整形文字列）と参照データ                        |
| [`@mailwoman/mcp`](./packages/mcp)                             | パース／ジオコード／POI 検索／OverpassQL エクスポートを stdio 経由で提供する MCP サーバー    |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | POI クエリ検出を支えるカテゴリ語彙：Overture 分類スナップショットと同義語テーブル            |

## ライセンス

Mailwoman はデュアルライセンスです。

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)**（オープンソース利用）。使用・改変・再配布が可能ですが、改変内容の共有およびネットワークサービスとしての提供時のソース公開が必要です。
- **商用ライセンス**（クローズドソース／商用利用）。AGPL のソース公開義務なしでご利用いただけます。お問い合わせは `hello@sister.software` までご連絡ください。

リリースノートは [GitHub リリースページ](https://github.com/sister-software/mailwoman/releases)に掲載しています。EU 公式ソースミラーは [openCode](https://gitlab.opencode.de/sister-software/mailwoman) でホストされており、学習済みモデルの重みは [Hugging Face](https://huggingface.co/sister-software) で公開されています。また、Mailwoman は [Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman) に掲載され、[OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman) でも紹介されています。

収集する情報と収集しない情報については[プライバシーポリシー](https://mailwoman.post/privacy)に記載しています。資金提供者・スポンサー向けには機械可読な [funding.json](https://mailwoman.post/funding.json) を公開しています。ガバナンスおよび削除申請の手続きは、[コミュニティガイドライン](https://mailwoman.post/community-guidelines)、[データ抽出ガイドライン](https://mailwoman.post/data-extraction-guidelines)、[著作権侵害による削除申請](https://mailwoman.post/copyright-takedown)、[データ削除申請](https://mailwoman.post/data-takedown)をご覧ください。セキュリティ上の脆弱性は [`SECURITY.md`](./SECURITY.md) に従って非公開でご報告ください。

Mailwoman のうち [Pelias Parser](https://github.com/pelias/parser) に由来する部分は MIT ライセンスのまま維持されており、同梱のサードパーティデータにはそれぞれの規約が適用されます。帰属一覧の全文は [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) を参照してください。

---

## Mailwoman の開発

> [!NOTE]
> **このセクションは、このリポジトリで Mailwoman _本体を開発する_ ための案内です。** Mailwoman を_利用する_だけであれば、上記の公開パッケージのみで完結します。リポジトリのクローン、ビルド、これ以降をお読みいただく必要はありません。

Mailwoman は Yarn 4 のモノレポ構成です。メインパッケージ（`mailwoman`）と、それを構成するスコープ付き `@mailwoman/*` ワークスペース群から成り立っています。全体構成（ワークスペース、次に読むべき資料、リリースパイプライン）は [`CONTRIBUTING.md`](./CONTRIBUTING.md) から、設計記録は [`docs/articles/`](./docs/articles/) から確認できます。

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b across all workspaces
yarn test           # vitest (runs from source, no precompile)
```

### 旧ルールベースエンジン

Mailwoman は当初、ルールベースエンジンである [Pelias Parser](https://github.com/pelias/parser) の TypeScript フォークとして開発されました。トークナイザー、辞書・パターン分類器群、そして整合する解を列挙する `ExclusiveCartesianSolver` で構成されていました。ニューラル系列ラベラーが成熟して主要パスとなったことでルールエンジンは役目を終え、v7.0.0 でソースツリーから削除されました（`@mailwoman/classifiers` および `@mailwoman/core/{solver,classification}` 実装）。最後のスタンドアロン版は凍結済みの `@mailwoman/classifiers@6.x` です。公開パッケージの利用者はニューラルパイプラインのみを使用します。

### コントリビューション

リポジトリをフォークし、フィーチャーブランチから `main` に対してプルリクエストを作成してください。ユニットテストの追加もお願いします。モデル関連の作業手順（変更が通過すべき評価や学習データサブセットの追加方法）は [`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx) にまとまっています。

## 謝辞

本プロジェクトは Pelias コミュニティ、OpenStreetMap、Who's On First、OpenAddresses、そしてオープンな地理空間エコシステム全体の成果の上に成り立っています。詳細は [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) をご覧ください。
