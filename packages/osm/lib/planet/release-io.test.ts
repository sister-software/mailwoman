// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { osmPlanetArtifactKey, OSMPlanetArtifactKind } from "@mailwoman/core/layers/planet-release"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { describe, expect, test } from "vitest"

import {
	readOSMPlanetReleaseManifest,
	recordOSMPlanetArtifact,
	writeOSMPlanetReleaseManifest,
} from "#planet/release-io"

const PLANET_SHA = "a".repeat(64)
const ARTIFACT_SHA = "b".repeat(64)
const OTHER_SHA = "c".repeat(64)
const CREATED_AT = "2026-12-04T08:00:00.000Z"

describe("planet release manifest disk IO", () => {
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
