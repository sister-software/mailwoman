// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { temporaryDirectory } from "#fs/temporary"
import {
	compareOSMPlanetCoverage,
	createOSMPlanetReleaseManifest,
	OSM_PLANET_RETENTION_COUNT,
	osmPlanetArtifactKey,
	OSMPlanetArtifactKind,
	osmPlanetReleaseManifestKey,
	parseOSMPlanetReleaseManifest,
	upsertOSMPlanetArtifact,
} from "#layers/planet/release"
import {
	readOSMPlanetReleaseManifest,
	recordOSMPlanetArtifact,
	writeOSMPlanetReleaseManifest,
} from "#layers/planet/release/io"

const PLANET_SHA = "a".repeat(64)
const ARTIFACT_SHA = "b".repeat(64)
const OTHER_SHA = "c".repeat(64)
const CREATED_AT = "2026-12-04T08:00:00.000Z"

describe("planet release manifest schema and merge helpers", () => {
	test("validates a complete manifest and preserves deterministic artifact ordering", () => {
		const manifest = createOSMPlanetReleaseManifest({
			planetDate: "2026-12-04",
			planetSHA256: PLANET_SHA,
			createdAt: CREATED_AT,
			previousPlanetDate: "2026-11-01",
			artifacts: [
				{
					kind: OSMPlanetArtifactKind.Places,
					path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Places),
					sha256: ARTIFACT_SHA,
					bytes: 4096,
					rowCount: 120,
					coverageSummary: {
						US: { rowCount: 80, coverageRatio: 0.99 },
						GB: { rowCount: 40, coverageRatio: 0.98 },
					},
				},
				{
					kind: OSMPlanetArtifactKind.Address,
					country: "DE",
					path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Address, { country: "de" }),
					sha256: OTHER_SHA,
					bytes: 8192,
					rowCount: 500,
					coverageSummary: { DE: { rowCount: 500 } },
				},
			],
		})

		expect(manifest.retentionCount).toBe(OSM_PLANET_RETENTION_COUNT)
		expect(manifest.artifacts.map((entry) => entry.kind)).toEqual(["address", "places"])
		expect(Object.keys(manifest.artifacts[1]!.coverageSummary!)).toEqual(["GB", "US"])
	})

	test("rejects invalid dates, hashes, retention counts, paths, and duplicate artifacts", () => {
		const base = {
			planetDate: "2026-12-04",
			planetSHA256: PLANET_SHA,
			createdAt: CREATED_AT,
			previousPlanetDate: "2026-11-01",
			retentionCount: 1,
			artifacts: [],
		}

		expect(() => parseOSMPlanetReleaseManifest({ ...base, planetDate: "2026-02-30" })).toThrow(/YYYY-MM-DD/)
		expect(() => parseOSMPlanetReleaseManifest({ ...base, planetSHA256: "deadbeef" })).toThrow(/64 lowercase hex/)
		expect(() => parseOSMPlanetReleaseManifest({ ...base, previousPlanetDate: "2026-12-04" })).toThrow(/earlier/)
		expect(() => parseOSMPlanetReleaseManifest({ ...base, retentionCount: 0 })).toThrow(/at least 1/)

		const validArtifact = {
			kind: OSMPlanetArtifactKind.Places,
			path: "osm-places/planet-2026-12-04/places-osm.db",
			sha256: ARTIFACT_SHA,
			bytes: 100,
			rowCount: 10,
		}

		expect(() => parseOSMPlanetReleaseManifest({ ...base, artifacts: [validArtifact, validArtifact] })).toThrow(
			/duplicate artifact path/
		)

		expect(() =>
			parseOSMPlanetReleaseManifest({
				...base,
				artifacts: [{ ...validArtifact, path: "/leading-slash.db" }],
			})
		).toThrow(/relative forward-slash path/)

		expect(() =>
			parseOSMPlanetReleaseManifest({
				...base,
				artifacts: [{ ...validArtifact, country: "de" }],
			})
		).toThrow(/uppercase ISO alpha-2/)

		expect(() =>
			parseOSMPlanetReleaseManifest({
				...base,
				artifacts: [{ ...validArtifact, coverageSummary: { US: { rowCount: 10, coverageRatio: 1.5 } } }],
			})
		).toThrow(/in \[0, 1\]/)
	})

	test("upsertOSMPlanetArtifact replaces by path without losing sibling artifacts", () => {
		const initial = createOSMPlanetReleaseManifest({
			planetDate: "2026-12-04",
			planetSHA256: PLANET_SHA,
			createdAt: CREATED_AT,
			artifacts: [
				{
					kind: OSMPlanetArtifactKind.Address,
					country: "DE",
					path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Address, { country: "de" }),
					sha256: ARTIFACT_SHA,
					bytes: 1000,
					rowCount: 10,
				},
			],
		})

		const withPlaces = upsertOSMPlanetArtifact(initial, {
			kind: OSMPlanetArtifactKind.Places,
			path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Places),
			sha256: OTHER_SHA,
			bytes: 2000,
			rowCount: 20,
		})

		expect(withPlaces.artifacts).toHaveLength(2)

		const replaced = upsertOSMPlanetArtifact(
			withPlaces,
			{
				kind: OSMPlanetArtifactKind.Address,
				country: "DE",
				path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Address, { country: "de" }),
				sha256: OTHER_SHA,
				bytes: 1500,
				rowCount: 15,
			},
			"2026-12-04T09:00:00.000Z"
		)

		expect(replaced.createdAt).toBe("2026-12-04T09:00:00.000Z")
		expect(replaced.artifacts).toHaveLength(2)
		expect(replaced.artifacts[0]!.rowCount).toBe(15)
		expect(replaced.artifacts[1]!.kind).toBe(OSMPlanetArtifactKind.Places)
	})

	test("derives canonical bucket keys for every artifact kind", () => {
		expect(osmPlanetReleaseManifestKey("2026-08-03")).toBe("osm-planet/2026-08-03/release.json")

		expect(osmPlanetArtifactKey("2026-08-03", OSMPlanetArtifactKind.Places)).toBe(
			"osm-places/planet-2026-08-03/places-osm.db"
		)

		expect(osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Staging)).toBe(
			"osm-planet/2026-12-04/staging/manifest.json"
		)

		expect(osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Address, { country: "DE" })).toBe(
			"osm-planet/2026-12-04/address/address-points-de.db"
		)

		expect(osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Street, { country: "GB" })).toBe(
			"osm-planet/2026-12-04/street/gb/streets.db"
		)

		expect(osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Street)).toBe(
			"osm-planet/2026-12-04/street/streets.db"
		)

		expect(osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.POI)).toBe("osm-planet/2026-12-04/poi/poi-osm.db")

		expect(osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Feature)).toBe(
			"osm-planet/2026-12-04/feature/features.db"
		)

		expect(osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Tiles)).toBe(
			"osm-planet/2026-12-04/tiles/planet-2026-12-04.pmtiles"
		)

		expect(() => osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Address)).toThrow(/require a country/)
	})

	test("compareOSMPlanetCoverage detects country rowCount and coverageRatio drops above threshold", () => {
		const previous = createOSMPlanetReleaseManifest({
			planetDate: "2026-11-01",
			planetSHA256: PLANET_SHA,
			createdAt: "2026-11-01T00:00:00.000Z",
			artifacts: [
				{
					kind: OSMPlanetArtifactKind.Places,
					path: osmPlanetArtifactKey("2026-11-01", OSMPlanetArtifactKind.Places),
					sha256: ARTIFACT_SHA,
					bytes: 1000,
					rowCount: 1000,
					coverageSummary: {
						US: { rowCount: 500, coverageRatio: 0.95 },
						DE: { rowCount: 500, coverageRatio: 0.95 },
					},
				},
			],
		})

		const currentWithinMargin = createOSMPlanetReleaseManifest({
			planetDate: "2026-12-04",
			planetSHA256: OTHER_SHA,
			createdAt: CREATED_AT,
			previousPlanetDate: "2026-11-01",
			artifacts: [
				{
					kind: OSMPlanetArtifactKind.Places,
					path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Places),
					sha256: ARTIFACT_SHA,
					bytes: 1000,
					rowCount: 990,
					coverageSummary: {
						US: { rowCount: 495, coverageRatio: 0.94 },
						DE: { rowCount: 495, coverageRatio: 0.95 },
					},
				},
			],
		})

		expect(compareOSMPlanetCoverage(currentWithinMargin, previous, 0.02)).toEqual([])

		const currentRegressed = createOSMPlanetReleaseManifest({
			planetDate: "2026-12-04",
			planetSHA256: OTHER_SHA,
			createdAt: CREATED_AT,
			previousPlanetDate: "2026-11-01",
			artifacts: [
				{
					kind: OSMPlanetArtifactKind.Places,
					path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Places),
					sha256: ARTIFACT_SHA,
					bytes: 1000,
					rowCount: 950,
					coverageSummary: {
						US: { rowCount: 450, coverageRatio: 0.9 },
					},
				},
			],
		})

		const drops = compareOSMPlanetCoverage(currentRegressed, previous, 0.02)

		expect(drops.map((drop) => `${drop.country}:${drop.metric}`)).toEqual([
			"DE:coverageRatio",
			"DE:rowCount",
			"US:coverageRatio",
			"US:rowCount",
		])
	})

	test("reads, writes, and merges release.json on disk while refusing mismatched planet metadata", async () => {
		await using dir = await temporaryDirectory("mw-planet-release-")
		const manifestPath = dir.path("osm-planet", "2026-12-04", "release.json")

		const first = await recordOSMPlanetArtifact(manifestPath, {
			planetDate: "2026-12-04",
			planetSHA256: PLANET_SHA,
			createdAt: CREATED_AT,
			previousPlanetDate: "2026-11-01",
			artifact: {
				kind: OSMPlanetArtifactKind.Address,
				country: "DE",
				path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Address, { country: "de" }),
				sha256: ARTIFACT_SHA,
				bytes: 1234,
				rowCount: 42,
				coverageSummary: { DE: { rowCount: 42 } },
			},
		})

		expect(first.artifacts).toHaveLength(1)

		const second = await recordOSMPlanetArtifact(manifestPath, {
			planetDate: "2026-12-04",
			planetSHA256: PLANET_SHA,
			createdAt: "2026-12-04T09:00:00.000Z",
			artifact: {
				kind: OSMPlanetArtifactKind.Places,
				path: osmPlanetArtifactKey("2026-12-04", OSMPlanetArtifactKind.Places),
				sha256: OTHER_SHA,
				bytes: 4321,
				rowCount: 99,
			},
		})

		expect(second.artifacts).toHaveLength(2)

		const reread = await readOSMPlanetReleaseManifest(manifestPath)

		expect(reread).toEqual(second)

		await expect(
			recordOSMPlanetArtifact(manifestPath, {
				planetDate: "2026-12-05",
				planetSHA256: PLANET_SHA,
				createdAt: CREATED_AT,
				artifact: second.artifacts[0]!,
			})
		).rejects.toThrow(/cannot merge planetDate/)

		await expect(
			recordOSMPlanetArtifact(manifestPath, {
				planetDate: "2026-12-04",
				planetSHA256: OTHER_SHA,
				createdAt: CREATED_AT,
				artifact: second.artifacts[0]!,
			})
		).rejects.toThrow(/cannot merge planetSHA256/)

		const copyPath = dir.path("copy.json")

		await writeOSMPlanetReleaseManifest(copyPath, reread)
		await expect(readOSMPlanetReleaseManifest(copyPath)).resolves.toEqual(reread)
	})
})
