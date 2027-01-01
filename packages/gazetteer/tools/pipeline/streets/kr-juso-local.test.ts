// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type layerschemadatabase, readLayerManifest } from "@mailwoman/core/layers"
import {
	assertPublishable,
	assertTierMatchesLicense,
	LayerTier,
	refusalsForPublication,
} from "@mailwoman/license/publication"
import { ObligationRefusal, obligationFindings } from "@mailwoman/license/refusals"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { STREET_BUILD_ADAPTER_IDS } from "#tools/pipeline/streets/build"
import {
	buildKRJusoLocalStreets,
	epsg5179ToWGS84,
	KR_JUSO_LOCAL_ADAPTER_ID,
	KR_JUSO_LOCAL_LICENSE,
	krJusoLocalStreetAdapter,
	krJusoLocalStreetLayerManifest,
} from "#tools/pipeline/streets/kr-juso-local"
import { makeSyntheticCandidateDB } from "#tools/pipeline/streets/test-kit"

describe("kr-juso-local street adapter", () => {
	it("stamps tier build-local and LicenseRef-KR-Juso-Coordinates-Domestic-Only, admitted locally and refused for publication", () => {
		const manifest = krJusoLocalStreetLayerManifest({
			release: "2026-12",
			region: "kr",
			buildCmd: "local-kr-build",
			buildSHA: "abc1234",
			createdAt: "2026-12-10T00:00:00.000Z",
		})

		expect(manifest.tier).toBe(LayerTier.BuildLocal)
		expect(manifest.license).toBe(KR_JUSO_LOCAL_LICENSE)
		expect(manifest.license).toBe("LicenseRef-KR-Juso-Coordinates-Domestic-Only")

		// Admitted at build-local.
		expect(() =>
			assertTierMatchesLicense({ tier: manifest.tier, license: manifest.license }, "kr-juso-local")
		).not.toThrow()

		// Refused if anyone attempts to stamp shipped.
		expect(() =>
			assertTierMatchesLicense({ tier: LayerTier.Shipped, license: manifest.license }, "kr-juso-local")
		).toThrow(/carries data-residency.*cannot be tier "shipped"/u)

		// Refused for public publication / bundle staging.
		const subject = {
			name: manifest.name,
			tier: manifest.tier,
			license: manifest.license,
			publishedAs: "streets/kr/2026-12/streets.db",
		}

		const refusals = refusalsForPublication([subject])

		expect(refusals).toHaveLength(1)
		expect(refusals[0]?.field).toBe("tier")
		expect(() => assertPublishable([subject])).toThrow(/only shipped permits publication/u)

		// Even if someone manually tampered tier to shipped, license refusal still blocks publication.
		const tamperedRefusals = refusalsForPublication([{ ...subject, tier: LayerTier.Shipped }])

		expect(
			tamperedRefusals.some((refusal) => refusal.field === "license" && /data-residency/u.test(refusal.reason))
		).toBe(true)

		// DataResidency refusal class flags LicenseRef-KR-Juso-Coordinates-Domestic-Only.
		const findings = obligationFindings(manifest.license, [ObligationRefusal.DataResidency])

		expect(findings).toEqual([
			{
				refusal: ObligationRefusal.DataResidency,
				identifier: "LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				reason: "LicenseRef-KR-Juso-Coordinates-Domestic-Only carries data-residency",
			},
		])

		// Excluded from public shipped adapter registry.
		expect(STREET_BUILD_ADAPTER_IDS).not.toContain(KR_JUSO_LOCAL_ADAPTER_ID)
		expect(krJusoLocalStreetAdapter.country).toBe("KR")
		expect(krJusoLocalStreetAdapter.license).toBe(KR_JUSO_LOCAL_LICENSE)
	})

	it("projects EPSG:5179 Korea 2000 / Unified CS coordinates to WGS84 accurately", () => {
		const origin = epsg5179ToWGS84(1_000_000, 2_000_000)

		expect(origin).not.toBeNull()
		expect(origin!.lat).toBeCloseTo(38, 6)
		expect(origin!.lon).toBeCloseTo(127.5, 6)

		// Seoul City Hall area in EPSG:5179 (~953931 E, ~1952053 N -> ~37.5665 N, ~126.9780 E).
		const seoul = epsg5179ToWGS84(953_931, 1_952_053)

		expect(seoul).not.toBeNull()
		expect(seoul!.lat).toBeCloseTo(37.5665, 2)
		expect(seoul!.lon).toBeCloseTo(126.978, 2)
		expect(epsg5179ToWGS84(Number.NaN, 2_000_000)).toBeNull()
	})

	it("builds a local-only sealed streets.db stamped build-local and refused by assertPublishable", async () => {
		await using dir = await temporaryDirectory("kr-juso-local-build-")
		const candidatePath = dir.path("candidate.db")
		const inputFile = dir.path("juso-roads.geojson")
		const outDir = dir.path("streets", "kr", "2026-12-10")

		makeSyntheticCandidateDB(candidatePath.toString(), [[102_032_355, "KR", 37.4, 37.7, 126.7, 127.2]])

		const geojson = {
			type: "FeatureCollection",
			features: [
				{
					type: "Feature",
					properties: { RN: "세종대로", ENG_RN: "Sejong-daero", FNODE: "n1", TNODE: "n2" },
					geometry: {
						type: "LineString",
						coordinates: [
							[953_900, 1_952_000],
							[953_931, 1_952_053],
							[953_960, 1_952_150],
						],
					},
				},
				{
					type: "Feature",
					properties: { RN: "을지로", ENG_RN: "Eulji-ro", FNODE: "n2", TNODE: "n3" },
					geometry: {
						type: "LineString",
						coordinates: [
							[953_960, 1_952_150],
							[954_200, 1_952_150],
						],
					},
				},
			],
		}

		await writeLocalTextFile(stringifyJSON(geojson), inputFile)

		const built = await buildKRJusoLocalStreets({
			input: inputFile,
			out: outDir,
			version: "2026-12-10",
			candidatePath,
			buildCmd: "kr-juso-local test",
			buildSHA: "abc1234",
			createdAt: "2026-12-10T00:00:00.000Z",
		})

		expect(built.country).toBe("KR")
		expect(built.indexPath).toBeNull()
		expect(built.regions).toHaveLength(1)
		expect(built.regions[0]!.counts.streets).toBeGreaterThanOrEqual(2)

		using db = new DatabaseClient<layerschemadatabase>(built.regions[0]!.path, { readOnly: true })
		const embeddedManifest = await readLayerManifest(db)

		expect(embeddedManifest.tier).toBe(LayerTier.BuildLocal)
		expect(embeddedManifest.license).toBe("LicenseRef-KR-Juso-Coordinates-Domestic-Only")

		expect(() =>
			assertPublishable([
				{
					name: embeddedManifest.name,
					tier: embeddedManifest.tier,
					license: embeddedManifest.license,
					publishedAs: "streets/kr/2026-12-10/streets.db",
				},
			])
		).toThrow(/only shipped permits publication/u)
	})
})
