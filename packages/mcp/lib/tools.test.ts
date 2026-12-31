// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This file tests `buildToolTable` against stub dependencies.
 *   It doesn't involve MCP transport or the server.
 *
 *   A CI job doesn't cover the wiring in `server.ts` and `cli.ts` because no stdio smoke run exists.
 *   `cli.ts` awaits a real stdio connection at top level, so this test cannot import it.
 *
 *   The `tsc -b` type check and manual verification cover that surface.
 *
 *   The extractable decision-6 layer guards have direct unit tests in `layer-guards.test.ts`.
 *   This file checks that every registered tool is present and schemas accept
 *   canonical examples and reject invalid ones.
 *
 *   It also checks that handlers route to the correct dependency with the correct arguments.
 */

import { describe, expect, it, vi } from "vitest"

import { buildToolTable, type MCPToolDeps } from "#tools"

function stubDeps(): MCPToolDeps {
	return {
		parse: vi.fn(async () => ({ tag: "parsed" })),
		geocode: vi.fn(async () => ({ tag: "geocoded" })),
		poiSearch: vi.fn(async () => ({ tag: "poi-searched" })),
		poiAggregate: vi.fn(async () => ({ tag: "poi-aggregated", rows: [] })),
		overpassExport: vi.fn(async () => '[out:json][timeout:25];\nnwr["amenity"="cafe"];\nout center;'),
		layerManifest: vi.fn(async () => ({ tag: "manifest" })),
		placesInBBox: vi.fn(async () => ({ bbox: [-0.6, 51, 0.4, 52], count: 1, places: [] })),
		// Mirrors the real `filingLandscape`'s own XOR throw (`bdc/sdk/filing-landscape.ts`)
		// so the dispatch tests below can exercise "the handler propagates a deps-level
		// rejection" without reaching for a real bdc.db.
		bdcFilingLandscape: vi.fn(async (query: { geoids?: string[] | null; h3Cells?: number[] | null }) => {
			if (query.geoids == null && query.h3Cells == null) {
				throw new Error("bdcFilingLandscape: exactly one of `geoids` or `h3Cells` is required")
			}

			return { vintage: "2024-06", surveyed_block_count: 1, unknown_block_count: 0, filings: [] }
		}),
		// Mirrors the real `plausibilityCheck`'s (`bdc/sdk/plausibility.ts`) own
		// graceful-abstain shape — decision 6 : an absent `bdcDatabasePath`/`poiDatabasePath`
		// degrades to a typed abstain evidence entry in the returned bundle, never a throw,
		// so the dispatch tests below can exercise "missing layer path → abstain-shaped result
		// rather than a throw" against a stub without reaching for a real bdc.db/poi.db.
		plausibilityCheck: vi.fn(
			async (query: {
				bdcDatabasePath?: string | null
				poiDatabasePath?: string | null
				address?: string | null
				point?: { type: "Point"; coordinates: [number, number] } | null
				geoid?: string | null
				technologyCode: number
				claimedDownloadMbps: number
			}) => {
				const evidence_found: Array<Record<string, unknown>> = []

				if (query.bdcDatabasePath == null) {
					evidence_found.push({ type: "abstain", reason: "requires_bdc_layer", layer: "bdc" })
				}

				if (query.poiDatabasePath == null) {
					evidence_found.push({ type: "abstain", reason: "requires_build_local_layer", layer: "poi" })
				}

				return {
					claim: {
						address: query.address,
						point: query.point,
						geoid: query.geoid,
						technologyCode: query.technologyCode,
						claimedDownloadMbps: query.claimedDownloadMbps,
					},
					evidence_found,
					coverage_confidence:
						query.bdcDatabasePath != null && query.poiDatabasePath != null ? "high" : "insufficient_survey_data",
					coverage_detail: {
						filing: query.bdcDatabasePath != null ? "covered" : "layer_missing",
						physical: query.poiDatabasePath != null ? "covered" : "layer_missing",
					},
					block_resolution: query.geoid != null ? "geoid" : "h3_cell_approximation",
					vintage: query.bdcDatabasePath != null ? "2024-06" : null,
				}
			}
		),
		// Mirrors the real `filerLookup`'s (`@mailwoman/filer/filer-lookup.ts`) own XOR throw
		// so the dispatch tests below can exercise "the handler propagates a deps-level
		// rejection" without reaching for a real filer.db.
		filerLookup: vi.fn(
			async (query: {
				databasePath: string
				frn?: string | null
				form499ID?: string | null
				bdcProviderID?: number | null
				asOf?: string | null
			}) => {
				const suppliedCount =
					(query.frn ? 1 : 0) + (query.form499ID ? 1 : 0) + (typeof query.bdcProviderID === "number" ? 1 : 0)

				if (suppliedCount !== 1) {
					throw new Error("filerLookup: exactly one of `frn`, `form499ID`, `bdcProviderID` is required")
				}

				return {
					node: { node_id: "frn:0001753557", identifier_type: "frn", identifier_value: "0001753557" },
					identifiers: [],
					attributes: {},
					cluster: null,
					inferred_links: [],
					as_of: query.asOf ?? "2026-07-31",
					vintage: "2026-Q1",
				}
			}
		),
		// Mirrors the real `familyRollup`'s (`@mailwoman/filer/family-rollup.ts`) own XOR throw
		// and its always-array return shape (never `null`, never a bare object) so the
		// dispatch tests below can exercise both without reaching for a real filer.db.
		filerFamily: vi.fn(
			async (query: {
				databasePath: string
				familyID?: string | null
				nodeID?: string | null
				asOf?: string | null
			}) => {
				const suppliedCount = (query.familyID ? 1 : 0) + (query.nodeID ? 1 : 0)

				if (suppliedCount !== 1) {
					throw new Error("familyRollup: exactly one of `familyID`, `nodeID` is required")
				}

				return [
					{
						family_id: query.familyID ?? "holding_company_name:acme-holdco",
						members: [
							{ node_id: "frn:0001753557", relationship: "holding_company", source: "form499" },
							{ node_id: "frn:0002222222", relationship: "holding_company", source: "form499" },
						],
						distinct_member_count: 2,
						display_names: ["Acme Holdco LLC"],
						as_of: query.asOf ?? "2026-07-31",
						vintage: "2026-Q1",
					},
				]
			}
		),
	}
}

function toolNamed(table: ReturnType<typeof buildToolTable>, name: string) {
	const tool = table.find((t) => t.name === name)

	if (!tool) throw new Error(`no tool named ${name}`)

	return tool
}

describe("buildToolTable", () => {
	it("registers the seven general spatial tools by default and all eleven with includeTelecom", () => {
		const defaultNames = buildToolTable(stubDeps()).map((t) => t.name)
		const allNames = buildToolTable(stubDeps(), { includeTelecom: true }).map((t) => t.name)

		expect(defaultNames).toEqual([
			"mailwoman_parse",
			"mailwoman_geocode",
			"mailwoman_poi_search",
			"mailwoman_poi_aggregate",
			"mailwoman_overpass_export",
			"mailwoman_layer_manifest",
			"mailwoman_places_in_bbox",
		])

		expect(allNames).toEqual([
			...defaultNames,
			"mailwoman_bdc_filing_landscape",
			"mailwoman_plausibility_check",
			"mailwoman_filer_lookup",
			"mailwoman_filer_family",
		])
	})

	it("every tool carries a non-empty description and read-only MCP annotations", () => {
		const table = buildToolTable(stubDeps(), { includeTelecom: true })

		for (const tool of table) {
			expect(tool.description.length).toBeGreaterThan(20)

			expect(tool.annotations).toEqual({
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			})
		}
	})

	describe("mailwoman_parse", () => {
		it("accepts a canonical example and rejects a missing text field", () => {
			const tool = toolNamed(buildToolTable(stubDeps()), "mailwoman_parse")

			expect(tool.inputSchema.safeParse({ text: "350 5th Ave, New York, NY 10118" }).success).toBe(true)
			expect(tool.inputSchema.safeParse({ text: "coffee near me", poi: true }).success).toBe(true)
			expect(tool.inputSchema.safeParse({}).success).toBe(false)
			expect(tool.inputSchema.safeParse({ text: "" }).success).toBe(false)
		})

		it("routes to deps.parse with poi and verbose flags threaded through", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_parse")

			await tool.handler({ text: "350 5th Ave", poi: true, verbose: true })
			expect(deps.parse).toHaveBeenCalledWith("350 5th Ave", { poi: true, verbose: true })
		})

		it("defaults poi and verbose to null when omitted", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_parse")

			await tool.handler({ text: "350 5th Ave" })
			expect(deps.parse).toHaveBeenCalledWith("350 5th Ave", { poi: null, verbose: null })
		})
	})

	describe("mailwoman_geocode", () => {
		it("accepts a canonical example and rejects an empty string", () => {
			const tool = toolNamed(buildToolTable(stubDeps()), "mailwoman_geocode")

			expect(tool.inputSchema.safeParse({ text: "350 5th Ave, New York, NY 10118" }).success).toBe(true)
			expect(tool.inputSchema.safeParse({ text: "" }).success).toBe(false)
			expect(tool.inputSchema.safeParse({}).success).toBe(false)
		})

		it("routes to deps.geocode", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_geocode")

			await tool.handler({ text: "350 5th Ave, New York, NY 10118" })
			expect(deps.geocode).toHaveBeenCalledWith("350 5th Ave, New York, NY 10118", { parent: null })
		})

		it("passes a parent place with its scope, hard by default", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_geocode")

			await tool.handler({ text: "Camden", parent: 101_750_367 })
			await tool.handler({ text: "Camden", parent: 101_750_367, parent_scope: "soft" })

			expect(deps.geocode).toHaveBeenNthCalledWith(1, "Camden", { parent: { id: 101_750_367, scope: "hard" } })
			expect(deps.geocode).toHaveBeenNthCalledWith(2, "Camden", { parent: { id: 101_750_367, scope: "soft" } })
		})
	})

	describe("mailwoman_poi_search", () => {
		it("accepts a canonical example (with and without poiDatabasePath) and rejects a missing query", () => {
			const tool = toolNamed(buildToolTable(stubDeps()), "mailwoman_poi_search")

			expect(tool.inputSchema.safeParse({ query: "coffee near 350 5th Ave, New York" }).success).toBe(true)

			expect(
				tool.inputSchema.safeParse({ query: "coffee near 350 5th Ave, New York", poiDatabasePath: "/tmp/poi.db" })
					.success
			).toBe(true)

			expect(tool.inputSchema.safeParse({}).success).toBe(false)
			expect(tool.inputSchema.safeParse({ query: "" }).success).toBe(false)
		})

		it("routes to deps.poiSearch with pagination defaults, radius_m, and snake_case/camelCase db paths", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_poi_search")

			await tool.handler({ query: "coffee near 350 5th Ave", poiDatabasePath: "/tmp/poi.db" })

			expect(deps.poiSearch).toHaveBeenNthCalledWith(1, {
				query: "coffee near 350 5th Ave",
				poiDatabasePath: "/tmp/poi.db",
				limit: 50,
				offset: 0,
			})

			await tool.handler({
				query: "Chinese restaurants in London",
				limit: 100,
				offset: 50,
				radius_m: 3000,
				poi_database_path: "/data/poi.db",
			})

			expect(deps.poiSearch).toHaveBeenNthCalledWith(2, {
				query: "Chinese restaurants in London",
				poiDatabasePath: "/data/poi.db",
				limit: 100,
				offset: 50,
				radiusM: 3000,
			})
		})
	})

	describe("mailwoman_overpass_export", () => {
		it("accepts a canonical example and rejects a missing query", () => {
			const tool = toolNamed(buildToolTable(stubDeps()), "mailwoman_overpass_export")

			expect(tool.inputSchema.safeParse({ query: "cafes in Paris" }).success).toBe(true)
			expect(tool.inputSchema.safeParse({}).success).toBe(false)
			expect(tool.inputSchema.safeParse({ query: "" }).success).toBe(false)
		})

		it("routes to deps.overpassExport and returns its raw string", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_overpass_export")

			const result = await tool.handler({ query: "cafes in Paris" })
			expect(deps.overpassExport).toHaveBeenCalledWith("cafes in Paris")
			expect(result).toBe('[out:json][timeout:25];\nnwr["amenity"="cafe"];\nout center;')
		})
	})

	describe("mailwoman_layer_manifest", () => {
		it("accepts database_path and legacy databasePath and rejects missing paths", async () => {
			const tool = toolNamed(buildToolTable(stubDeps()), "mailwoman_layer_manifest")

			expect(tool.inputSchema.safeParse({ database_path: "/data/poi.db" }).success).toBe(true)
			expect(tool.inputSchema.safeParse({ databasePath: "/data/poi.db" }).success).toBe(true)
			expect(tool.inputSchema.safeParse({ database_path: "" }).success).toBe(false)
			expect(tool.inputSchema.safeParse({ databasePath: "" }).success).toBe(false)
			await expect(tool.handler({})).rejects.toThrow(/database_path/)
		})

		it("routes to deps.layerManifest from either database_path or databasePath", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_layer_manifest")

			await tool.handler({ database_path: "/data/poi.db" })
			await tool.handler({ databasePath: "/data/candidate.db" })
			expect(deps.layerManifest).toHaveBeenNthCalledWith(1, "/data/poi.db")
			expect(deps.layerManifest).toHaveBeenNthCalledWith(2, "/data/candidate.db")
		})
	})

	describe("mailwoman_places_in_bbox", () => {
		it("validates bbox length and routes optional depth, placetypes, limit, and database paths", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_places_in_bbox")

			expect(tool.annotations).toEqual({
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			})

			expect(tool.inputSchema.safeParse({ bbox: [-0.6, 51, 0.4, 52] }).success).toBe(true)
			expect(tool.inputSchema.safeParse({ bbox: [-0.6, 51, 0.4] }).success).toBe(false)
			expect(tool.inputSchema.safeParse({ bbox: [-0.6, 51, 0.4, 52], limit: 0 }).success).toBe(false)

			await tool.handler({
				bbox: [-0.6, 51, 0.4, 52],
				depth: "locality",
				limit: 10,
				admin_database_path: "/data/admin.db",
				polygons_database_path: "/data/polygons.db",
			})

			expect(deps.placesInBBox).toHaveBeenCalledWith({
				bbox: [-0.6, 51, 0.4, 52],
				depth: "locality",
				limit: 10,
				adminDatabasePath: "/data/admin.db",
				polygonsDatabasePath: "/data/polygons.db",
			})
		})
	})

	describe("mailwoman_bdc_filing_landscape", () => {
		it("accepts a canonical geoids example and a canonical h3_cells example", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_bdc_filing_landscape")

			expect(tool.inputSchema.safeParse({ database_path: "/data/bdc.db", geoids: ["060750101001000"] }).success).toBe(
				true
			)

			expect(
				tool.inputSchema.safeParse({ database_path: "/data/bdc.db", h3_cells: [140_737_488_355_328] }).success
			).toBe(true)

			expect(tool.inputSchema.safeParse({ geoids: ["060750101001000"] }).success).toBe(false)
		})

		it("rejects an empty geoids array and an empty h3_cells array", () => {
			// `[]` passes a bare `.optional()` array schema (it's still a valid, present array)
			// and would otherwise reach `filingLandscape` as a query that answers with
			// a vacuous all-zero landscape instead of erroring.
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_bdc_filing_landscape")

			expect(tool.inputSchema.safeParse({ database_path: "/data/bdc.db", geoids: [] }).success).toBe(false)
			expect(tool.inputSchema.safeParse({ database_path: "/data/bdc.db", h3_cells: [] }).success).toBe(false)
		})

		it("routes to deps.bdcFilingLandscape with the parsed database path and geoids, and returns its result verbatim", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps, { includeTelecom: true }), "mailwoman_bdc_filing_landscape")

			const result = await tool.handler({ database_path: "/data/bdc.db", geoids: ["060750101001000"] })

			expect(deps.bdcFilingLandscape).toHaveBeenCalledWith({
				databasePath: "/data/bdc.db",
				geoids: ["060750101001000"],
				h3Cells: null,
			})

			expect(result).toBe(await vi.mocked(deps.bdcFilingLandscape).mock.results[0]?.value)
		})

		it("routes to deps.bdcFilingLandscape with the parsed database path and h3Cells", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps, { includeTelecom: true }), "mailwoman_bdc_filing_landscape")

			await tool.handler({ database_path: "/data/bdc.db", h3_cells: [140_737_488_355_328] })

			expect(deps.bdcFilingLandscape).toHaveBeenCalledWith({
				databasePath: "/data/bdc.db",
				geoids: null,
				h3Cells: [140_737_488_355_328],
			})
		})
	})

	describe("mailwoman_plausibility_check", () => {
		it("accepts a canonical geoid claim, a point claim, and an address claim", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_plausibility_check")

			expect(
				tool.inputSchema.safeParse({
					geoid: "170010001001001",
					technology_code: 50,
					claimed_download_mbps: 100,
				}).success
			).toBe(true)

			expect(
				tool.inputSchema.safeParse({
					point: { type: "Point", coordinates: [-89.6501, 39.7817] },
					technology_code: 50,
					claimed_download_mbps: 100,
				}).success
			).toBe(true)

			expect(
				tool.inputSchema.safeParse({
					address: "350 5th Ave, New York, NY 10118",
					technology_code: 40,
					claimed_download_mbps: 25,
				}).success
			).toBe(true)
		})

		it("accepts optional bdc_database_path and poi_database_path", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_plausibility_check")

			expect(
				tool.inputSchema.safeParse({
					geoid: "170010001001001",
					technology_code: 50,
					claimed_download_mbps: 100,
					bdc_database_path: "/data/bdc.db",
					poi_database_path: "/data/poi.db",
				}).success
			).toBe(true)
		})

		it("rejects a claim missing technology_code or claimed_download_mbps", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_plausibility_check")

			expect(tool.inputSchema.safeParse({ geoid: "170010001001001", claimed_download_mbps: 100 }).success).toBe(false)
			expect(tool.inputSchema.safeParse({ geoid: "170010001001001", technology_code: 50 }).success).toBe(false)
			expect(tool.inputSchema.safeParse({}).success).toBe(false)
		})

		it("routes to deps.plausibilityCheck with snake_case fields mapped to the claim shape, and returns its result verbatim", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps, { includeTelecom: true }), "mailwoman_plausibility_check")

			const result = await tool.handler({
				geoid: "170010001001001",
				technology_code: 50,
				claimed_download_mbps: 100,
				bdc_database_path: "/data/bdc.db",
				poi_database_path: "/data/poi.db",
			})

			expect(deps.plausibilityCheck).toHaveBeenCalledWith({
				bdcDatabasePath: "/data/bdc.db",
				poiDatabasePath: "/data/poi.db",
				address: null,
				point: null,
				geoid: "170010001001001",
				technologyCode: 50,
				claimedDownloadMbps: 100,
			})

			expect(result).toBe(await vi.mocked(deps.plausibilityCheck).mock.results[0]?.value)
		})
	})

	describe("mailwoman_filer_lookup", () => {
		it("accepts a canonical example for each of frn, form499_id, and bdc_provider_id", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_filer_lookup")

			expect(tool.inputSchema.safeParse({ database_path: "/data/filer.db", frn: "0001753557" }).success).toBe(true)
			expect(tool.inputSchema.safeParse({ database_path: "/data/filer.db", form499_id: "899901" }).success).toBe(true)

			expect(tool.inputSchema.safeParse({ database_path: "/data/filer.db", bdc_provider_id: 130_077 }).success).toBe(
				true
			)
		})

		it("accepts an optional as_of and rejects a missing database_path", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_filer_lookup")

			expect(
				tool.inputSchema.safeParse({ database_path: "/data/filer.db", frn: "0001753557", as_of: "2026-06-01" }).success
			).toBe(true)

			expect(tool.inputSchema.safeParse({ frn: "0001753557" }).success).toBe(false)
			expect(tool.inputSchema.safeParse({ database_path: "" }).success).toBe(false)
		})

		it("routes to deps.filerLookup with the parsed database path and identifier fields, and returns its result verbatim", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps, { includeTelecom: true }), "mailwoman_filer_lookup")

			const result = await tool.handler({
				database_path: "/data/filer.db",
				form499_id: "899901",
				as_of: "2026-06-01",
			})

			expect(deps.filerLookup).toHaveBeenCalledWith({
				databasePath: "/data/filer.db",
				frn: null,
				form499ID: "899901",
				bdcProviderID: null,
				asOf: "2026-06-01",
			})

			expect(result).toBe(await vi.mocked(deps.filerLookup).mock.results[0]?.value)
		})
	})

	describe("mailwoman_filer_family", () => {
		it("accepts a canonical example for each of family_id and node_id", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_filer_family")

			expect(
				tool.inputSchema.safeParse({
					database_path: "/data/filer.db",
					family_id: "holding_company_name:acme-holdco",
				}).success
			).toBe(true)

			expect(tool.inputSchema.safeParse({ database_path: "/data/filer.db", node_id: "frn:0001753557" }).success).toBe(
				true
			)
		})

		it("accepts an optional as_of and rejects a missing database_path", () => {
			const tool = toolNamed(buildToolTable(stubDeps(), { includeTelecom: true }), "mailwoman_filer_family")

			expect(
				tool.inputSchema.safeParse({
					database_path: "/data/filer.db",
					node_id: "frn:0001753557",
					as_of: "2026-06-01",
				}).success
			).toBe(true)

			expect(tool.inputSchema.safeParse({ node_id: "frn:0001753557" }).success).toBe(false)
			expect(tool.inputSchema.safeParse({ database_path: "" }).success).toBe(false)
		})

		it("routes to deps.filerFamily with the parsed database path and identifier fields, and returns its result verbatim", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps, { includeTelecom: true }), "mailwoman_filer_family")

			const result = await tool.handler({
				database_path: "/data/filer.db",
				node_id: "frn:0001753557",
				as_of: "2026-06-01",
			})

			expect(deps.filerFamily).toHaveBeenCalledWith({
				databasePath: "/data/filer.db",
				familyID: null,
				nodeID: "frn:0001753557",
				asOf: "2026-06-01",
			})

			expect(result).toBe(await vi.mocked(deps.filerFamily).mock.results[0]?.value)
		})
	})

	describe("mailwoman_poi_aggregate", () => {
		it("accepts country and locality ranking inputs and rejects invalid group_by", () => {
			const tool = toolNamed(buildToolTable(stubDeps()), "mailwoman_poi_aggregate")

			expect(
				tool.inputSchema.safeParse({
					category: "chinese_restaurant",
					group_by: "locality",
					country: "GB",
					metric: "count",
					limit: 10,
				}).success
			).toBe(true)

			expect(
				tool.inputSchema.safeParse({
					category: "Chinese restaurants",
					group_by: "country",
					grouping: "europe",
					include_transcontinental: false,
					metric: "per_capita",
				}).success
			).toBe(true)

			expect(tool.inputSchema.safeParse({ category: "chinese_restaurant", group_by: "invalid" }).success).toBe(false)
			expect(tool.inputSchema.safeParse({ group_by: "country" }).success).toBe(false)
		})

		it("routes parsed options to deps.poiAggregate and returns its result verbatim", async () => {
			const deps = stubDeps()
			const tool = toolNamed(buildToolTable(deps), "mailwoman_poi_aggregate")

			const result = await tool.handler({
				category: "chinese_restaurant",
				group_by: "country",
				grouping: "europe",
				include_transcontinental: true,
				metric: "per_capita",
				limit: 25,
				include_diagnostics: true,
				rollups_database_path: "/data/poi-rollups.db",
				admin_database_path: "/data/admin.db",
			})

			expect(deps.poiAggregate).toHaveBeenCalledWith({
				category: "chinese_restaurant",
				groupBy: "country",
				grouping: "europe",
				includeTranscontinental: true,
				metric: "per_capita",
				limit: 25,
				includeDiagnostics: true,
				rollupsDatabasePath: "/data/poi-rollups.db",
				adminDatabasePath: "/data/admin.db",
			})

			expect(result).toBe(await vi.mocked(deps.poiAggregate).mock.results[0]?.value)
		})
	})
})
