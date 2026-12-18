<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mcp

透過 stdio 為 Claude、Codex、Cursor 或任何相容 MCP 的代理程式提供離線地址解析、地理編碼、POI 搜尋、空間彙總以及 OverpassQL 匯出能力。

`@mailwoman/mcp` 以本機子程序執行，無需外部 API 金鑰，並在首次呼叫工具時延遲載入模型權重與 SQLite 資料庫。

## 快速開始

### Claude Code、Claude Desktop 與 Cursor（`mcpServers` JSON）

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

或使用 npm 進行全域或本機安裝：

```sh
npm install @mailwoman/mcp
```

執行 `npx -y @mailwoman/mcp --help` 以檢視 CLI 旗標（`--poi-db`、`--poi-rollups-db`、`--telecom`、`--all-tools`、`--version`）。

## 預設工具

每個工具均宣告 MCP 提示 `readOnlyHint: true`、`destructiveHint: false`、`idempotentHint: true` 與 `openWorldHint: false`。

| 工具                        | 用途                                                       | 所需的本機資料庫                                            |
| --------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| `mailwoman_parse`           | 解析自由文字郵政地址（或在 `poi: true` 時解析 POI 查詢）   | 一般解析無需資料庫；`poi: true` 時需要地名錄                |
| `mailwoman_geocode`         | 執行街道層級地理編碼級聯                                   | 地名錄（`candidate.db` 或 WOF 擷取資料）                    |
| `mailwoman_places_in_bbox`  | 列出與 WGS-84 邊界框相交的行政區劃                         | `admin-global-priority.db`（以及選用的 `wof-polygons*.db`） |
| `mailwoman_poi_search`      | 擷取 POI 意圖並以邊界框或半徑分頁搜尋 `poi.db`             | 地名錄與 `poi.db`（自 `$MAILWOMAN_DATA_ROOT` 自動偵測）     |
| `mailwoman_poi_aggregate`   | 依觀測到的 POI 數量、人均比率與佔比為城市、地區或國家排名  | `poi-rollups.db` 與 `admin-global-priority.db`              |
| `mailwoman_overpass_export` | 將 POI 查詢轉換為限定國家範圍的 OverpassQL，不執行網路查詢 | 用於解析錨點的地名錄                                        |
| `mailwoman_layer_manifest`  | 讀取空間圖層資料庫的來源清單與涵蓋範圍摘要                 | `.db` 檔案路徑                                              |

當 `$MAILWOMAN_DATA_ROOT/db/poi/` 下存在 `poi.db` 或 `poi-rollups.db` 時，伺服器會自動偵測。請使用 `mailwoman gazetteer build poi rollups` 在本機建置 `poi-rollups.db`。

## 選用電信工具（`--telecom`）

在 `args` 中傳入 `--telecom`（或 `--all-tools`），即可額外註冊四個美國 FCC 寬頻與申報者工具：

| 工具                             | 用途                                             | 所需的本機資料庫                                         |
| -------------------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | 讀取人口普查區塊或 H3 網格上的 `bdc.db` 申報統計 | `bdc.db`                                                 |
| `mailwoman_plausibility_check`   | 依據申報紀錄與 POI 紀錄評估宣稱的寬頻服務可用性  | 選用 `bdc.db` 與 `poi.db`；對 `address` 地理編碼需地名錄 |
| `mailwoman_filer_lookup`         | 從 `filer.db` 讀取 FCC 申報者身分對照表          | `filer.db`                                               |
| `mailwoman_filer_family`         | 從 `filer.db` 讀取企業集團成員關係               | `filer.db`                                               |

## 範例提示詞

連線完成後，代理程式即可直接透過您的本機資料庫回答空間問題：

- `"Find all Chinese restaurants in London"` — 呼叫 `mailwoman_poi_search` 並以區域邊界框分頁。
- `"Which cities in the UK have the most Chinese restaurants?"` — 呼叫 `mailwoman_poi_aggregate` 依城市分組，並附上多邊形包含來源。
- `"Which European countries have the most Chinese restaurants per capita?"` — 呼叫 `mailwoman_poi_aggregate`，結合 Who's On First 人口基數與涵蓋率診斷。
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — 呼叫 `mailwoman_places_in_bbox`，回傳多邊形或邊界框涵蓋佔比。

完整工具架構請參閱 [MCP 指南](https://mailwoman.post/guides/use-mcp) 與 [POI 彙總指南](https://mailwoman.post/guides/aggregate-pois)。

## 授權條款

採用 `AGPL-3.0-only OR LicenseRef-Commercial` 雙重授權。商業授權可免除 AGPL 原始碼分享義務 — 詳見 [mailwoman.post/license](https://mailwoman.post/license)。
