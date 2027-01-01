// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerCoverage, readLayerManifest } from "@mailwoman/core/layers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import { describe, expect, it } from "vitest"

import { buildFeatureCollectionDatabase, type FeatureCollectionDatabase } from "#tools/staging/feature"
import type { StagingFeatureRow } from "#tools/staging/types"

async function* streamOf<T>(items: readonly T[]): AsyncGenerator<T> {
	yield* items
}

const PROVENANCE = {
	filename: "luxembourg-latest.osm.pbf",
	sourceURL: "https://download.geofabrik.de/europe/luxembourg-latest.osm.pbf",
	sourceSHA256: "d".repeat(64),
	snapshotDate: "2026-12-03",
}

describe("buildFeatureCollectionDatabase", () => {
	it("builds a sealed power feature-collection database with clustered H3 PK, wof_ids, manifest, and coverage", async () => {
		await using dir = await temporaryDirectory("staging-feature-")
		const out = dir.path("power.db")

		const rows: StagingFeatureRow[] = [
			{
				collection: "power",
				elementType: "way",
				elementID: 101,
				geometryKind: "polygon",
				country: "LU",
				name: "Poste de Heisdorf",
				kindTag: "power=substation",
				lat: 49.6712,
				lon: 6.1432,
				bboxW: 6.142,
				bboxS: 49.67,
				bboxE: 6.144,
				bboxN: 49.672,
				tagsJSON: '{"power":"substation","voltage":"220000"}',
				wofIDs: [101_751_765, 85_685_827],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			},
			{
				collection: "power",
				elementType: "node",
				elementID: 102,
				geometryKind: "point",
				country: "LU",
				name: null,
				kindTag: "power=tower",
				lat: 49.6725,
				lon: 6.145,
				bboxW: 6.145,
				bboxS: 49.6725,
				bboxE: 6.145,
				bboxN: 49.6725,
				tagsJSON: '{"power":"tower"}',
				wofIDs: [101_751_765],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			},
			{
				collection: "railway",
				elementType: "node",
				elementID: 103,
				geometryKind: "point",
				country: "LU",
				name: "Cents-Hamm",
				kindTag: "railway=station",
				lat: 49.615,
				lon: 6.166,
				bboxW: 6.166,
				bboxS: 49.615,
				bboxE: 6.166,
				bboxN: 49.615,
				tagsJSON: '{"railway":"station"}',
				wofIDs: [101_751_765],
				wofBasis: "boundary",
				concordedWOFID: null,
				concordanceBasis: null,
			},
		]

		const result = await buildFeatureCollectionDatabase({
			collection: "power",
			rows: streamOf(rows),
			out,
			sourceScope: "lu",
			release: "2026-12-03",
			createdAt: "2026-12-04T07:00:00.000Z",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			buildCmd: "node build-from-staging.run.ts",
			provenance: PROVENANCE,
		})

		expect(result).toMatchObject({
			collection: "power",
			rows: 2,
			skipped: 0,
			wofLinks: 3,
			byKindTag: { "power=substation": 1, "power=tower": 1 },
			countries: { LU: 2 },
		})

		using db = new DatabaseClient<FeatureCollectionDatabase>(out, { readOnly: true })

		const manifest = await readLayerManifest(db)

		expect(manifest).toMatchObject({
			name: "osm-feature-power",
			tier: "build-local",
			license: "ODbL-1.0",
			source: "openstreetmap:lu",
			sourceFilename: PROVENANCE.filename,
			sourceSHA256: PROVENANCE.sourceSHA256,
		})

		const cell = shortCellToInt(cellToParent(latLngToCell(49.6712, 6.1432, 9), 6))
		const coverage = await readLayerCoverage(db, cell)

		expect(coverage).toMatchObject({ h3Cell: cell, basis: "source_present", observedRows: 2 })

		const places = db.prepare("SELECT rowid_key, place_id FROM feature_place ORDER BY rowid_key, place_id").all()

		expect(places).toHaveLength(3)
	})
})
