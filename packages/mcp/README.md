# @mailwoman/mcp

An **MCP server** exposes [Mailwoman](https://mailwoman.post)'s parse, geocode, POI search, OverpassQL export, and spatial-layer tools to agents over stdio. It has no HTTP endpoint. An MCP client launches it as a subprocess.

## Default tools

Every tool sets MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.

| Tool                        | What it does                                                                                             | Needs local databases                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `mailwoman_parse`           | Parses a free-text postal address (or POI query with `poi: true`)                                        | None for plain parse. Gazetteer when `poi: true`.                                           |
| `mailwoman_geocode`         | Runs the street-level geocode cascade                                                                    | Gazetteer (`candidate.db` or WOF extracts)                                                  |
| `mailwoman_places_in_bbox`  | Lists administrative places intersecting a WGS-84 bounding box with polygon or bbox containment          | `admin-global-priority.db` (plus optional `wof-polygons*.db`)                               |
| `mailwoman_poi_search`      | Extracts POI intent and searches `poi.db` with area bounding-box or radial pagination                    | Gazetteer + `poi.db` (auto-discovered from `$MAILWOMAN_DATA_ROOT`)                          |
| `mailwoman_poi_aggregate`   | Ranks cities, regions, or countries by observed POI count, per-capita rate, and epistemic category share | `poi-rollups.db` + `admin-global-priority.db` (auto-discovered from `$MAILWOMAN_DATA_ROOT`) |
| `mailwoman_overpass_export` | Renders a POI query as country-scoped OverpassQL (prints the query, never runs it)                       | Gazetteer for anchor resolution                                                             |
| `mailwoman_layer_manifest`  | Reads a spatial-layer database's provenance manifest and optional coverage summary                       | Path to the `.db` file                                                                      |

## Optional telecom tools (`--telecom`)

Pass `--telecom` (or `--all-tools`) to also register the four US FCC broadband and filer tools:

| Tool                             | What it does                                                                   | Needs local databases                                           |
| -------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `mailwoman_bdc_filing_landscape` | Reads a `bdc.db` layer's filing census over census blocks or H3 cells          | `bdc.db`                                                        |
| `mailwoman_plausibility_check`   | Scores one claimed broadband-service assertion against filing and POI evidence | Optional `bdc.db`/`poi.db`. Gazetteer when geocoding `address`. |
| `mailwoman_filer_lookup`         | Reads the FCC filer identity crosswalk from a `filer.db` layer                 | `filer.db`                                                      |
| `mailwoman_filer_family`         | Reads a corporate family's membership from a `filer.db` layer                  | `filer.db`                                                      |

The server loads weights and opens databases lazily when a tool call first needs them. When `poi.db` exists under `$MAILWOMAN_DATA_ROOT/db/poi/poi.db` (or in the active data selection), `mailwoman_poi_search` discovers it automatically without `--poi-db`. When `poi-rollups.db` exists under `$MAILWOMAN_DATA_ROOT/db/poi/poi-rollups.db`, `mailwoman_poi_aggregate` discovers it automatically without `--poi-rollups-db`. Build `poi-rollups.db` from a local `poi.db` with `mailwoman gazetteer build poi rollups`.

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

Pass `"--poi-db", "/path/to/poi.db"` or `"--poi-rollups-db", "/path/to/poi-rollups.db"` in `args` to override the auto-discovered POI databases, or `"--telecom"` to enable the four FCC telecom tools. Run `mailwoman-mcp --help` or `mailwoman-mcp --version` to check flags and version.

## Example prompts

Once registered with Codex CLI, Claude Code, or another MCP client, the server answers prompts like these directly from local databases:

- `"find all the Chinese restaurants in London"` routes to `mailwoman_poi_search` with area bounding-box pagination.
- `"which cities in the uk have the most Chinese restaurants?"` routes to `mailwoman_poi_aggregate` (`group_by: "locality"`, `country: "GB"`), returning observed lower-bound counts, polygon containment provenance, and restaurant category share.
- `"Which European countries have the most Chinese restaurants? How many Chinese restaurants are there per capita?"` routes to `mailwoman_poi_aggregate` (`group_by: "country"`, `grouping: "europe"`, `metric: "count"` / `"per_capita"`), returning canonical Who's On First population denominators, explicit transcontinental metadata, `source_present` caveats, and abductive coverage hypotheses.
- `"Which administrative places intersect -0.2, 51.45, 0.05, 51.55?"` routes to `mailwoman_places_in_bbox`, returning ranked places with polygon or bounding-box coverage shares.

See the [MCP guide](https://mailwoman.post/docs/guides/use-mcp), [POI aggregation guide](https://mailwoman.post/docs/guides/aggregate-pois), and [bounding-box places guide](https://mailwoman.post/docs/guides/find-places-in-bbox) for setup and output schemas.
