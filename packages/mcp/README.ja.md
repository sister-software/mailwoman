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

# @mailwoman/mcp

Claude、Codex、Cursor、または任意の MCP 対応エージェントに、stdio 経由でオフライン住所パース、ジオコーディング、POI 検索、空間集計、および OverpassQL エクスポート機能を提供します。

`@mailwoman/mcp` は外部 API キー不要のローカルサブプロセスとして動作し、初回のツール呼び出し時にモデル重みと SQLite データベースを遅延読み込みします。

## クイックスタート

### Claude Code、Claude Desktop、Cursor（`mcpServers` JSON）

```json
{
	"mcpServers": {
		"mailwoman": {
			"command": "npx",
			"args": ["-y", "@mailwoman/mcp"],
			"env": {
				"MAILWOMAN_DATA_ROOT": "/path/to/mailwoman-data"
			}
		}
	}
}
```

### Codex CLI（`~/.codex/config.toml`）

```toml
[mcp_servers.mailwoman]
command = "npx"
args = ["-y", "@mailwoman/mcp"]

[mcp_servers.mailwoman.env]
MAILWOMAN_DATA_ROOT = "/path/to/mailwoman-data"
```

または npm でグローバルまたはローカルにインストールします。

```sh
npm install @mailwoman/mcp
```

`npx -y @mailwoman/mcp --help` を実行すると、CLI フラグ（`--poi-db`、`--poi-rollups-db`、`--telecom`、`--all-tools`、`--version`）を確認できます。

## デフォルトツール

すべてのツールは MCP ヒントとして `readOnlyHint: true`、`destructiveHint: false`、`idempotentHint: true`、`openWorldHint: false` を宣言しています。

| ツール                      | 用途                                                                                     | 必要なローカルデータベース                                     |
| --------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `mailwoman_parse`           | フリーテキストの郵便住所（または `poi: true` 指定時の POI クエリ）をパースする           | 通常パースは不要。`poi: true` の場合は地名辞書（Gazetteer）    |
| `mailwoman_geocode`         | 街路レベルのジオコーディングカスケードを実行する                                         | 地名辞書（`candidate.db` または WOF 抽出データ）               |
| `mailwoman_places_in_bbox`  | WGS-84 バウンディングボックスと交差する行政区画を一覧表示する                            | `admin-global-priority.db`（および任意の `wof-polygons*.db`）  |
| `mailwoman_poi_search`      | POI 意図を抽出し、バウンディングボックスまたは半径ページネーションで `poi.db` を検索する | 地名辞書および `poi.db`（`$MAILWOMAN_DATA_ROOT` から自動検出） |
| `mailwoman_poi_aggregate`   | 観測された POI 件数、人口当たり比率、構成比で都市・地域・国をランキングする              | `poi-rollups.db` および `admin-global-priority.db`             |
| `mailwoman_overpass_export` | ネットワーク問い合わせを行わずに POI クエリから国指定の OverpassQL を生成する            | アンカー解決用の地名辞書                                       |
| `mailwoman_layer_manifest`  | 空間レイヤーデータベースの出所マニフェストとカバレッジ概要を読み取る                     | `.db` ファイルへのパス                                         |

`$MAILWOMAN_DATA_ROOT/db/poi/` 配下に `poi.db` または `poi-rollups.db` が存在する場合、サーバーは自動的に検出します。`poi-rollups.db` は `mailwoman gazetteer build poi rollups` でローカルに構築できます。

## オプションの通信事業者ツール（`--telecom`）

`args` に `--telecom`（または `--all-tools`）を渡すと、米国 FCC のブロードバンドおよび届出事業者向けツール 4 種も登録されます。

| ツール                           | 用途                                                                      | 必要なローカルデータベース                                            |
| -------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | 国勢調査ブロックまたは H3 セル単位で `bdc.db` の届出集計を読み取る        | `bdc.db`                                                              |
| `mailwoman_plausibility_check`   | 届出記録および POI 記録と照合してブロードバンド提供主張の妥当性を評価する | 任意の `bdc.db` と `poi.db`。`address` をジオコードする場合は地名辞書 |
| `mailwoman_filer_lookup`         | `filer.db` から FCC 届出事業者の識別子対応表を読み取る                    | `filer.db`                                                            |
| `mailwoman_filer_family`         | `filer.db` から企業グループ所属関係を読み取る                             | `filer.db`                                                            |

## プロンプト例

接続後、エージェントはローカルデータベースから直接空間的な質問に回答できます。

- `"Find all Chinese restaurants in London"` — エリアのバウンディングボックスページネーションで `mailwoman_poi_search` を呼び出します。
- `"Which cities in the UK have the most Chinese restaurants?"` — ポリゴン包含の出所付きで自治体別に集計する `mailwoman_poi_aggregate` を呼び出します。
- `"Which European countries have the most Chinese restaurants per capita?"` — Who's On First の人口分母とカバレッジ診断を用いて `mailwoman_poi_aggregate` を呼び出します。
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — ポリゴンまたはバウンディングボックスのカバレッジ比率付きで `mailwoman_places_in_bbox` を呼び出します。

完全なツールスキーマについては、[MCP ガイド](https://mailwoman.post/guides/use-mcp)および [POI 集計ガイド](https://mailwoman.post/guides/aggregate-pois)を参照してください。

## ライセンス

`AGPL-3.0-only OR LicenseRef-Commercial` のデュアルライセンスです。商用ライセンスにより AGPL のソースコード公開義務が免除されます — 詳細は [mailwoman.post/license](https://mailwoman.post/license) をご覧ください。
