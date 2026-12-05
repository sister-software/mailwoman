// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	CODEPOINT_ID_BASE,
	GEONAMES_ID_BASE,
	GEONAMES_INTL_POSTAL_ID_BASE,
	GEONAMES_POSTAL_ID_BASE,
	OVERTURE_ID_BASE,
	OVERTURE_POSTAL_ID_BASE,
} from "@mailwoman/core/resolver/synthetic-id-ranges"
import { describe, expect, it } from "vitest"

import { placeIDProvenance, PlaceIDSource, syntheticIDNote } from "#dev-mcp/lookup/place-id-provenance"

describe("placeIDProvenance", () => {
	it("classifies a real WOF id and links it", () => {
		const provenance = placeIDProvenance(890_463_199)

		expect(provenance.id_source).toBe(PlaceIDSource.WOF)
		expect(provenance.wof_id).toBe(890_463_199)
		expect(provenance.wof_url).toBe(`https://spelunker.whosonfirst.org/id/${890_463_199}`)
	})

	it("classifies the Overture-minted ids that LOOK like WOF ids", () => {
		// Turkey has no WOF repo, so both ids come from the Overture divisions backfill and neither resolves on spelunker.
		for (const id of [8_114_738_869_649, 8_837_168_432_019]) {
			const provenance = placeIDProvenance(id)

			expect(provenance.id_source).toBe(PlaceIDSource.Overture)
			expect(provenance.wof_id).toBeNull()
			expect(provenance.wof_url).toBeNull()
		}
	})

	it("separates the GeoNames, Code-Point, and Overture postcode ranges", () => {
		expect(placeIDProvenance(GEONAMES_ID_BASE).id_source).toBe(PlaceIDSource.GeoNames)
		expect(placeIDProvenance(GEONAMES_POSTAL_ID_BASE).id_source).toBe(PlaceIDSource.GeoNamesPostal)
		expect(placeIDProvenance(CODEPOINT_ID_BASE).id_source).toBe(PlaceIDSource.CodePoint)
		expect(placeIDProvenance(OVERTURE_POSTAL_ID_BASE).id_source).toBe(PlaceIDSource.OverturePostal)
		expect(placeIDProvenance(GEONAMES_INTL_POSTAL_ID_BASE).id_source).toBe(PlaceIDSource.GeoNamesIntlPostal)
	})

	it("puts each boundary in the band that starts at it, with no gap", () => {
		// A ladder with the wrong comparison misclassifies these boundary ids.
		// The test asserts them rather than sampling.
		expect(placeIDProvenance(OVERTURE_ID_BASE).id_source).toBe(PlaceIDSource.Overture)
		expect(placeIDProvenance(OVERTURE_ID_BASE - 1).id_source).toBe(PlaceIDSource.WOF)
		expect(placeIDProvenance(GEONAMES_ID_BASE - 1).id_source).toBe(PlaceIDSource.Overture)
		expect(placeIDProvenance(GEONAMES_POSTAL_ID_BASE - 1).id_source).toBe(PlaceIDSource.GeoNames)
	})

	it("keeps the bases ascending, since the ladder assumes it", () => {
		expect(OVERTURE_ID_BASE).toBeLessThan(GEONAMES_ID_BASE)
		expect(GEONAMES_ID_BASE).toBeLessThan(GEONAMES_POSTAL_ID_BASE)
	})
})

describe("syntheticIDNote", () => {
	it("is absent when every id is a real WOF id", () => {
		expect(syntheticIDNote([890_463_199, 101_750_505])).toBeNull()
	})

	it("names the counts per source on a mixed set", () => {
		const note = syntheticIDNote([890_463_199, 8_114_738_869_649, 8_837_168_432_019, GEONAMES_ID_BASE])

		expect(note).toContain("2 overture")
		expect(note).toContain("1 geonames")
		expect(note).toContain("spelunker")
	})

	it("is absent for an empty set rather than claiming a clean one", () => {
		expect(syntheticIDNote([])).toBeNull()
	})
})
