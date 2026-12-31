// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	aggregatePointsByH3Resolution,
	h3CellInteriorsOverlap,
	h3GeometricOverlappingSubzones,
	h3GridCodec,
	h3LineageParent,
} from "@mailwoman/spatial"
import { describe, expect, test } from "vitest"

import {
	createOGCApp,
	DGGSHierarchySemantics,
	type DGGSH3LayerSummary,
	type DGGSH3LayerSummaryReader,
	KR_GRID3D_DGGRS_ID,
	OGC_CRS84,
	OGCCollectionID,
	OGC_DGGRS_CATALOG,
	OGCDGGRSID,
	OGCDGGRSDefinitionSchema,
	OGCDGGRSListResponseSchema,
	OGCDGGSConformanceClass,
	OGCDGGSLinkRelation,
	OGCDGGSZoneFeatureSchema,
	type OGCEngine,
	OGCLinkRelation,
	OGCMediaType,
	type OGCConformance,
	type OGCLandingPage,
	type OGCDGGRSDefinition,
	type OGCDGGRSListResponse,
	type OGCDGGSZoneFeature,
} from "#ogc"

const OPENAPI_31_ONLY_KEYS = new Set(["identifier", "jsonSchemaDialect", "webhooks", "prefixItems", "const"])

function openAPI31OnlyPaths(node: unknown, path = ""): string[] {
	if (Array.isArray(node)) return node.flatMap((item, index) => openAPI31OnlyPaths(item, `${path}/${index}`))

	if (node == null || typeof node !== "object") return []

	return Object.entries(node).flatMap(([key, value]) => {
		const here = `${path}/${key}`
		const own = OPENAPI_31_ONLY_KEYS.has(key) || (key === "type" && Array.isArray(value)) ? [here] : []

		return [...own, ...openAPI31OnlyPaths(value, here)]
	})
}

const baseEngine: OGCEngine = {
	collections: [
		{ id: OGCCollectionID.Places, regions: null, layers: [] },
		{ id: OGCCollectionID.PlusCodes, regions: null, layers: [] },
		{ id: OGCCollectionID.DIGIPIN, regions: null, layers: [] },
		{ id: OGCCollectionID.SpatialID, regions: null, layers: [] },
	],
	search: async () => [],
}

describe("OGC API - DGGS Part 1 surface (default-on)", () => {
	test("advertises DGGS core and root-dggs conformance classes and links /dggs from landing page by default", async () => {
		const app = createOGCApp(baseEngine, { baseURL: "https://ogc.example.org/" })

		const conformance = (await (await app.request("/conformance")).json()) as OGCConformance

		expect(conformance.conformsTo).toContain(OGCDGGSConformanceClass.Core)
		expect(conformance.conformsTo).toContain(OGCDGGSConformanceClass.RootDGGS)
		expect(conformance.conformsTo).not.toContain("https://www.opengis.net/spec/ogcapi-dggs-1/1.0/conf/zone-query")
		expect(conformance.conformsTo).not.toContain("https://www.opengis.net/spec/ogcapi-dggs-1/1.0/conf/data-retrieval")

		const landing = (await (await app.request("/")).json()) as OGCLandingPage
		const dggsLink = landing.links.find((link) => link.rel === OGCDGGSLinkRelation.DGGRSList)

		expect(OGCDGGSLinkRelation.DGGRSList).toBe("https://www.opengis.net/def/rel/ogc/1.0/dggrs-list")
		expect(OGCDGGSLinkRelation.DGGRS).toBe("https://www.opengis.net/def/rel/ogc/1.0/dggrs")
		expect(OGCDGGSLinkRelation.DGGRSDefinition).toBe("https://www.opengis.net/def/rel/ogc/1.0/dggrs-definition")
		expect(OGCDGGSLinkRelation.ZoneInfo).toBe("https://www.opengis.net/def/rel/ogc/1.0/dggrs-zone-info")
		expect(OGCDGGSLinkRelation.Dataset).toBe("https://www.opengis.net/def/rel/ogc/1.0/dataset")
		expect(OGCDGGSLinkRelation.Parent).toBe("https://www.opengis.net/def/rel/ogc/1.0/dggrs-zone-parent")
		expect(OGCDGGSLinkRelation.Child).toBe("https://www.opengis.net/def/rel/ogc/1.0/dggrs-zone-child")

		expect(dggsLink).toBeDefined()
		expect(dggsLink?.href).toBe("https://ogc.example.org/dggs?f=json")

		const listRes = await app.request("/dggs")

		expect(listRes.status).toBe(200)
		const listBody = (await listRes.json()) as OGCDGGRSListResponse

		expect(() => OGCDGGRSListResponseSchema.parse(listBody)).not.toThrow()

		expect(listBody.links).toContainEqual({
			rel: OGCDGGSLinkRelation.Dataset,
			href: "https://ogc.example.org/?f=json",
			type: OGCMediaType.JSON,
			title: "Landing page",
		})

		expect(listBody.dggrs.map((entry) => entry.id)).toEqual([
			OGCDGGRSID.H3,
			OGCDGGRSID.SpatialID,
			OGCDGGRSID.PlusCodes,
			OGCDGGRSID.DIGIPIN,
		])

		for (const item of listBody.dggrs) {
			const catalogEntry = OGC_DGGRS_CATALOG[item.id as OGCDGGRSID]

			expect(item.links, `${item.id} self link`).toContainEqual({
				rel: OGCLinkRelation.Self,
				href: `https://ogc.example.org/dggs/${item.id}?f=json`,
				type: OGCMediaType.JSON,
				title: catalogEntry.title,
			})

			expect(item.links, `${item.id} alternate link`).toContainEqual({
				rel: OGCLinkRelation.Alternate,
				href: `https://ogc.example.org/dggs/${item.id}?f=html`,
				type: OGCMediaType.HTML,
				title: `${catalogEntry.title} as HTML`,
			})

			expect(item.links, `${item.id} dggrs-definition link`).toContainEqual({
				rel: OGCDGGSLinkRelation.DGGRSDefinition,
				href: catalogEntry.specLinks[0]!.href,
				type: OGCMediaType.HTML,
				title: catalogEntry.specLinks[0]!.title,
			})
		}

		expect(listBody.notes?.[0]).toContain(KR_GRID3D_DGGRS_ID)

		// HTML encoding renders all links as anchor elements.
		const listHTMLRes = await app.request("/dggs?f=html")

		expect(listHTMLRes.status).toBe(200)
		expect(listHTMLRes.headers.get("content-type")).toContain(OGCMediaType.HTML)
		const listHTML = await listHTMLRes.text()

		expect(listHTML).toContain('href="https://ogc.example.org/dggs/h3?f=json"')
		expect(listHTML).toContain('href="https://ogc.example.org/dggs/spatial-id-v1.2?f=json"')

		// Unknown query parameter returns 400 (OGC API Common core requirement).
		expect((await app.request("/dggs?bogus=1")).status).toBe(400)
	})

	test("GET /dggs/{dggrsId} returns 21-038r1 fields, linkTemplates, axis bounds, spec links, and 404 for deferred kr-grid3d", async () => {
		const app = createOGCApp(baseEngine, { baseURL: "https://ogc.example.org/" })

		for (const id of Object.values(OGCDGGRSID)) {
			const res = await app.request(`/dggs/${id}`)

			expect(res.status, id).toBe(200)
			const body = (await res.json()) as OGCDGGRSDefinition

			expect(() => OGCDGGRSDefinitionSchema.parse(body)).not.toThrow()
			expect(body.id).toBe(id)
			expect(body.resolutions.length).toBeGreaterThan(0)
			expect(body.maxRefinementLevel).toBeGreaterThanOrEqual(body.minRefinementLevel)

			expect(body.links, `${id} dataset link`).toContainEqual({
				rel: OGCDGGSLinkRelation.Dataset,
				href: "https://ogc.example.org/?f=json",
				type: OGCMediaType.JSON,
				title: "Landing page",
			})

			expect(body.links.some((link) => link.rel === OGCDGGSLinkRelation.DGGRSDefinition)).toBe(true)
			expect(body.links.some((link) => link.rel === OGCDGGSLinkRelation.DescribedBy)).toBe(true)

			const zoneTemplate = body.linkTemplates.find(
				(link) => link.rel === OGCDGGSLinkRelation.ZoneInfo && link.type === OGCMediaType.GeoJSON
			)

			expect(zoneTemplate?.uriTemplate).toBe(`https://ogc.example.org/dggs/${id}/zones/{zoneId}`)

			const htmlRes = await app.request(`/dggs/${id}?f=html`)

			expect(htmlRes.status, `${id} html`).toBe(200)
			expect(await htmlRes.text()).toContain(body.title)
		}

		const spatialDef = (await (await app.request("/dggs/spatial-id-v1.2")).json()) as OGCDGGRSDefinition

		expect(spatialDef.dimensions).toBe(3)
		expect(spatialDef.axisBounds.vertical_extent_m).toEqual([-33_554_432, 33_554_432])
		expect(spatialDef.hierarchySemantics).toBe(DGGSHierarchySemantics.Nested)

		const deferredRes = await app.request(`/dggs/${KR_GRID3D_DGGRS_ID}`)

		expect(deferredRes.status).toBe(404)
		expect(await deferredRes.text()).toContain("TTA 2026-0684")
	})

	test("GET /dggs/{dggrsId}/zones/{zoneId} serves GeoJSON polygon geometry, altitude bounds, and navigation links across grids", async () => {
		const app = createOGCApp(baseEngine, { baseURL: "https://ogc.example.org/" })

		// 3D Spatial ID (percent-encoded slashes).
		const spatialRes = await app.request(`/dggs/spatial-id-v1.2/zones/${encodeURIComponent("20/0/931389/412906")}`)

		expect(spatialRes.status).toBe(200)
		expect(spatialRes.headers.get("content-type")).toContain(OGCMediaType.GeoJSON)
		const spatialZone = (await spatialRes.json()) as OGCDGGSZoneFeature

		expect(() => OGCDGGSZoneFeatureSchema.parse(spatialZone)).not.toThrow()
		expect(spatialZone.geometry.type).toBe("Polygon")
		expect(spatialZone.properties.zoneID).toBe("20/0/931389/412906")
		expect(spatialZone.properties.level).toBe(20)
		expect(spatialZone.properties.crs).toBe(OGC_CRS84)
		expect(spatialZone.properties.centroid).toEqual(spatialZone.properties.center)
		expect(spatialZone.properties.shapeType).toBe("prism")
		expect(spatialZone.properties.areaMetersSquare).toBeUndefined()
		expect(spatialZone.properties.center).toHaveLength(3)
		expect(spatialZone.properties.center[2]).toBe(16)
		expect(spatialZone.properties.altitude_bounds_m).toEqual([0, 32])
		expect(spatialZone.properties.parent_zone_id).toBe("19/0/465694/206453")
		expect(spatialZone.properties.child_count).toBe(8)
		expect(spatialZone.links.filter((link) => link.rel === OGCDGGSLinkRelation.Parent)).toHaveLength(1)
		expect(spatialZone.links.filter((link) => link.rel === OGCDGGSLinkRelation.Child)).toHaveLength(8)

		// H3 hexagon and pentagon shapes with exact areaMetersSquare.
		const h3Hex = (await (await app.request("/dggs/h3/zones/87390d509ffffff")).json()) as OGCDGGSZoneFeature

		expect(h3Hex.properties.zoneID).toBe("87390d509ffffff")
		expect(h3Hex.properties.level).toBe(7)
		expect(h3Hex.properties.crs).toBe(OGC_CRS84)
		expect(h3Hex.properties.centroid).toEqual(h3Hex.properties.center)
		expect(h3Hex.properties.shapeType).toBe("hexagon")
		expect(h3Hex.properties.areaMetersSquare).toBeGreaterThan(4_000_000)

		const h3Pent = (await (await app.request("/dggs/h3/zones/8009fffffffffff")).json()) as OGCDGGSZoneFeature

		expect(h3Pent.properties.zoneID).toBe("8009fffffffffff")
		expect(h3Pent.properties.level).toBe(0)
		expect(h3Pent.properties.shapeType).toBe("pentagon")
		expect(h3Pent.properties.areaMetersSquare).toBeGreaterThan(2_000_000_000_000)

		// Plus Codes 10-digit -> 20 children, 11-digit -> parent.
		const plus10 = (await (await app.request("/dggs/plus-codes/zones/8FVC9G8F+6X")).json()) as OGCDGGSZoneFeature

		expect(plus10.properties.zoneID).toBe("8FVC9G8F+6X")
		expect(plus10.properties.level).toBe(10)
		expect(plus10.properties.crs).toBe(OGC_CRS84)
		expect(plus10.properties.shapeType).toBe("rectangle")
		expect(plus10.properties.areaMetersSquare).toBeGreaterThan(100)
		expect(plus10.properties.child_count).toBe(20)
		expect(plus10.properties.parent_zone_id).toBeNull()

		const plus11 = (await (await app.request("/dggs/plus-codes/zones/8FVC9G8F+6XQ")).json()) as OGCDGGSZoneFeature

		expect(plus11.properties.parent_zone_id).toBe("8FVC9G8F+6X")
		expect(plus11.properties.child_count).toBe(0)

		// DIGIPIN display form canonicalizes to compact 10-character ID.
		const digipin = (await (await app.request("/dggs/digipin/zones/39J-49L-L8T4")).json()) as OGCDGGSZoneFeature

		expect(digipin.id).toBe("39J49LL8T4")
		expect(digipin.properties.zoneID).toBe("39J49LL8T4")
		expect(digipin.properties.level).toBe(10)
		expect(digipin.properties.crs).toBe(OGC_CRS84)
		expect(digipin.properties.shapeType).toBe("rectangle")
		expect(digipin.properties.areaMetersSquare).toBeGreaterThan(10)
		expect(digipin.properties.hierarchy_semantics).toBe(DGGSHierarchySemantics.SingleLevel)
		expect(digipin.properties.parent_zone_id).toBeNull()

		// HTML encoding and invalid zone 404.
		const htmlRes = await app.request("/dggs/digipin/zones/39J49LL8T4?f=html")

		expect(htmlRes.status).toBe(200)
		expect(await htmlRes.text()).toContain("39J49LL8T4")
		expect((await app.request("/dggs/h3/zones/not-a-valid-h3")).status).toBe(404)
	})

	test("H3 zone endpoint preserves native lineage (OGC DGGS #108) and attaches local layer summaries with layer_manifest provenance links", async () => {
		const fineCell = "87390d509ffffff"
		const lineageParent5 = "85390d53fffffff"
		const centerParent5 = "85390d57fffffff"

		// Direct point-count aggregation at resolution 5 for a small point fixture straddling the boundary.
		const fineDesc = h3GridCodec.decode(fineCell)
		const parentDesc = h3GridCodec.decode(lineageParent5)

		const samplePoints = [
			{ latitude: fineDesc.center[1], longitude: fineDesc.center[0] },
			{ latitude: fineDesc.center[1] + 0.001, longitude: fineDesc.center[0] - 0.001 },
			{ latitude: parentDesc.center[1], longitude: parentDesc.center[0] },
		]

		const directCountsRes5: ReadonlyMap<string, number> = aggregatePointsByH3Resolution(samplePoints, 5)
		const totalCount = [...directCountsRes5.values()].reduce((sum, n) => sum + n, 0)

		expect(totalCount).toBe(samplePoints.length)

		const calledLayers: string[] = []

		const layerReader: DGGSH3LayerSummaryReader = {
			async summarizeH3Zone(cell, resolution): Promise<readonly DGGSH3LayerSummary[]> {
				calledLayers.push(`${cell}@${resolution}`)

				const summaries: DGGSH3LayerSummary[] = [
					{
						layer: "poi",
						resolution,
						summary: {
							direct_point_count: directCountsRes5.get(cell) ?? 0,
							coverage_basis: "source_present",
						},
						manifest: {
							name: "poi",
							license: "CDLA-Permissive-2.0",
							attribution: "Overture Maps Foundation",
							source: "overture-places",
							sourceLocations: {
								"overture-places": {
									url: "https://overturemaps.org/",
									title: "Overture Maps Places",
								},
							},
						},
					},
					{
						layer: "flood",
						resolution,
						summary: { flood_zone: "zone_2" },
						manifest: {
							name: "flood",
							license: "OGL-UK-3.0",
							attribution: "Environment Agency",
							source: "ea-flood-map",
							sourceLocations: {
								"ea-flood-map": {
									url: "https://www.data.gov.uk/",
									title: "Environment Agency Flood Map",
								},
							},
						},
					},
				]

				return summaries
			},
		}

		const app = createOGCApp(baseEngine, {
			baseURL: "https://ogc.example.org/",
			dggsLayerReader: layerReader,
		})

		// Follow native H3 parent links from res 7 -> res 6 -> res 5.
		const zone7 = (await (await app.request(`/dggs/h3/zones/${fineCell}`)).json()) as OGCDGGSZoneFeature

		expect(zone7.properties.hierarchy_semantics).toBe(DGGSHierarchySemantics.IndexLineage)
		expect(zone7.properties.parent_zone_id).toBe("86390d50fffffff")

		const zone6 = (await (
			await app.request(`/dggs/h3/zones/${zone7.properties.parent_zone_id}`)
		).json()) as OGCDGGSZoneFeature

		expect(zone6.properties.parent_zone_id).toBe(lineageParent5)

		// OGC DGGS #108 assertion: lineage parent differs from center-point lookup at res 5.
		const centerLookup5 = h3GridCodec.encode(fineDesc.center[1], fineDesc.center[0], { resolution: 5 })

		expect(h3LineageParent(fineCell, 5)).toBe(lineageParent5)
		expect(centerLookup5).toBe(centerParent5)
		expect(lineageParent5).not.toBe(centerParent5)

		// Both coarse res-5 cells overlap fineCell's interior geometrically.
		expect(h3CellInteriorsOverlap(lineageParent5, fineCell)).toBe(true)
		expect(h3CellInteriorsOverlap(centerParent5, fineCell)).toBe(true)
		expect(h3GeometricOverlappingSubzones(lineageParent5, 7)).toContain(fineCell)
		expect(h3GeometricOverlappingSubzones(centerParent5, 7)).toContain(fineCell)

		// Inspect res-5 zone with layer summaries and layer_manifest provenance links.
		const zone5 = (await (await app.request(`/dggs/h3/zones/${centerParent5}`)).json()) as OGCDGGSZoneFeature

		expect(zone5.properties.layer_summaries).toHaveLength(2)
		expect(zone5.properties.layer_summaries?.[0]?.layer).toBe("poi")

		expect(zone5.properties.layer_summaries?.[0]?.summary["direct_point_count"]).toBe(
			directCountsRes5.get(centerParent5)
		)

		expect(zone5.properties.layer_summaries?.[0]?.links.some((link) => link.rel === OGCLinkRelation.License)).toBe(true)

		expect(zone5.properties.layer_summaries?.[0]?.links.some((link) => link.rel === OGCLinkRelation.Via)).toBe(true)

		expect(
			zone5.links.some((link) => link.rel === OGCLinkRelation.License && link.href.includes("CDLA-Permissive-2.0"))
		).toBe(true)

		expect(
			zone5.links.some((link) => link.rel === OGCLinkRelation.Via && link.href === "https://overturemaps.org/")
		).toBe(true)

		// Non-H3 DGGRS must not call the H3 layer summary reader.
		const beforeCount = calledLayers.length

		await app.request(`/dggs/spatial-id-v1.2/zones/${encodeURIComponent("20/0/931389/412906")}`)
		expect(calledLayers).toHaveLength(beforeCount)
	})

	test("emits strictly OpenAPI 3.0.3-clean /api and OpenAPI 3.1.0 /openapi.json with all DGGS paths by default", async () => {
		const app = createOGCApp(baseEngine, { baseURL: "https://ogc.example.org/" })

		const v30 = (await (await app.request("/api")).json()) as {
			openapi: string
			paths?: Record<string, unknown>
			components?: { schemas?: Record<string, unknown> }
		}

		expect(v30.openapi).toBe("3.0.3")
		expect(openAPI31OnlyPaths(v30)).toEqual([])

		expect(Object.keys(v30.paths ?? {})).toEqual(
			expect.arrayContaining(["/dggs", "/dggs/{dggrsId}", "/dggs/{dggrsId}/zones/{zoneId}"])
		)

		expect(Object.keys(v30.components?.schemas ?? {})).toEqual(
			expect.arrayContaining(["OGCDGGRSListResponse", "OGCDGGRSDefinition", "OGCDGGSZoneFeature"])
		)

		const v31 = (await (await app.request("/openapi.json")).json()) as {
			openapi: string
			paths?: Record<string, unknown>
		}

		expect(v31.openapi).toBe("3.1.0")

		expect(Object.keys(v31.paths ?? {})).toEqual(
			expect.arrayContaining(["/dggs", "/dggs/{dggrsId}", "/dggs/{dggrsId}/zones/{zoneId}"])
		)

		expect(Object.keys(v30.paths ?? {})).not.toContain("/robots.txt")
		expect(Object.keys(v31.paths ?? {})).not.toContain("/robots.txt")
	})

	test("GET /robots.txt discourages crawling DGGS zone resources (/rec/core/robots-txt)", async () => {
		const app = createOGCApp(baseEngine, { baseURL: "https://ogc.example.org/" })
		const res = await app.request("/robots.txt")

		expect(res.status).toBe(200)
		expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8")
		expect(await res.text()).toBe("User-agent: *\nDisallow: */dggs/*/zones/*\n")
	})
})
