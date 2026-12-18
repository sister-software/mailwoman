<p align="center">
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.md"><img src="https://img.shields.io/badge/lang-English-1d40bc?style=flat-square" alt="English"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="https://github.com/sister-software/mailwoman/blob/main/packages/mcp/README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/mcp

Give Claude, Codex, Cursor, or any MCP-compatible agent offline address parsing, geocoding, POI search, spatial aggregation, and OverpassQL export over stdio.

`@mailwoman/mcp` runs as a local subprocess with zero external API keys and loads weights and SQLite databases lazily on first tool call.

## Quick start

### Claude Code, Claude Desktop, and Cursor (`mcpServers` JSON)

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

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.mailwoman]
command = "npx"
args = ["-y", "@mailwoman/mcp"]

[mcp_servers.mailwoman.env]
MAILWOMAN_DATA_ROOT = "/path/to/mailwoman-data"
```

Or install globally or locally with npm:

```sh
npm install @mailwoman/mcp
```

Run `npx -y @mailwoman/mcp --help` to inspect CLI flags (`--poi-db`, `--poi-rollups-db`, `--telecom`, `--all-tools`, `--version`).

## Default tools

Every tool declares MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.

| Tool                        | Purpose                                                                                | Local databases needed                                               |
| --------------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `mailwoman_parse`           | Parses a free-text postal address (or POI query with `poi: true`)                      | None for plain parse. Gazetteer when `poi: true`                     |
| `mailwoman_geocode`         | Runs the street-level geocoding cascade                                                | Gazetteer (`candidate.db` or WOF extracts)                           |
| `mailwoman_places_in_bbox`  | Lists administrative places intersecting a WGS-84 bounding box                         | `admin-global-priority.db` (plus optional `wof-polygons*.db`)        |
| `mailwoman_poi_search`      | Extracts POI intent and searches `poi.db` with bounding-box or radial pagination       | Gazetteer and `poi.db` (auto-discovered from `$MAILWOMAN_DATA_ROOT`) |
| `mailwoman_poi_aggregate`   | Ranks cities, regions, or countries by observed POI counts, per-capita rate, and share | `poi-rollups.db` and `admin-global-priority.db`                      |
| `mailwoman_overpass_export` | Renders a POI query as country-scoped OverpassQL without executing a network query     | Gazetteer for anchor resolution                                      |
| `mailwoman_layer_manifest`  | Reads a spatial-layer database's provenance manifest and coverage summary              | Path to the `.db` file                                               |

When `poi.db` or `poi-rollups.db` exists under `$MAILWOMAN_DATA_ROOT/db/poi/`, the server discovers them automatically. Build `poi-rollups.db` locally with `mailwoman gazetteer build poi rollups`.

## Optional telecom tools (`--telecom`)

Pass `--telecom` (or `--all-tools`) in `args` to also register four US FCC broadband and filer tools:

| Tool                             | Purpose                                                                     | Local databases needed                                             |
| -------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `mailwoman_bdc_filing_landscape` | Reads a `bdc.db` filing census over census blocks or H3 cells               | `bdc.db`                                                           |
| `mailwoman_plausibility_check`   | Scores a claimed broadband-service assertion against filing and POI records | Optional `bdc.db` and `poi.db`. Gazetteer when geocoding `address` |
| `mailwoman_filer_lookup`         | Reads the FCC filer identity crosswalk from `filer.db`                      | `filer.db`                                                         |
| `mailwoman_filer_family`         | Reads corporate family membership from `filer.db`                           | `filer.db`                                                         |

## Example prompts

Once connected, agents answer spatial questions directly from your local databases:

- `"Find all Chinese restaurants in London"` — calls `mailwoman_poi_search` with area bounding-box pagination.
- `"Which cities in the UK have the most Chinese restaurants?"` — calls `mailwoman_poi_aggregate` grouped by locality with polygon containment provenance.
- `"Which European countries have the most Chinese restaurants per capita?"` — calls `mailwoman_poi_aggregate` using Who's On First population denominators and coverage diagnostics.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` — calls `mailwoman_places_in_bbox` with polygon or bounding-box coverage shares.

See the [MCP guide](https://mailwoman.post/guides/use-mcp) and [POI aggregation guide](https://mailwoman.post/guides/aggregate-pois) for full tool schemas.

## License

Dual-licensed under `AGPL-3.0-only OR LicenseRef-Commercial`. Commercial licensing waives AGPL source-sharing obligations — see [mailwoman.post/license](https://mailwoman.post/license).
