<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mcp

通过 stdio 为 Claude、Codex、Cursor 或任何兼容 MCP 的智能体提供离线地址解析、地理编码、POI 搜索、空间聚合以及 OverpassQL 导出能力。

`@mailwoman/mcp` 作为本地子进程运行，无需外部 API 密钥，并在首次调用工具时延迟加载模型权重和 SQLite 数据库。

## 快速开始

### Claude Code、Claude Desktop 和 Cursor（`mcpServers` JSON）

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

或者使用 npm 进行全局或本地安装：

```sh
npm install @mailwoman/mcp
```

运行 `npx -y @mailwoman/mcp --help` 可查看 CLI 参数（`--poi-db`、`--poi-rollups-db`、`--telecom`、`--all-tools`、`--version`）。

## 默认工具

每个工具均声明了 MCP 提示 `readOnlyHint: true`、`destructiveHint: false`、`idempotentHint: true` 和 `openWorldHint: false`。

| 工具                        | 用途                                                      | 所需的本地数据库                                            |
| --------------------------- | --------------------------------------------------------- | ----------------------------------------------------------- |
| `mailwoman_parse`           | 解析自由文本邮政地址（或在 `poi: true` 时解析 POI 查询）  | 普通解析无需数据库；`poi: true` 时需要地名录                |
| `mailwoman_geocode`         | 执行街道级地理编码级联                                    | 地名录（`candidate.db` 或 WOF 提取数据）                    |
| `mailwoman_places_in_bbox`  | 列出与 WGS-84 边界框相交的行政区划                        | `admin-global-priority.db`（以及可选的 `wof-polygons*.db`） |
| `mailwoman_poi_search`      | 提取 POI 意图并按边界框或半径分页搜索 `poi.db`            | 地名录和 `poi.db`（从 `$MAILWOMAN_DATA_ROOT` 自动发现）     |
| `mailwoman_poi_aggregate`   | 按观测到的 POI 数量、人均比率和占比对城市、地区或国家排名 | `poi-rollups.db` 和 `admin-global-priority.db`              |
| `mailwoman_overpass_export` | 将 POI 查询生成限定国家范围的 OverpassQL，不发起网络请求  | 用于解析锚点的地名录                                        |
| `mailwoman_layer_manifest`  | 读取空间图层数据库的来源清单与覆盖范围摘要                | `.db` 文件路径                                              |

当 `$MAILWOMAN_DATA_ROOT/db/poi/` 下存在 `poi.db` 或 `poi-rollups.db` 时，服务器会自动发现它们。使用 `mailwoman gazetteer build poi rollups` 可在本地构建 `poi-rollups.db`。

## 可选电信工具（`--telecom`）

在 `args` 中传入 `--telecom`（或 `--all-tools`）可额外注册四个美国 FCC 宽带与申报主体工具：

| 工具                             | 用途                                             | 所需的本地数据库                                         |
| -------------------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | 读取人口普查区块或 H3 网格上的 `bdc.db` 申报统计 | `bdc.db`                                                 |
| `mailwoman_plausibility_check`   | 结合申报记录与 POI 记录评估宣称的宽带服务可用性  | 可选 `bdc.db` 和 `poi.db`；对 `address` 地理编码需地名录 |
| `mailwoman_filer_lookup`         | 从 `filer.db` 读取 FCC 申报主体身份对照表        | `filer.db`                                               |
| `mailwoman_filer_family`         | 从 `filer.db` 读取企业集团成员关系               | `filer.db`                                               |

## 示例提示词

连接完成后，智能体可直接基于您的本地数据库回答空间问题：

- `"Find all Chinese restaurants in London"` — 调用 `mailwoman_poi_search` 并按区域边界框分页。
- `"Which cities in the UK have the most Chinese restaurants?"` — 调用 `mailwoman_poi_aggregate` 按城市分组，并附带多边形包含关系来源。
- `"Which European countries have the most Chinese restaurants per capita?"` — 调用 `mailwoman_poi_aggregate`，结合 Who's On First 人口基数与覆盖率诊断。
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — 调用 `mailwoman_places_in_bbox`，返回多边形或边界框覆盖占比。

完整工具模式请参阅 [MCP 指南](https://mailwoman.post/guides/use-mcp) 和 [POI 聚合指南](https://mailwoman.post/guides/aggregate-pois)。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可可免除 AGPL 源代码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
