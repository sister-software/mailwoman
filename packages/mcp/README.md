# @mailwoman/mcp

An **MCP server** exposes [Mailwoman](https://mailwoman.post)'s parse, geocode, POI search, OverpassQL export, and spatial-layer tools to agents over stdio. It has no HTTP endpoint. An MCP client launches it as a subprocess.

## Default tools

Every tool sets MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.

| Tool                        | What it does                                                                          | Needs local databases                                              |
| --------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `mailwoman_parse`           | Parses a free-text postal address (or POI query with `poi: true`)                     | None for plain parse. Gazetteer when `poi: true`.                  |
| `mailwoman_geocode`         | Runs the street-level geocode cascade                                                 | Gazetteer (`candidate.db` or WOF extracts)                         |
| `mailwoman_poi_search`      | Extracts POI intent and searches `poi.db` with area bounding-box or radial pagination | Gazetteer + `poi.db` (auto-discovered from `$MAILWOMAN_DATA_ROOT`) |
| `mailwoman_overpass_export` | Renders a POI query as country-scoped OverpassQL (prints the query, never runs it)    | Gazetteer for anchor resolution                                    |
| `mailwoman_layer_manifest`  | Reads a spatial-layer database's provenance manifest and optional coverage summary    | Path to the `.db` file                                             |

## Optional telecom tools (`--telecom`)

Pass `--telecom` (or `--all-tools`) to also register the four US FCC broadband and filer tools:

| Tool                             | What it does                                                                   | Needs local databases                                           |
| -------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | Reads a `bdc.db` layer's filing census over census blocks or H3 cells          | `bdc.db`                                                        |
| `mailwoman_plausibility_check`   | Scores one claimed broadband-service assertion against filing and POI evidence | Optional `bdc.db`/`poi.db`. Gazetteer when geocoding `address`. |
| `mailwoman_filer_lookup`         | Reads the FCC filer identity crosswalk from a `filer.db` layer                 | `filer.db`                                                      |
| `mailwoman_filer_family`         | Reads a corporate family's membership from a `filer.db` layer                  | `filer.db`                                                      |

The server loads weights and opens databases lazily when a tool call first needs them. When `poi.db` exists under `$MAILWOMAN_DATA_ROOT/db/poi/poi.db` (or in the active data selection), `mailwoman_poi_search` discovers it automatically without `--poi-db`.

## Configuration

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.mailwoman]
command = "npx"
args = ["mailwoman-mcp"]

[mcp_servers.mailwoman.env]
MAILWOMAN_DATA_ROOT = "/home/you/mailwoman-data"
```

### MCP clients using `mcpServers` JSON (Claude Code, Claude Desktop, Cursor)

```json
{
	"mcpServers": {
		"mailwoman": {
			"command": "npx",
			"args": ["mailwoman-mcp"],
			"env": { "MAILWOMAN_DATA_ROOT": "/home/you/mailwoman-data" }
		}
	}
}
```

Pass `"--poi-db", "/path/to/poi.db"` in `args` to override the auto-discovered `poi.db`, or `"--telecom"` to enable the four FCC telecom tools. Run `mailwoman-mcp --help` or `mailwoman-mcp --version` to check flags and version.
