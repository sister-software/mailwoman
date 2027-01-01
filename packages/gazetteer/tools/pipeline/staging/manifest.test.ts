// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { describe, expect, it } from "vitest"

import {
	BoundaryRegressionError,
	checkBoundaryRegressions,
	readWOFAssignmentManifest,
	summarizeBasisCounts,
	summarizeConcordanceCounts,
	type WOFAssignmentManifest,
	writeWOFAssignmentManifest,
} from "#tools/pipeline/staging/manifest"

describe("staging assignment manifest and regression check", () => {
	it("computes basis and concordance shares accurately", () => {
		expect(summarizeBasisCounts({ rows: 200, boundary: 180, bbox: 15, none: 5 })).toEqual({
			rows: 200,
			boundary: 180,
			bbox: 15,
			none: 5,
			boundaryShare: 0.9,
			bboxShare: 0.075,
			noneShare: 0.025,
		})

		expect(
			summarizeConcordanceCounts({
				placeRows: 100,
				withWikidataTag: 50,
				withINSEETag: 20,
				matchedTotal: 45,
				matchedWikidata: 40,
				matchedINSEE: 5,
			})
		).toEqual({
			placeRows: 100,
			withWikidataTag: 50,
			withINSEETag: 20,
			matchedTotal: 45,
			matchedWikidata: 40,
			matchedINSEE: 5,
			matchedShare: 0.45,
			wikidataHitShare: 0.8,
			inseeHitShare: 0.25,
		})
	})

	it("flags countries whose boundary-hit share drops past maxBoundaryDropPP and skips xx or small partitions", () => {
		const makeCountry = (rows: number, boundary: number) => ({
			...summarizeBasisCounts({ rows, boundary, bbox: rows - boundary, none: 0 }),
			placesLoaded: 10,
			placesWithBoundary: 10,
			byKind: {},
			concordance: summarizeConcordanceCounts({
				placeRows: 0,
				withWikidataTag: 0,
				withINSEETag: 0,
				matchedTotal: 0,
				matchedWikidata: 0,
				matchedINSEE: 0,
			}),
		})

		const previous = {
			byCountry: {
				lu: makeCountry(1000, 950),
				fr: makeCountry(500, 450),
				de: makeCountry(50, 45),
				xx: makeCountry(200, 100),
			},
		}

		const current = {
			byCountry: {
				lu: makeCountry(1000, 945), // -0.5 pp: allowed under 1.0 pp
				fr: makeCountry(500, 430), // -4.0 pp: regressed!
				de: makeCountry(50, 10), // below minCountryRows = 100: ignored
				xx: makeCountry(200, 0), // unknown partition: ignored
			},
		}

		const regressions = checkBoundaryRegressions(previous, current, 1, 100)

		expect(regressions).toHaveLength(1)

		expect(regressions[0]).toMatchObject({
			country: "fr",
			previousShare: 0.9,
			currentShare: 0.86,
			dropPP: 4,
		})

		const err = new BoundaryRegressionError(regressions, 1)

		expect(err.message).toContain("fr: 90.00% -> 86.00% (-4.00 pp")
	})

	it("round-trips wof-assignment-manifest.json atomically", async () => {
		await using dir = await temporaryDirectory("wof-manifest-")
		const emptyBasis = summarizeBasisCounts({ rows: 0, boundary: 0, bbox: 0, none: 0 })

		const emptyConc = summarizeConcordanceCounts({
			placeRows: 0,
			withWikidataTag: 0,
			withINSEETag: 0,
			matchedTotal: 0,
			matchedWikidata: 0,
			matchedINSEE: 0,
		})

		const manifest: WOFAssignmentManifest = {
			schemaVersion: 1,
			generatedAt: "2026-12-04T07:00:00.000Z",
			stagingDir: "/tmp/in",
			outDir: dir.path().toString(),
			candidatePath: "/tmp/candidate.db",
			boundariesPath: "/tmp/wof-polygons.db",
			adminPath: null,
			duckdbMemoryLimitBytes: 1024 * 1024 * 512,
			totals: emptyBasis,
			byKind: { address: emptyBasis },
			byCountry: {},
			concordanceTotals: emptyConc,
			regressionCheck: {
				previousManifestPath: null,
				maxBoundaryDropPP: null,
				minCountryRows: 100,
				passed: true,
				regressions: [],
			},
		}

		const path = await writeWOFAssignmentManifest(dir.path(), manifest)
		const reloaded = await readWOFAssignmentManifest(path)

		expect(reloaded).toEqual(manifest)
	})
})
