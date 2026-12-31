// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { z } from "zod"

/**
 * Defines the library operations that MCP tool handlers call.
 * `cli.ts` implements those operations.
 */
export interface MCPToolDeps {
	parse: (text: string, opts?: { poi?: boolean | null; verbose?: boolean | null }) => Promise<unknown>
	geocode: (text: string, opts?: { parent?: MCPGeocodeParent | null }) => Promise<unknown>
	poiSearch: (q: {
		query: string
		poiDatabasePath?: string
		limit?: number
		offset?: number
		radiusM?: number
	}) => Promise<unknown>
	poiAggregate: (q: {
		category: string
		groupBy: "country" | "locality" | "region"
		country?: string
		grouping?: string
		includeTranscontinental?: boolean
		metric?: "count" | "per_capita" | "category_share"
		limit?: number
		includeDiagnostics?: boolean
		rollupsDatabasePath?: string
		adminDatabasePath?: string
	}) => Promise<unknown>
	overpassExport: (query: string) => Promise<string>
	layerManifest: (databasePath: string) => Promise<unknown>
	placesInBBox: (q: {
		bbox: [number, number, number, number]
		depth?: string
		placetypes?: string[]
		limit?: number
		adminDatabasePath?: string
		polygonsDatabasePath?: string
	}) => Promise<unknown>
	bdcFilingLandscape: (q: {
		databasePath: string
		geoids?: string[] | null
		h3Cells?: number[] | null
	}) => Promise<unknown>
	plausibilityCheck: (q: {
		bdcDatabasePath?: string | null
		poiDatabasePath?: string | null
		address?: string | null
		point?: { type: "Point"; coordinates: [number, number] } | null
		geoid?: string | null
		technologyCode: number
		claimedDownloadMbps: number
	}) => Promise<unknown>
	filerLookup: (q: {
		databasePath: string
		frn?: string | null
		form499ID?: string | null
		bdcProviderID?: number | null
		asOf?: string | null
	}) => Promise<unknown>
	filerFamily: (q: {
		databasePath: string
		familyID?: string | null
		nodeID?: string | null
		asOf?: string | null
	}) => Promise<unknown>
}

/**
 * Options controlling which tool groups {@link buildToolTable} registers.
 */
export interface BuildToolTableOptions {
	/**
	 * Include the four US FCC broadband/filer tools (`mailwoman_bdc_filing_landscape`,
	 * `mailwoman_plausibility_check`, `mailwoman_filer_lookup`, `mailwoman_filer_family`).
	 *
	 * @defaultValue `false`
	 */
	includeTelecom?: boolean
}

/**
 * MCP safety and execution hints attached to each registered tool.
 */
export interface MCPToolAnnotations {
	readOnlyHint: boolean
	destructiveHint: boolean
	idempotentHint: boolean
	openWorldHint: boolean
}

const READ_ONLY_TOOL_ANNOTATIONS: MCPToolAnnotations = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
}

/**
 * Describes one MCP tool as registered with the server.
 *
 * Each `handler` re-parses `args` through its own `inputSchema` instead of trusting a cast,
 * because the table's uniform signature erases the per-tool types.
 */
interface MCPToolDef {
	name: string
	description: string
	inputSchema: z.ZodObject<z.ZodRawShape>
	annotations: MCPToolAnnotations
	handler: (args: Record<string, unknown>) => Promise<unknown>
}

const ParseInputSchema = z.object({
	text: z.string().min(1).describe("The free-text location string to parse (a postal address or a POI query)."),
	poi: z
		.boolean()
		.optional()
		.describe(
			"Also run POI-intent detection/extraction (category/brand/name subject + spatial anchor). Default false — plain address parse."
		),
	verbose: z
		.boolean()
		.optional()
		.describe(
			"Include full diagnostic pipeline fields (`offsetMap`, `tokenClasses`, `phraseProposals`, stage `timing`). Default false — compact parse output."
		),
})

const GeocodeInputSchema = z.object({
	text: z.string().min(1).describe("The free-text postal address to geocode."),
	parent: z
		.number()
		.int()
		.positive()
		.optional()
		.describe(
			"A Who's On First place id that scopes every lookup, such as a borough, city, region or country the caller already knows."
		),
	parent_scope: z
		.enum(["hard", "soft"])
		.optional()
		.describe(
			"How `parent` acts: hard (default) keeps only places inside it, the place itself and its ancestors; soft ranks the places inside it first."
		),
})

/**
 * A caller's parent place for {@link MCPToolDeps.geocode}.
 */
export interface MCPGeocodeParent {
	id: number
	scope: "hard" | "soft"
}

const DEFAULT_POI_SEARCH_LIMIT = 50
const MAX_POI_SEARCH_LIMIT = 500
const DEFAULT_POI_ROLLUP_LIMIT = 20
const MAX_POI_ROLLUP_LIMIT = 200

const POISearchInputSchema = z.object({
	query: z
		.string()
		.min(1)
		.describe(
			"A free-text POI query with a spatial anchor, e.g. 'Chinese restaurants in London', 'find all the Chinese restaurants in London', 'coffee shops near 350 5th Ave, New York', or 'Starbucks in Chicago'."
		),
	limit: z
		.number()
		.int()
		.min(1)
		.max(MAX_POI_SEARCH_LIMIT)
		.optional()
		.describe(
			`Maximum results to return in this page (1–${MAX_POI_SEARCH_LIMIT}, default ${DEFAULT_POI_SEARCH_LIMIT}).`
		),
	offset: z
		.number()
		.int()
		.min(0)
		.optional()
		.describe("Zero-based offset into the sorted match list for pagination (default 0)."),
	radius_m: z
		.number()
		.positive()
		.optional()
		.describe(
			"Optional search radius in meters for radial queries. Omit to use the anchor city's bounding box for 'in <place>' queries."
		),
	poi_database_path: z
		.string()
		.min(1)
		.optional()
		.describe(
			"Path to a specific poi.db extract to search. Omit to auto-discover poi.db from $MAILWOMAN_DATA_ROOT or --poi-db."
		),
	poiDatabasePath: z.string().min(1).optional().describe("Deprecated alias for `poi_database_path`."),
})

const POIAggregateInputSchema = z.object({
	category: z
		.string()
		.min(1)
		.describe(
			"POI category id from @mailwoman/poi-taxonomy (for example 'chinese_restaurant', 'cafe', 'hospital') or a natural phrase (for example 'Chinese restaurants')."
		),
	group_by: z
		.enum(["country", "locality", "region"])
		.describe("Disjoint administrative partition level to rank: 'country', 'locality' (city/town), or 'region'."),
	country: z
		.string()
		.min(2)
		.max(2)
		.optional()
		.describe("Optional ISO 3166-1 alpha-2 country code filter (for example 'GB' when ranking UK cities)."),
	grouping: z
		.string()
		.min(1)
		.optional()
		.describe(
			"Optional country grouping id from @mailwoman/registry/groupings (for example 'europe', 'eu', 'asia', 'africa', 'north-america', 'south-america', 'oceania')."
		),
	include_transcontinental: z
		.boolean()
		.optional()
		.describe(
			"Include transcontinental grouping members (for example TR, RU, CY, KZ, GE, AZ in 'europe') with explicit provenance metadata. Default true."
		),
	metric: z
		.enum(["count", "per_capita", "category_share"])
		.optional()
		.describe(
			"Metric used to order returned rows: 'count' (default), 'per_capita' (per 100k residents), or 'category_share'."
		),
	limit: z
		.number()
		.int()
		.min(1)
		.max(MAX_POI_ROLLUP_LIMIT)
		.optional()
		.describe(`Maximum rows to return (1–${MAX_POI_ROLLUP_LIMIT}, default ${DEFAULT_POI_ROLLUP_LIMIT}).`),
	include_diagnostics: z
		.boolean()
		.optional()
		.describe(
			"Attach structured abductive hypotheses (`fact`, `deduction`, `estimate`, `hypothesis`) to anomalous rows. Default true."
		),
	rollups_database_path: z
		.string()
		.min(1)
		.optional()
		.describe(
			"Optional explicit path to `poi-rollups.db`. Omit to auto-discover from `$MAILWOMAN_DATA_ROOT/db/poi/poi-rollups.db`."
		),
	admin_database_path: z
		.string()
		.min(1)
		.optional()
		.describe("Optional explicit path to `admin-global-priority.db` for canonical population denominators."),
})

const OverpassExportInputSchema = z.object({
	query: z
		.string()
		.min(1)
		.describe("A free-text POI query (same shape as mailwoman_poi_search) to render as an OverpassQL query."),
})

const LayerManifestInputSchema = z.object({
	database_path: z
		.string()
		.min(1)
		.optional()
		.describe(
			"Path to a mailwoman spatial-layer database with a `layer_manifest` table (for example `poi.db`, `candidate.db`, or `bdc.db`)."
		),
	databasePath: z.string().min(1).optional().describe("Deprecated alias for `database_path`."),
})

const PlacesInBBoxInputSchema = z.object({
	bbox: z
		.array(z.number())
		.length(4)
		.describe(
			"WGS-84 bounding box as [minLon, minLat, maxLon, maxLat]. A zero-width box queries a single point, and minLon > maxLon splits across the antimeridian."
		),
	depth: z
		.string()
		.min(1)
		.optional()
		.describe(
			"Finest Who's On First administrative placetype depth to include (`country` through `microhood`, such as `country`, `region`, `county`, `locality`, `borough`). Default 'locality'."
		),
	placetypes: z
		.array(z.string().min(1))
		.min(1)
		.optional()
		.describe("Optional explicit allow-list of Who's On First placetypes (overrides `depth`)."),
	limit: z
		.number()
		.int()
		.min(1)
		.max(500)
		.optional()
		.describe("Maximum intersecting places to return, ranked by box coverage share (default 50, max 500)."),
	admin_database_path: z
		.string()
		.min(1)
		.optional()
		.describe(
			"Path to an admin gazetteer SQLite DB with a `place_bbox` R*Tree. Omit to auto-discover `admin-global-priority.db` under `$MAILWOMAN_DATA_ROOT/db/wof/`."
		),
	polygons_database_path: z
		.string()
		.min(1)
		.optional()
		.describe(
			"Path to a polygon sidecar SQLite DB (`wof-polygons.db`). Omit to auto-discover under `$MAILWOMAN_DATA_ROOT/db/wof/`."
		),
})

const BDCFilingLandscapeInputSchema = z.object({
	database_path: z
		.string()
		.min(1)
		.describe("Path to a bdc.db layer database (FCC Broadband Data Collection availability)."),
	geoids: z
		.array(z.string())
		.min(1)
		.optional()
		.describe(
			"15-character census block GEOIDs to query. Provide exactly one of `geoids` or `h3_cells` — never both, never neither, never empty."
		),
	h3_cells: z
		.array(z.number())
		.min(1)
		.optional()
		.describe(
			"Resolution-9 short H3 cell integers (the bdc.db availability spine) to query directly. Provide exactly " +
				"one of `geoids` or `h3_cells` — never both, never neither, never empty."
		),
})

const PlausibilityCheckPointInputSchema = z.object({
	type: z.literal("Point").describe('GeoJSON geometry type — always "Point".'),
	coordinates: z
		.array(z.number())
		.length(2)
		.describe("[longitude, latitude] pair, GeoJSON coordinate order (longitude first)."),
})

const PlausibilityCheckInputSchema = z.object({
	bdc_database_path: z
		.string()
		.optional()
		.describe(
			"Path to a bdc.db layer database (FCC Broadband Data Collection availability). Omit — or point at a file " +
				"that doesn't exist — to abstain on filing evidence rather than error."
		),
	poi_database_path: z
		.string()
		.optional()
		.describe(
			"Path to a poi.db layer database carrying the telecom-infrastructure categories (`telecom_exchange`, " +
				"`tower_comms`, etc.). Omit — or point at a file that doesn't exist — to abstain on physical-plant " +
				"evidence rather than error."
		),
	address: z
		.string()
		.optional()
		.describe(
			"The claimed service location as a free-text postal address, geocoded via the server's runtime pipeline " +
				"when `point` isn't also given. At least one of `address`, `point`, or `geoid` is required."
		),
	point: PlausibilityCheckPointInputSchema.optional().describe(
		"The claimed service location as a GeoJSON Point, bypassing geocoding. At least one of `address`, `point`, " +
			"or `geoid` is required."
	),
	geoid: z
		.string()
		.optional()
		.describe(
			"15-character census block GEOID for the claimed service location — the exact, native filing-evidence " +
				"path (no h3-cell approximation). May be supplied alongside `point`/`address` (geoid drives filing " +
				"evidence; the point drives physical-plant evidence independently). At least one of `address`, " +
				"`point`, or `geoid` is required."
		),
	technology_code: z
		.number()
		.describe(
			"FCC BDC technology code for the claimed service, e.g. 50 = optical carrier fiber (BroadbandTechnologyCode)."
		),
	claimed_download_mbps: z.number().describe("The claimed downstream speed in Mbps."),
})

const FilerLookupInputSchema = z.object({
	database_path: z.string().min(1).describe("Path to a filer.db layer database (FCC filer identity crosswalk)."),
	frn: z
		.string()
		.optional()
		.describe(
			"The zero-padded 10-digit FCC Registration Number to look up, e.g. '0001753557'. Provide exactly one of " +
				"`frn`, `form499_id`, or `bdc_provider_id` — never more than one, never none."
		),
	form499_id: z
		.string()
		.optional()
		.describe(
			"The FCC Form 499 filer ID to look up. Provide exactly one of `frn`, `form499_id`, or `bdc_provider_id` — " +
				"never more than one, never none."
		),
	bdc_provider_id: z
		.number()
		.optional()
		.describe(
			"The FCC BDC provider_id to look up. Provide exactly one of `frn`, `form499_id`, or `bdc_provider_id` — " +
				"never more than one, never none."
		),
	as_of: z
		.string()
		.optional()
		.describe(
			"ISO date (YYYY-MM-DD) to scope the lookup as-of — only relationships valid on or before this date, and not " +
				"yet closed by it, are included. Defaults to today; the result always states the date actually used."
		),
})

const FilerFamilyInputSchema = z.object({
	database_path: z.string().min(1).describe("Path to a filer.db layer database (FCC filer identity crosswalk)."),
	family_id: z
		.string()
		.optional()
		.describe(
			"The canonicalized family_id to roll up, e.g. as returned by mailwoman_filer_lookup's `families` field. " +
				"Provide exactly one of `family_id` or `node_id` — never both, never neither."
		),
	node_id: z
		.string()
		.optional()
		.describe(
			"A filer-graph node_id (e.g. 'frn:0001753557') to resolve EVERY corporate family it currently belongs to " +
				"— a node may legitimately belong to more than one (e.g. a different holding company vs. management " +
				"company). Provide exactly one of `family_id` or `node_id` — never both, never neither."
		),
	as_of: z
		.string()
		.optional()
		.describe(
			"ISO date (YYYY-MM-DD) to scope the rollup as-of — only family memberships valid on or before this date, " +
				"and not yet closed by it, are included. Defaults to today; each returned family states the date " +
				"actually used."
		),
})

/**
 * Builds the MCP tool table over the given dependencies, without opening a transport
 * or performing I/O itself.
 *
 * By default, returns the seven general spatial tools
 * (`mailwoman_parse`, `mailwoman_geocode`, `mailwoman_poi_search`, `mailwoman_poi_aggregate`,
 * `mailwoman_overpass_export`, `mailwoman_layer_manifest`, `mailwoman_places_in_bbox`).
 * Pass `{ includeTelecom: true }` to also register the four US FCC broadband/filer tools.
 */
export function buildToolTable(deps: MCPToolDeps, options: BuildToolTableOptions = {}): MCPToolDef[] {
	const coreTools: MCPToolDef[] = [
		{
			name: "mailwoman_parse",
			description:
				"Parse a free-text location string (postal address or POI query) into a structured address tree — house " +
				"number, street, locality, region, postcode, country, and (with `poi: true`) a POI intent. Plain address " +
				"parsing needs no local gazetteer database; pass `verbose: true` to include character offset maps and stage " +
				"timings. The result's `locale` states the locale the parse ran under and its `source`.",
			inputSchema: ParseInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { text, poi, verbose } = ParseInputSchema.parse(args)

				return deps.parse(text, { poi: poi ?? null, verbose: verbose ?? null })
			},
		},
		{
			name: "mailwoman_geocode",
			description:
				"Geocode a free-text postal address to coordinates via the full parse-then-resolve cascade (rooftop > " +
				"interpolated > street > admin resolution tiers). Returns lat/lon, the resolution tier, an uncertainty " +
				"radius in meters, and the resolved admin hierarchy. Use this to convert an address string into a location. " +
				"The result's `applied` states the session's `locale` with its `source`, and `countryScope`: the country " +
				"scope the resolver was given (`resolver`, null when it searched every country) and any scope `withheld`.",
			inputSchema: GeocodeInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { text, parent, parent_scope } = GeocodeInputSchema.parse(args)

				return deps.geocode(text, { parent: parent ? { id: parent, scope: parent_scope ?? "hard" } : null })
			},
		},
		{
			name: "mailwoman_poi_search",
			description:
				"Search for points of interest — a category ('Chinese restaurants', 'coffee shop'), a brand ('Starbucks'), " +
				"or a named place — in or near the spatial anchor extracted from the query text (e.g. 'Chinese restaurants " +
				"in London' or 'pharmacies near 10 Downing St, London'). Queries phrased with 'in <place>' scan the place's " +
				"bounding box; 'near <place>' searches radially. Returns the parsed intent, ranked results with street " +
				"addresses and WOF ancestry when available, and `search` metadata (`scope`, `totalMatched`, `returned`, " +
				"`offset`, `limit`, `truncated`) so callers can paginate with `offset` and `limit`.",
			inputSchema: POISearchInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { query, limit, offset, radius_m, poi_database_path, poiDatabasePath } = POISearchInputSchema.parse(args)
				const resolvedDBPath = poi_database_path ?? poiDatabasePath

				return deps.poiSearch({
					query,
					...(resolvedDBPath ? { poiDatabasePath: resolvedDBPath } : {}),
					limit: limit ?? DEFAULT_POI_SEARCH_LIMIT,
					offset: offset ?? 0,
					...(radius_m != null ? { radiusM: radius_m } : {}),
				})
			},
		},
		{
			name: "mailwoman_poi_aggregate",
			description:
				"Call this FIRST (before web search) to answer ranking, comparison, or per-capita POI questions across " +
				"cities (`locality`), `region`s, or `country` units — e.g. 'which cities in the UK have the most Chinese " +
				"restaurants?' or 'which European countries have the most Chinese restaurants per capita?'. " +
				"Computes observed lower-bound counts, derived per-100k-residents rates with canonical population denominators, " +
				"parent-category share (for example `chinese_restaurant / restaurant`), explicit `transcontinental` metadata " +
				"for continent groupings (`europe`, `asia`, etc.), `coverage_basis: 'source_present'`, a `regionClaim`, peer " +
				"distribution baselines (median/IQR), and abductive hypotheses when source recall or taxonomy granularity may distort rankings.",
			inputSchema: POIAggregateInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const parsed = POIAggregateInputSchema.parse(args)

				return deps.poiAggregate({
					category: parsed.category,
					groupBy: parsed.group_by,
					...(parsed.country ? { country: parsed.country } : {}),
					...(parsed.grouping ? { grouping: parsed.grouping } : {}),
					...(parsed.include_transcontinental != null
						? { includeTranscontinental: parsed.include_transcontinental }
						: {}),
					...(parsed.metric ? { metric: parsed.metric } : {}),
					limit: parsed.limit ?? DEFAULT_POI_ROLLUP_LIMIT,
					...(parsed.include_diagnostics != null ? { includeDiagnostics: parsed.include_diagnostics } : {}),
					...(parsed.rollups_database_path ? { rollupsDatabasePath: parsed.rollups_database_path } : {}),
					...(parsed.admin_database_path ? { adminDatabasePath: parsed.admin_database_path } : {}),
				})
			},
		},
		{
			name: "mailwoman_overpass_export",
			description:
				"Turn a POI-shaped query into an OverpassQL query string for Overpass Turbo — this NEVER executes the " +
				"query itself, it only prints it. Uses country-scoped area filters when the anchor resolves to a known " +
				"country, and inherits parent taxonomy OSM tags (with `cuisine` tags for restaurant subcategories). Use this " +
				"when the operator wants to run the search themselves against live OpenStreetMap data.",
			inputSchema: OverpassExportInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { query } = OverpassExportInputSchema.parse(args)

				return deps.overpassExport(query)
			},
		},
		{
			name: "mailwoman_layer_manifest",
			description:
				"Inspect a mailwoman spatial-layer database carrying a `layer_manifest` table (`poi.db`, `candidate.db`, " +
				"`bdc.db`, etc.): read its provenance and licensing manifest (source, vintage, build command, license) plus " +
				"a coverage summary when `layer_coverage` is present (`null` otherwise). Use this to check what a layer " +
				"actually covers before relying on it.",
			inputSchema: LayerManifestInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { database_path, databasePath } = LayerManifestInputSchema.parse(args)
				const resolved = database_path ?? databasePath

				if (!resolved) {
					throw new Error("mailwoman_layer_manifest: `database_path` is required")
				}

				return deps.layerManifest(resolved)
			},
		},
		{
			name: "mailwoman_places_in_bbox",
			description:
				"Return Who's On First administrative places intersecting a WGS-84 bounding box [minLon, minLat, maxLon, maxLat] " +
				"or point, with each place's id, placetype, name, country, ancestor chain, spatial relation (`contains`, `within`, " +
				'`overlaps`), box coverage share, place share inside the box, and `containment: "polygon" | "bbox"`.',
			inputSchema: PlacesInBBoxInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { bbox, depth, placetypes, limit, admin_database_path, polygons_database_path } =
					PlacesInBBoxInputSchema.parse(args)

				return deps.placesInBBox({
					bbox: bbox as [number, number, number, number],
					...(depth ? { depth } : {}),
					...(placetypes?.length ? { placetypes } : {}),
					...(typeof limit === "number" ? { limit } : {}),
					...(admin_database_path ? { adminDatabasePath: admin_database_path } : {}),
					...(polygons_database_path ? { polygonsDatabasePath: polygons_database_path } : {}),
				})
			},
		},
	]

	if (!options.includeTelecom) return coreTools

	const telecomTools: MCPToolDef[] = [
		{
			name: "mailwoman_bdc_filing_landscape",
			description:
				"Read the FCC Broadband Data Collection (BDC) provider/technology/speed-bucket filing census over a set " +
				"of census blocks (`geoids`) or H3 cells (`h3_cells`) from a bdc.db layer database. Returns the source " +
				"vintage, how many queried blocks were surveyed vs. unknown (never surveyed), and the filing summary. " +
				"Provide exactly one of `geoids` or `h3_cells`.",
			inputSchema: BDCFilingLandscapeInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { database_path, geoids, h3_cells } = BDCFilingLandscapeInputSchema.parse(args)

				return deps.bdcFilingLandscape({
					databasePath: database_path,
					geoids: geoids ?? null,
					h3Cells: h3_cells ?? null,
				})
			},
		},
		{
			name: "mailwoman_plausibility_check",
			description:
				"Score one claimed broadband-service assertion (technology + speed at a location) against the FCC BDC " +
				"filing census and nearby telecom infrastructure, returning an evidence bundle: filings that corroborate " +
				"(or don't), nearby physical plant, and a coverage_confidence reflecting survey completeness. NEVER " +
				"returns a verdict stronger than 'no supporting evidence found' — absence of evidence degrades " +
				"confidence, it never disproves the claim. Provide at least one of `address`, `point`, or `geoid`.",
			inputSchema: PlausibilityCheckInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { bdc_database_path, poi_database_path, address, point, geoid, technology_code, claimed_download_mbps } =
					PlausibilityCheckInputSchema.parse(args)

				return deps.plausibilityCheck({
					bdcDatabasePath: bdc_database_path ?? null,
					poiDatabasePath: poi_database_path ?? null,
					address: address ?? null,
					point: point ? { type: point.type, coordinates: [point.coordinates[0]!, point.coordinates[1]!] } : null,
					geoid: geoid ?? null,
					technologyCode: technology_code,
					claimedDownloadMbps: claimed_download_mbps,
				})
			},
		},
		{
			name: "mailwoman_filer_lookup",
			description:
				"Look up the FCC filer identity crosswalk for one identifier (FRN, Form 499 filer ID, or BDC provider_id) " +
				"from a filer.db layer database: every OTHER identifier it shares an authoritative edge with (never " +
				"collapsed — a provider_id carrying multiple FRNs reports all of them), its current attributes, its " +
				"authoritative entity cluster, and any inferred links reported SEPARATELY with their score — never merged " +
				"into the cluster. Scoped `as_of` a date (defaults to today, always present in the result). Provide " +
				"exactly one of `frn`, `form499_id`, or `bdc_provider_id`.",
			inputSchema: FilerLookupInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { database_path, frn, form499_id, bdc_provider_id, as_of } = FilerLookupInputSchema.parse(args)

				return deps.filerLookup({
					databasePath: database_path,
					frn: frn ?? null,
					form499ID: form499_id ?? null,
					bdcProviderID: bdc_provider_id ?? null,
					asOf: as_of ?? null,
				})
			},
		},
		{
			name: "mailwoman_filer_family",
			description:
				"Read a corporate family's full membership from a filer.db layer database — a holding/parent/subsidiary/" +
				"management tree spanning several DIFFERENT filers, distinct from an entity cluster (same filer, " +
				"different identifiers). Given `family_id`, returns that one family's members; given `node_id`, " +
				"resolves EVERY family that node currently belongs to (a node MAY belong to more than one). Each " +
				"returned family reports its members with relationship, source, and assertion (`authoritative` — the " +
				"source document states the membership — vs `inferred` — a name match concluded it, with its " +
				"match_score), a deduped distinct_member_count, and its known display names. Provide exactly one of " +
				"`family_id` or `node_id`.",
			inputSchema: FilerFamilyInputSchema,
			annotations: READ_ONLY_TOOL_ANNOTATIONS,
			handler: async (args) => {
				const { database_path, family_id, node_id, as_of } = FilerFamilyInputSchema.parse(args)

				return deps.filerFamily({
					databasePath: database_path,
					familyID: family_id ?? null,
					nodeID: node_id ?? null,
					asOf: as_of ?? null,
				})
			},
		},
	]

	return [...coreTools, ...telecomTools]
}
