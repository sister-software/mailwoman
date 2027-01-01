// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CoverageBasis } from "@mailwoman/evidence"
import { LayerTier } from "@mailwoman/license/publication"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { type LayerManifest, writeLayerCoverage, writeLayerManifest } from "#layers/manifest"
import { CoverageQuestionKind, CoverageUnanswerableReason, createLayerCoverageProvider } from "#layers/provider"
import {
	createLayerCoverageTable,
	createLayerManifestTable,
	LayerFreshnessPolicy,
	type layerschemadatabase,
} from "#layers/schema"

function sampleManifest(overrides: Partial<LayerManifest> = {}): LayerManifest {
	return {
		name: "os-open-uprn",
		version: "2026-08",
		schemaVersion: 1,
		tier: LayerTier.BuildLocal,
		license: "OGL-UK-3.0",
		attribution: "Contains Ordnance Survey data.",
		source: "os-open-uprn",
		sourceVintage: "2026-08",
		buildCmd: "provider.test.ts",
		buildSHA: "fixture",
		freshnessPolicy: LayerFreshnessPolicy.Sealed,
		spineKeys: { h3: { column: "h3_cell", resolution: 9 } },
		createdAt: "2026-08-18T00:00:00.000Z",
		sourceRecords: null,
		countries: ["GB"],
		...overrides,
	}
}

describe("createLayerCoverageProvider", () => {
	it("answers unit_existence for a designated country and cell, and refuses uncovered countries", async () => {
		using db = DatabaseClient.temp<layerschemadatabase>()
		await createLayerManifestTable(db)
		await createLayerCoverageTable(db)
		await writeLayerManifest(db, sampleManifest({ countries: ["GB"] }))
		await writeLayerCoverage(db, [{ h3Cell: 101, completeness: 1, basis: CoverageBasis.Designated, observedRows: 4 }])

		const provider = createLayerCoverageProvider()

		const gb = await provider.answer(db, {
			kind: CoverageQuestionKind.UnitExistence,
			country: "GB",
			h3Cell: 101,
		})

		expect(gb.answerable).toBe(true)

		if (gb.answerable) {
			expect(gb.basis).toBe(CoverageBasis.Designated)
			expect(gb.supportsExclusion).toBe(true)
			expect(gb.occupiedCells).toBe(1)
			expect(gb.coveredCountries).toEqual(["GB"])
		}

		const fr = await provider.answer(db, {
			kind: CoverageQuestionKind.UnitExistence,
			country: "FR",
			h3Cell: 101,
		})

		expect(fr).toMatchObject({
			answerable: false,
			reason: CoverageUnanswerableReason.CountryUncovered,
		})

		const missingCell = await provider.answer(db, {
			kind: CoverageQuestionKind.UnitExistence,
			country: "GB",
			h3Cell: 999,
		})

		expect(missingCell).toMatchObject({
			answerable: false,
			reason: CoverageUnanswerableReason.CellUncovered,
		})
	})

	it("reports unanswerable with manifest_missing when layer_manifest is absent", async () => {
		using db = DatabaseClient.temp<layerschemadatabase>()
		const provider = createLayerCoverageProvider()

		const answer = await provider.answer(db, {
			kind: CoverageQuestionKind.UnitExistence,
			country: "GB",
		})

		expect(answer).toMatchObject({
			answerable: false,
			reason: CoverageUnanswerableReason.ManifestMissing,
			manifest: null,
		})
	})

	it("reports country_scope_unstated when a unit_existence manifest omits countries", async () => {
		using db = DatabaseClient.temp<layerschemadatabase>()
		await createLayerManifestTable(db)
		await createLayerCoverageTable(db)
		await writeLayerManifest(db, sampleManifest({ countries: null }))
		await writeLayerCoverage(db, [{ h3Cell: 101, completeness: 1, basis: CoverageBasis.Designated, observedRows: 1 }])

		const provider = createLayerCoverageProvider()

		const answer = await provider.answer(db, {
			kind: CoverageQuestionKind.UnitExistence,
			country: "GB",
			h3Cell: 101,
		})

		expect(answer).toMatchObject({
			answerable: false,
			reason: CoverageUnanswerableReason.CountryScopeUnstated,
		})
	})

	it("answers poi_category_aggregation on source_present layers with supportsExclusion false", async () => {
		using db = DatabaseClient.temp<layerschemadatabase>()
		await createLayerManifestTable(db)
		await createLayerCoverageTable(db)

		await writeLayerManifest(
			db,
			sampleManifest({
				name: "poi",
				tier: LayerTier.Shipped,
				license: "CDLA-Permissive-2.0",
				source: "overture-places",
				countries: null,
			})
		)

		await writeLayerCoverage(db, [
			{ h3Cell: 10, completeness: 1, basis: CoverageBasis.SourcePresent, observedRows: 50 },
			{ h3Cell: 11, completeness: 1, basis: CoverageBasis.SourcePresent, observedRows: 25 },
		])

		const provider = createLayerCoverageProvider()

		const answer = await provider.answer(db, {
			kind: CoverageQuestionKind.POICategoryAggregation,
			country: "GB",
		})

		expect(answer.answerable).toBe(true)

		if (answer.answerable) {
			expect(answer.basis).toBe(CoverageBasis.SourcePresent)
			expect(answer.supportsExclusion).toBe(false)
			expect(answer.occupiedCells).toBe(2)
			expect(answer.coveredCountries).toBeNull()
		}
	})
})
