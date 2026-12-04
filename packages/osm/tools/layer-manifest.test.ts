// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerManifest, writeLayerManifest } from "@mailwoman/core/layers"
import { summarizeLicense } from "@mailwoman/license/obligations"
import {
	createSpineAddressPointTables,
	type SpineAddressPointDatabase,
} from "@mailwoman/resolver-wof-sqlite/address/point/spine-schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { OSM_ATTRIBUTION, OSM_LICENSE } from "#license"
import {
	osmAddressPointLayerManifest,
	osmDerivedLayerManifest,
	rooftopTransformations,
	type OSMAddressPointBuild,
} from "#tools/layer-manifest"
import { buildRooftopDatabase } from "#tools/rooftop-database"

const TRANSFORMATIONS = rooftopTransformations({ recover: false })

const BUILD: OSMAddressPointBuild = {
	country: "nz",
	slug: "nz",
	release: "260806",
	createdAt: "2026-08-07T00:00:00.000Z",
	buildSHA: "0123456789abcdef0123456789abcdef01234567",
	buildCmd: "node packages/osm/tools/build-rooftop-database.ts",
	provenance: {
		filename: "new-zealand-260806.osm.pbf",
		sourceURL: "https://download.geofabrik.de/australia-oceania/new-zealand-latest.osm.pbf",
		sourceSHA256: "b".repeat(64),
		snapshotDate: "2026-08-06",
	},
	transformations: TRANSFORMATIONS,
}

describe("osmAddressPointLayerManifest", () => {
	it("records the license, credit, extract provenance, snapshot date, transformations, and build revision in the sealed row", async () => {
		using db = DatabaseClient.temp<SpineAddressPointDatabase>()

		await createSpineAddressPointTables(db)
		await writeLayerManifest(db, osmAddressPointLayerManifest(BUILD))

		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "osm-address-points-nz-nz",
			tier: "build-local",
			license: OSM_LICENSE,
			attribution: OSM_ATTRIBUTION,
			source: "openstreetmap:nz",
			sourceVintage: "2026-08-06",
			sourceFilename: BUILD.provenance.filename,
			sourceURL: BUILD.provenance.sourceURL,
			sourceSHA256: BUILD.provenance.sourceSHA256,
			sourceSnapshotDate: "2026-08-06",
			transformations: TRANSFORMATIONS,
			buildSHA: BUILD.buildSHA,
		})

		// The doctor and `data bom` summarize this expression, and share-alike is what they report.
		expect(summarizeLicense(manifest.license).obligations).toEqual(["attribution", "share_alike"])
	})

	it("falls back to the release tag for the vintage and records null snapshotDate when the extract had no receipt date", () => {
		const manifest = osmAddressPointLayerManifest({
			...BUILD,
			provenance: { ...BUILD.provenance, snapshotDate: null },
		})

		expect(manifest.sourceVintage).toBe("260806")
		expect(manifest.sourceSnapshotDate).toBeNull()
		expect(manifest.sourceFilename).toBe(BUILD.provenance.filename)
		expect(manifest.sourceURL).toBe(BUILD.provenance.sourceURL)
	})

	it("refuses missing or malformed provenance and empty transformations", () => {
		expect(() =>
			osmAddressPointLayerManifest({
				...BUILD,
				provenance: { ...BUILD.provenance, filename: "" },
			})
		).toThrow(/filename/)

		expect(() =>
			osmAddressPointLayerManifest({
				...BUILD,
				provenance: { ...BUILD.provenance, sourceSHA256: "short" },
			})
		).toThrow(/sourceSHA256/)

		expect(() =>
			osmAddressPointLayerManifest({
				...BUILD,
				transformations: [],
			})
		).toThrow(/transformations/)

		expect(() =>
			osmAddressPointLayerManifest({
				...BUILD,
				transformations: ["  "],
			})
		).toThrow(/transformation/)
	})
})

describe("osmDerivedLayerManifest", () => {
	it("writes the same extract provenance schema for hrt extract planet consumers", async () => {
		using db = DatabaseClient.temp<SpineAddressPointDatabase>()

		await createSpineAddressPointTables(db)

		const manifest = osmDerivedLayerManifest({
			name: "osm-streets-global",
			sourceScope: "planet",
			release: "2026-12-01",
			schemaVersion: 1,
			createdAt: "2026-12-02T00:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "hrt extract --planet planet-261201.osm.pbf",
			spineKeys: { street: { column: "street_norm" }, h3: { column: "h3_cell", resolution: 9 } },
			provenance: {
				filename: "planet-261201.osm.pbf",
				sourceURL: "https://planet.openstreetmap.org/pbf/planet-261201.osm.pbf",
				sourceSHA256: "c".repeat(64),
				snapshotDate: "2026-12-01",
			},
			transformations: [
				"classify named highway ways from OSM planet extract",
				"assign country codes from border polygons",
			],
		})

		await writeLayerManifest(db, manifest)

		const readBack = await readLayerManifest(db)

		expect(readBack).toMatchObject({
			name: "osm-streets-global",
			source: "openstreetmap:planet",
			sourceFilename: "planet-261201.osm.pbf",
			sourceURL: "https://planet.openstreetmap.org/pbf/planet-261201.osm.pbf",
			sourceSHA256: "c".repeat(64),
			sourceSnapshotDate: "2026-12-01",
			transformations: [
				"classify named highway ways from OSM planet extract",
				"assign country codes from border polygons",
			],
		})
	})
})

describe("rooftopTransformations", () => {
	it("describes recovery radius and outline clipping when enabled", () => {
		expect(rooftopTransformations({ recover: false })).toEqual([
			"centroid building polygons to representative points",
			"normalize street names by country locale",
			"expand bilingual street names to one row per form",
			"drop points without addr:street",
		])

		expect(rooftopTransformations({ recover: true, recoverRadiusKm: 0.03, clipped: true })).toEqual([
			"centroid building polygons to representative points",
			"normalize street names by country locale",
			"expand bilingual street names to one row per form",
			"recover missing addr:street from nearest named highway within 30 m, then drop remaining points without a street",
			"clip points to country outline",
		])

		expect(() => rooftopTransformations({ recover: true, recoverRadiusKm: 0 })).toThrow(/recoverRadiusKm/)
	})
})

describe("buildRooftopDatabase provenance validation", () => {
	it("refuses malformed provenance before reading the PBF", async () => {
		await expect(
			buildRooftopDatabase({
				country: "nz",
				slug: "nz",
				pbf: "/nonexistent/missing.osm.pbf",
				release: "2026-08-06",
				createdAt: "2026-08-07T00:00:00.000Z",
				buildSHA: "0123456789abcdef0123456789abcdef01234567",
				buildCmd: "node packages/osm/tools/build-rooftop-database.ts",
				output: "/nonexistent/out.db",
				provenance: {
					filename: "",
					sourceURL: BUILD.provenance.sourceURL,
					sourceSHA256: BUILD.provenance.sourceSHA256,
					snapshotDate: "2026-08-06",
				},
				recover: false,
				recoverRadiusKm: 0,
			})
		).rejects.toThrow(/filename/)
	})
})
