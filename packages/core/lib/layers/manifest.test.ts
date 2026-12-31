// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { supportsExclusion, CoverageBasis } from "@mailwoman/evidence"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql } from "kysely"
import { describe, expect, it } from "vitest"

import {
	COVERAGE_INSERT_BATCH,
	LayerManifestState,
	manifestSourceNames,
	manifestTransformationValue,
	probeLayerManifest,
	readLayerCoverage,
	readLayerManifest,
	writeLayerCoverage,
	writeLayerManifest,
	type CoverageCell,
	type LayerManifest,
} from "#layers/manifest"
import { createLayerCoverageTable, createLayerManifestTable, type layerschemadatabase } from "#layers/schema"

const MANIFEST: LayerManifest = {
	name: "poi",
	version: "0.1.0",
	schemaVersion: 1,
	tier: "shipped",
	license: "CDLA-Permissive-2.0",
	attribution: "Overture Maps Foundation",
	source: "overture-places",
	sourceVintage: "2026-06",
	buildCmd: "mailwoman gazetteer build poi",
	buildSHA: "deadbeef",
	freshnessPolicy: "sealed",
	spineKeys: { h3: { column: "h3_cell", resolution: 13 }, wofID: "wof_id" },
	createdAt: "2026-07-18T00:00:00Z",
	sourceRecords: null,
	sourceURL: null,
	sourceSHA256: null,
	sourceFilename: null,
	sourceSnapshotDate: null,
	transformations: null,
	countries: null,
	localityLevel: null,
}

async function openschemadb(): Promise<DatabaseClient<layerschemadatabase>> {
	const db = DatabaseClient.temp<layerschemadatabase>()
	await createLayerManifestTable(db)
	await createLayerCoverageTable(db)

	return db
}

describe("layer manifest IO", () => {
	it("round-trips a manifest", async () => {
		using db = await openschemadb()
		await writeLayerManifest(db, MANIFEST)
		const back = await readLayerManifest(db)
		expect(back).toEqual(MANIFEST)
	})

	it("round-trips the per-publisher input record counts", async () => {
		using db = await openschemadb()

		const counted: LayerManifest = {
			...MANIFEST,
			sourceRecords: { "overture-places": 13_680_000, "openaddresses-us": 57_847_619 },
		}

		await writeLayerManifest(db, counted)

		await expect(readLayerManifest(db)).resolves.toEqual(counted)
	})

	it("round-trips the input file's URL, SHA-256, filename, snapshot date, and transformations", async () => {
		using db = await openschemadb()

		const pinned: LayerManifest = {
			...MANIFEST,
			sourceURL: "https://download.geofabrik.de/australia-oceania/new-zealand-latest.osm.pbf",
			sourceSHA256: "a".repeat(64),
			sourceFilename: "new-zealand-260806.osm.pbf",
			sourceSnapshotDate: "2026-08-06",
			transformations: [
				"centroid building polygons to representative points",
				"normalize street names by country locale",
			],
			countries: ["NZ"],
			localityLevel: "place",
		}

		await writeLayerManifest(db, pinned)

		await expect(readLayerManifest(db)).resolves.toEqual(pinned)
	})

	it("distinguishes unrecorded transformations (null) from an empty list ([])", async () => {
		using absent = await openschemadb()
		await writeLayerManifest(absent, MANIFEST)

		await expect(readLayerManifest(absent)).resolves.toHaveProperty("transformations", null)

		using empty = await openschemadb()
		await writeLayerManifest(empty, { ...MANIFEST, transformations: [] })

		await expect(readLayerManifest(empty)).resolves.toHaveProperty("transformations", [])
	})

	it("refuses an input digest that is not 64 lowercase hex characters", async () => {
		using db = await openschemadb()

		await expect(writeLayerManifest(db, { ...MANIFEST, sourceSHA256: "ABC" })).rejects.toThrow(/sourceSHA256/)
	})

	it("refuses malformed sourceFilename, sourceSnapshotDate, and transformations", async () => {
		using db = await openschemadb()

		await expect(writeLayerManifest(db, { ...MANIFEST, sourceFilename: "" })).rejects.toThrow(/sourceFilename/)

		await expect(
			writeLayerManifest(db, { ...MANIFEST, sourceFilename: "/mnt/mw/great-britain.osm.pbf" })
		).rejects.toThrow(/sourceFilename/)

		await expect(writeLayerManifest(db, { ...MANIFEST, sourceSnapshotDate: "2026-02-30" })).rejects.toThrow(
			/sourceSnapshotDate/
		)

		await expect(writeLayerManifest(db, { ...MANIFEST, sourceSnapshotDate: "2026/08/06" })).rejects.toThrow(
			/sourceSnapshotDate/
		)

		await expect(writeLayerManifest(db, { ...MANIFEST, transformations: ["   "] })).rejects.toThrow(/transformation/)
	})

	it("refuses corrupt transformations JSON at read time", async () => {
		using db = await openschemadb()

		await writeLayerManifest(db, MANIFEST)
		await sql`update layer_manifest set transformations = '{"not":"an array"}'`.execute(db)

		await expect(readLayerManifest(db)).rejects.toThrow(/transformations/)
	})

	it("writes and reads a manifest table created before the input-file columns existed", async () => {
		using db = DatabaseClient.temp<layerschemadatabase>()

		// The table as `createLayerManifestTable` built it before `source_url`, `source_sha256`,
		// `source_filename`, `source_snapshot_date`, and `transformations`.
		await sql`CREATE TABLE layer_manifest (
			name text primary key, version text not null, schema_version integer not null, tier text not null,
			license text not null, attribution text, source text not null, source_vintage text not null,
			build_cmd text not null, build_sha text not null, freshness_policy text not null,
			spine_keys text not null, created_at text not null, source_records text)`.execute(db)

		await writeLayerManifest(db, MANIFEST)

		const back = await readLayerManifest(db)

		expect(back.sourceURL).toBeNull()
		expect(back.sourceSHA256).toBeNull()
		expect(back.sourceFilename).toBeNull()
		expect(back.sourceSnapshotDate).toBeNull()
		expect(back.transformations).toBeNull()
	})

	it("reads a missing count as null and a zero-publisher count as empty", async () => {
		// These results differ.
		// Old manifests and builds without a count read `sourceRecords` as `null`.
		// `{}` means the build counted records and found no publisher.
		// Overture prunes its release, so the original count cannot be recovered from the input.
		using absent = await openschemadb()
		await writeLayerManifest(absent, MANIFEST)

		await expect(readLayerManifest(absent)).resolves.toHaveProperty("sourceRecords", null)

		using empty = await openschemadb()
		await writeLayerManifest(empty, { ...MANIFEST, sourceRecords: {} })

		expect((await readLayerManifest(empty)).sourceRecords).toEqual({})
	})

	it("rejects an unknown tier at write time", async () => {
		using db = await openschemadb()
		const offInterface: Omit<LayerManifest, "tier"> & { tier: string } = { ...MANIFEST, tier: "bootleg" }

		await expect(writeLayerManifest(db, offInterface as LayerManifest)).rejects.toThrow(/tier/)
	})

	it("rejects a manifest with no spine keys", async () => {
		using db = await openschemadb()
		await expect(writeLayerManifest(db, { ...MANIFEST, spineKeys: {} })).rejects.toThrow(/spine/)
	})

	it("throws when reading a database with no manifest", async () => {
		using db = await openschemadb()
		await expect(readLayerManifest(db)).rejects.toThrow(/manifest/)
	})

	it("reports a database without a layer_manifest table as absent, and an empty table as a fault", async () => {
		using bare = DatabaseClient.temp<layerschemadatabase>()

		await expect(probeLayerManifest(bare)).resolves.toMatchObject({ state: LayerManifestState.Absent })
		await expect(readLayerManifest(bare)).rejects.toThrow(/no layer_manifest table/)

		using empty = await openschemadb()

		await expect(probeLayerManifest(empty)).rejects.toThrow(/expected exactly 1 row, found 0/)
	})

	it("round-trips a manifest with a null attribution", async () => {
		using db = await openschemadb()
		const manifestWithoutAttribution: LayerManifest = { ...MANIFEST, attribution: null }
		await writeLayerManifest(db, manifestWithoutAttribution)
		const back = await readLayerManifest(db)
		expect(back).toEqual(manifestWithoutAttribution)
		expect(back.attribution).toBeNull()
	})
})

describe("layer coverage IO", () => {
	it("round-trips cells and returns undefined for unsurveyed cells", async () => {
		using db = await openschemadb()

		await writeLayerCoverage(db, [
			{ h3Cell: 1001, completeness: 0.9, observedRows: 240 },
			{ h3Cell: 1002, completeness: 0.1, observedRows: 3 },
		])

		await expect(readLayerCoverage(db, 1001)).resolves.toEqual({
			h3Cell: 1001,
			completeness: 0.9,
			basis: CoverageBasis.SourcePresent,
			observedRows: 240,
		})

		// An unsurveyed cell reads as `undefined`, which means unknown coverage.
		await expect(readLayerCoverage(db, 9999)).resolves.toBeNull()
	})

	it("distinguishes a surveyed-and-empty cell from an unsurveyed one", async () => {
		using db = await openschemadb()
		await writeLayerCoverage(db, [{ h3Cell: 1003, completeness: 0, observedRows: 0 }])

		await expect(readLayerCoverage(db, 1003)).resolves.toEqual({
			h3Cell: 1003,
			completeness: 0,
			basis: CoverageBasis.SourcePresent,
			observedRows: 0,
		})
	})

	it("chunks inserts past a single statement's bound-variable limit", async () => {
		using db = await openschemadb()
		// The cell count fills two insert batches and part of a third.
		const cellCount = COVERAGE_INSERT_BATCH * 2 + 17

		const cells = Array.from({ length: cellCount }, (_, i) => ({
			h3Cell: i,
			completeness: i / cellCount,
			observedRows: i,
		}))

		await writeLayerCoverage(db, cells)

		await expect(readLayerCoverage(db, 0)).resolves.toEqual({
			h3Cell: 0,
			completeness: 0,
			basis: CoverageBasis.SourcePresent,
			observedRows: 0,
		})

		const midSecondBatch = COVERAGE_INSERT_BATCH + Math.floor(COVERAGE_INSERT_BATCH / 2)

		await expect(readLayerCoverage(db, midSecondBatch)).resolves.toEqual({
			h3Cell: midSecondBatch,
			completeness: midSecondBatch / cellCount,
			basis: CoverageBasis.SourcePresent,
			observedRows: midSecondBatch,
		})

		const lastCell = cellCount - 1

		await expect(readLayerCoverage(db, lastCell)).resolves.toEqual({
			h3Cell: lastCell,
			completeness: lastCell / cellCount,
			basis: CoverageBasis.SourcePresent,
			observedRows: lastCell,
		})

		await expect(readLayerCoverage(db, cellCount + 1000)).resolves.toBeNull()
	})
})

describe("coverage cell invariants", () => {
	it("round-trips an exclusion-grade cell and answers supportsExclusion for it", async () => {
		using db = await openschemadb()

		await writeLayerCoverage(db, [
			{ h3Cell: 7, completeness: 0.6665, basis: CoverageBasis.Surveyed, observedRows: 0 },
			{ h3Cell: 8, completeness: 1, basis: CoverageBasis.Designated, observedRows: 3 },
			{ h3Cell: 9, completeness: 1, basis: CoverageBasis.SourcePresent, observedRows: 3 },
		])

		expect(supportsExclusion((await readLayerCoverage(db, 7))!)).toBe(true)
		expect(supportsExclusion((await readLayerCoverage(db, 8))!)).toBe(true)
		expect(supportsExclusion((await readLayerCoverage(db, 9))!)).toBe(false)
	})

	it("refuses a completeness outside [0, 1] at write time", async () => {
		using db = await openschemadb()

		await expect(writeLayerCoverage(db, [{ h3Cell: 1, completeness: 1.5, observedRows: 1 }])).rejects.toThrow(
			/completeness/
		)

		await expect(writeLayerCoverage(db, [{ h3Cell: 1, completeness: -0.1, observedRows: 1 }])).rejects.toThrow(
			/completeness/
		)

		await expect(writeLayerCoverage(db, [{ h3Cell: 1, completeness: Number.NaN, observedRows: 1 }])).rejects.toThrow(
			/completeness/
		)
	})

	it("refuses an unknown basis at write time", async () => {
		using db = await openschemadb()

		const offInterface: Omit<CoverageCell, "basis"> & { basis: string } = {
			h3Cell: 1,
			completeness: 1,
			basis: "vibes",
			observedRows: 1,
		}

		await expect(writeLayerCoverage(db, [offInterface as CoverageCell])).rejects.toThrow(/unknown basis/)
	})

	it("refuses a negative or fractional observed-row count", async () => {
		using db = await openschemadb()

		await expect(writeLayerCoverage(db, [{ h3Cell: 1, completeness: 1, observedRows: -1 }])).rejects.toThrow(
			/observedRows/
		)

		await expect(writeLayerCoverage(db, [{ h3Cell: 1, completeness: 1, observedRows: 1.5 }])).rejects.toThrow(
			/observedRows/
		)
	})

	it("refuses the whole batch rather than writing the well-formed half", async () => {
		using db = await openschemadb()

		await expect(
			writeLayerCoverage(db, [
				{ h3Cell: 1, completeness: 1, observedRows: 1 },
				{ h3Cell: 2, completeness: 9, observedRows: 1 },
			])
		).rejects.toThrow(/completeness/)

		await expect(readLayerCoverage(db, 1)).resolves.toBeNull()
	})

	it("refuses a corrupted row at READ time too", async () => {
		using db = await openschemadb()

		await writeLayerCoverage(db, [{ h3Cell: 5, completeness: 0.5, basis: CoverageBasis.Surveyed, observedRows: 2 }])

		// Raw SQL bypasses the writer's validation to store an invalid row.
		await sql`update layer_coverage set completeness = 4.2 where h3_cell = 5`.execute(db)

		await expect(readLayerCoverage(db, 5)).rejects.toThrow(/completeness/)
	})
})

describe("SpineKeys.street — the third layer shape", () => {
	it("accepts a street spine as satisfying the at-least-one rule", async () => {
		// Situs extracts are keyed by street.
		const db = await openschemadb()

		await expect(
			writeLayerManifest(db, { ...MANIFEST, spineKeys: { street: { column: "street_norm" } } })
		).resolves.toBeUndefined()
	})
})

describe("manifestSourceNames", () => {
	it("drops a version and a scope, and keeps a URL a build recorded as its source", () => {
		expect(manifestSourceNames("admin-global-priority@2026-11-18+openstreetmap:de")).toEqual([
			"admin-global-priority",
			"openstreetmap",
		])

		// The undersea build records its feature service's URL, and a scope split at its scheme would leave `https`.
		expect(manifestSourceNames("https://services2.arcgis.com/x/FeatureServer")).toEqual([
			"https://services2.arcgis.com/x/FeatureServer",
		])
	})
})

describe("manifestTransformationValue", () => {
	it("extracts prefixed stamps and returns null for absent or 'none' markers", () => {
		const stamps = ["poi_md5:abcd1234", "polygons_md5:none", "taxonomy_version:2026-12"]

		expect(manifestTransformationValue(stamps, "poi_md5:")).toBe("abcd1234")
		expect(manifestTransformationValue(stamps, "polygons_md5:")).toBeNull()
		expect(manifestTransformationValue(stamps, "admin_md5:")).toBeNull()
		expect(manifestTransformationValue(null, "poi_md5:")).toBeNull()
	})
})
