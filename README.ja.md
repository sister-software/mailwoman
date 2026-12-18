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

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>確率較正された検索拡張型の郵便住所パーサー。</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="npm version" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Tests" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="license" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="node version" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>ライブデモ</strong></a> ·
  <a href="https://mailwoman.post">ドキュメント & ブログ</a> ·
  <a href="https://mailwoman.post/start">はじめに</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="ターミナル実行例：npx mailwoman parse が自由記述の住所を構造化 JSON コンポーネントに変換する様子" width="760">
</p>

Mailwoman は自由記述の郵便住所を構造化コンポーネント（番地、通り名、市区町村、州・地域、郵便番号、国）に分解し、オープンな地名辞典（ガゼティア）を照合して座標へ解決します。約 3,000 万パラメータの小型 Transformer エンコーダを用い、33 ラベルのスキーマに対して BIO トークン分類を行います。LLM **ではなく**、生成処理も一切含みません。従来の固有表現抽出を実行しており、短く構造化された文字列に適した手法です。

Node.js とブラウザの両方で動作し、Elasticsearch や数 GB に及ぶ libpostal の導入は不要です。モデルのサイズは約 30 MB です。SQLite ベースの地名辞典を用いて、利用可能な最も細かい粒度（行政区画、郵便番号、通り、または建物単位［米国・フランスの公式住所台帳］）で座標を解決します。

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## インストール

```sh npm2yarn
npm install mailwoman
```

これにより CLI、ニューラルランタイム、米国英語モデルの重みがインストールされます。フランスの住所には `@mailwoman/neural-weights-fr-fr` を、座標解決には `@mailwoman/resolver-wof-sqlite` を追加してください。

> [!IMPORTANT]
> Node.js ≥ 24.18.0 が必要です。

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

ライブラリと CLI の詳細は [`mailwoman` パッケージの README](./packages/mailwoman/README.md) をご覧ください。[はじめてのパース](https://mailwoman.post/start)では実行済みの呼び出し例を確認でき、[ライブラリリファレンス](https://mailwoman.post/reference/library)では公開インターフェースを一覧できます。

## ドロップインサーバー

すでにジオコーディング基盤を運用している場合、既存クライアントが使っている通信フォーマットをそのまま話す 3 種類の HTTP サーバーを利用できます。PostgreSQL、Elasticsearch、`osm2pgsql` インポートはいずれも不要です。

| パッケージ                                     | 対応プロトコル                                            | 起動コマンド                     |
| ---------------------------------------------- | --------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`、`/reverse`、`/status`              | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Photon オートコンプリート — `/api`、`/reverse`（GeoJSON） | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`、`/expand`（地名辞典不要）           | `npx @mailwoman/libpostal serve` |

geopy の `Nominatim(domain="localhost:8080")` を 1 つ目のサーバーに向けるだけで、順ジオコーディング・逆ジオコーディングがそのまま動作します。API は OpenCage 形式の `annotations` ブロックを返し、IANA タイムゾーン、UN/LOCODE、EU NUTS コード、座標表記、日の出・日の入り時刻、通貨情報を含みます。このブロックは [`@mailwoman/annotations`](./annotations) が生成します。評価用にホスト済みの Photon 互換エンドポイントも公開されています。

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

3 つすべての OpenAPI 3.1 仕様書は各パッケージに同梱されており、[mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml) でも公開しています。

## 他システムとの比較

この表は各システムの動作要件を比較したものであり、精度の比較ではありません。Mailwoman は Pelias Parser のフォークとして始まり、他の 3 システムに対してプロトコル互換のドロップイン実装を提供しています。

|                                        | Mailwoman                       | libpostal            | Nominatim                      | Photon                                |
| -------------------------------------- | ------------------------------- | -------------------- | ------------------------------ | ------------------------------------- |
| フットプリント                         | ~30 MB モデル + SQLite 地名辞典 | 数 GB のデータ blob  | PostgreSQL + planet インポート | Elasticsearch/OpenSearch インデックス |
| ブラウザ実行                           | 対応（WebGPU / WASM）           | 非対応               | 非対応                         | 非対応                                |
| パース → ラベル付きコンポーネント      | 対応（較正済み信頼度付き）      | 対応                 | —                              | —                                     |
| 順・逆ジオコーディング                 | 対応（Who's On First 地名辞典） | 非対応（パースのみ） | 対応                           | 対応                                  |
| オートコンプリート / 入力補完          | 対応（Photon 互換 API）         | 非対応               | 非対応                         | 対応                                  |
| アノテーション（タイムゾーン、通貨等） | 対応（OpenCage 形式ブロック）   | 非対応               | 非対応                         | 非対応                                |

## 仕組み

処理は 2 つの役割に分かれています。

- **モデルが文法を学習する。** 実在データと合成データからなる多様な住所コーパスからスクラッチ学習した系列ラベラーが、どのスパンが通り名・市区町村・郵便番号かを判定します。
- **地名辞典が場所の知識を補う。** 出典を追跡できる Who's On First データベースが、パースされたコンポーネントを実世界の場所と座標に解決します。

地名辞典の知識は推論時に*ソフト入力特徴量*（アンカー）としてモデルへ渡されます。特徴量はモデルの判断を補助するだけで、判断を上書きすることはありません。LLM における RAG をご存じであれば、トークン分類版の RAG と捉えられます。パーサーが返す信頼度は較正済み確率であり、`0.88` を返したときはおよそ 88% の割合で正解します。

より詳しい解説は [Mailwoman とは](https://mailwoman.post/product)をお読みください。

## ロケール対応状況

この表に掲載されるのは、座標基準の評価で裏付けられたロケールのみです。

| ティア                              | ロケール                                               | 根拠となる評価                                                                                              |
| ----------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| **1 — 最優先対応、下限基準あり**    | US, FR                                                 | タグ別評価の下限基準が毎回のリリースをゲート管理。FR 座標パネル（n=3000）：解決率 100%、resolved-p90 6.6 km |
| **2 — 学習済み + 座標パネル検証済** | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | ロケール別座標パネル（各 n=1000）、全体で resolved-p90 ≤ 10 km、NL は resolved-p50 0.05 km                  |
| **3 — 学習済み、計測は限定的**      | NO, SE                                                 | 座標パネルは存在し、残存するエラーパターンを精査中。                                                        |

[ブラウザデモ](https://mailwoman.post/demo)でも同じロケールを利用できます。国別の測定結果は[スコープ宣言](./docs/engineering/SCOPE.mdx)および[評価レポート](./docs/records/evals/)に記録されています。

## エージェント向け POI 検索と空間クエリ

すべてのクエリが住所とは限りません。「ロンドンの中華料理店」はエリア検索であり、「一人あたりの中華料理店が最も多いヨーロッパの国はどこか？」は比較型の空間集計です。Mailwoman は個別の施設検索を `poi.db`（パッケージ化された Overture Places 空間レイヤー）で解決し、都市・地域・国レベルのランキングを `poi-rollups.db`（`poi.db` の隣に `mailwoman gazetteer build poi rollups` で構築）で回答します。消火栓や郵便ポストなど、寛容なライセンスのデータソースが存在しないカテゴリについては、回答のように見える空の結果を返すのではなく、意図的に棄権します。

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

## パースとジオコーディングの先へ

`mailwoman` は `@mailwoman/*` ツールキットのメインエントリーポイントです。関連パッケージは次の機能を提供します。

| パッケージ                                            | 役割                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./match)                         | ジオコード優先のレコード照合：ブロッキング → スコアリング → クラスタリング（Fellegi-Sunter） |
| [`@mailwoman/entity-resolution`](./entity-resolution) | 表記揺れの多い住所レコードをジオコード済みエンティティへ解決し、GeoJSON を出力               |
| [`@mailwoman/address-id`](./address-id)               | 結合・重複排除のための安定した住所主キー（`<state>.<H3-cell>.<hash>`）                       |
| [`@mailwoman/annotations`](./annotations)             | ドロップインサーバーの背後で動く OpenCage 形式アノテーション生成器                           |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | 座標 → IANA タイムゾーン（`node:sqlite` による点在判定）                                     |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | 場所 → UN/LOCODE 貿易地点コード                                                              |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | EU 座標 → NUTS 統計地域                                                                      |
| [`@mailwoman/codex`](./codex)                         | 郵便住所フォーマッタ（コンポーネント → 国別の整形文字列）と参照データ                        |
| [`@mailwoman/mcp`](./packages/mcp)                    | パース／ジオコード／POI 検索／OverpassQL エクスポートを stdio 経由で提供する MCP サーバー    |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | POI クエリ検出を支えるカテゴリ語彙：Overture 分類スナップショットと同義語テーブル            |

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
> **このセクションは、このリポジトリで Mailwoman _本体を開発する_ ための案内です。** Mailwoman を_利用する_だけであれば、上記の公開パッケージのみで完結します。リポジトリのクローン、ビルド、これ以降の閲読は不要です。

Mailwoman は Yarn 4 のモノレポ構成です。メインパッケージ（`mailwoman`）と、それを構成するスコープ付き `@mailwoman/*` ワークスペース群から成り立っています。全体構成（ワークスペース、次に読むべき資料、リリースパイプライン）は [`AGENTS.md`](./AGENTS.md) から、設計記録は [`docs/records/plan/`](./docs/records/plan/) から確認できます。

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
