// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	createFeature,
	createFeatureCollection,
	type GeoFeatureCollection,
	type PointLiteral,
} from "@mailwoman/spatial"
import { describe, expect, it } from "vitest"

import { toMapHTML } from "#map-html"
import type { EntityGeoData } from "#types"

type EntityFeatureCollection = GeoFeatureCollection<PointLiteral, EntityGeoData>

function point(
	lon: number,
	lat: number,
	props: Pick<EntityGeoData, "entityID" | "recordCount" | "sources" | "name"> & Partial<EntityGeoData>
): EntityFeatureCollection["features"][number] {
	const properties: EntityGeoData = {
		sourceIDs: [],
		cohesion: null,
		organization: null,
		address: null,
		geocodeTier: null,
		bucket: null,
		...props,
	}

	return createFeature({ type: "Point", coordinates: [lon, lat] }, properties)
}

describe("toMapHTML", () => {
	it("returns a complete HTML document on the house stack: MapLibre (SRI) + Protomaps basemap", () => {
		const html = toMapHTML(
			createFeatureCollection([
				point(-97.7431, 30.2672, { entityID: "e1", recordCount: 2, sources: ["a", "b"], name: "Acme" }),
			])
		)

		expect(html.startsWith("<!doctype html>")).toBe(true)
		expect(html.trimEnd().endsWith("</html>")).toBe(true)
		expect(html).toContain('integrity="sha384-')
		expect(html).not.toMatch(/leaflet/i)
		expect(html).toContain("public.mailwoman.post/protomaps/fonts")
		expect(html).not.toMatch(/tile\.openstreetmap\.org|raster/)
		expect(html).toContain("new maplibregl.Map(")
	})

	it("inlines a real Protomaps basemap (many generated layers) plus the entity circle layer", () => {
		const html = toMapHTML(
			createFeatureCollection([point(0, 0, { entityID: "e1", recordCount: 1, sources: ["x"], name: null })])
		)

		expect(html).toContain('"id":"mw-entities"')
		expect(html).toContain('"id":"earth"')
		expect(html).toContain('"basemap-v4"')
	})

	it("renders an empty collection as a friendly empty state, not a broken map", () => {
		const html = toMapHTML(createFeatureCollection([]))
		expect(html).toContain("No geocoded entities")
		expect(html).toContain("var BBOX = null")
	})

	it("escapes `</script>` inside record values so a string can't break out of the inlined data", () => {
		const html = toMapHTML(
			createFeatureCollection([
				point(0, 0, { entityID: "x", recordCount: 1, name: "</script><script>alert(1)", sources: ["x"] }),
			])
		)

		expect(html).not.toContain("</script><script>alert(1)")
		expect(html).toContain("\\u003c/script")
	})

	it("auto-selects bucket coloring when any feature carries a `bucket`, else cross-dataset coloring", () => {
		const withBuckets = toMapHTML(
			createFeatureCollection([
				point(0, 0, { entityID: "a", recordCount: 1, bucket: "enrolled", sources: ["x"], name: null }),
				point(1, 1, { entityID: "b", recordCount: 1, bucket: "eligible-not-enrolled", sources: ["y"], name: null }),
			])
		)

		expect(withBuckets).toContain("enrolled")
		expect(withBuckets).toContain("eligible-not-enrolled")
		expect(withBuckets).toContain('"_color"')

		const noBuckets = toMapHTML(
			createFeatureCollection([point(0, 0, { entityID: "a", recordCount: 1, sources: ["x", "y"], name: null })])
		)

		expect(noBuckets).toContain("cross-dataset link")
	})

	it("honors the flavor + title options", () => {
		const html = toMapHTML(
			createFeatureCollection([point(0, 0, { entityID: "a", recordCount: 1, sources: ["x"], name: null })]),
			{
				title: "Coverage reconciliation",
				flavor: "dark",
			}
		)

		expect(html).toContain("<title>Coverage reconciliation</title>")
		expect(html).toMatch(/"background"/)
	})

	it("escapes the title in the document body too (not just the script)", () => {
		const html = toMapHTML(createFeatureCollection([]), { title: "<b>x</b>" })
		expect(html).toContain("<title>&lt;b&gt;x&lt;/b&gt;</title>")
	})
})
