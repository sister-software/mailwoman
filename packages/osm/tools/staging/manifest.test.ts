// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import {
	combineStagingTransformations,
	deriveSourceURLFromStagingManifest,
	extractProvenanceFromStagingManifest,
	readStagingManifest,
	STAGING_MANIFEST_FILE,
	stagingReleaseTag,
	type StagingManifest,
} from "#tools/staging/manifest"

const SAMPLE_MANIFEST: StagingManifest = {
	schema_version: 1,
	tool: "hrt extract",
	tool_version: "0.1.0",
	git_commit: "c3b6b5c616818bccfd282926207b176930d3bb49",
	generated_at: "2026-12-04T06:07:18Z",
	input: {
		filename: "luxembourg-latest.osm.pbf",
		path: "/tmp/luxembourg-latest.osm.pbf",
		bytes: 48_074_956,
		sha256: "6fcd3e67e65eb42fb71bbd53a9f55801e8d3689220d890d511f0d24423d9bd8f",
		pbf_header: {
			bounds: [5.73, 49.44, 6.53, 50.18],
			replication_timestamp: 1_796_338_851,
			snapshot_date: "2026-12-03T23:00:51Z",
			replication_sequence_number: 4988,
			replication_base_url: "https://download.geofabrik.de/europe/luxembourg/updates",
			writing_program: "osmium/1.16.0",
			source: null,
		},
	},
	borders: { filename: "borders.json", bytes: 610_018, sha256: "a".repeat(64) },
	totals: { rows: 10, files: 1, bytes: 1000 },
	by_kind: {},
	by_country: {},
	transforms: ["single-pass hrt-osm pass1+pass2 raw OSM extraction"],
}

describe("staging manifest provenance helpers", () => {
	it("derives Geofabrik and planet URLs and validates ExtractProvenance", () => {
		expect(deriveSourceURLFromStagingManifest(SAMPLE_MANIFEST)).toBe(
			"https://download.geofabrik.de/europe/luxembourg-latest.osm.pbf"
		)

		const provenance = extractProvenanceFromStagingManifest(SAMPLE_MANIFEST)

		expect(provenance).toEqual({
			filename: "luxembourg-latest.osm.pbf",
			sourceURL: "https://download.geofabrik.de/europe/luxembourg-latest.osm.pbf",
			sourceSHA256: SAMPLE_MANIFEST.input.sha256,
			snapshotDate: "2026-12-03",
		})

		const planetManifest: StagingManifest = {
			...SAMPLE_MANIFEST,
			input: {
				...SAMPLE_MANIFEST.input,
				filename: "planet-261201.osm.pbf",
				pbf_header: {
					...SAMPLE_MANIFEST.input.pbf_header,
					replication_base_url: "https://planet.openstreetmap.org/replication/day/",
				},
			},
		}

		expect(deriveSourceURLFromStagingManifest(planetManifest)).toBe(
			"https://planet.openstreetmap.org/pbf/planet-261201.osm.pbf"
		)
	})

	it("prefers an explicit sourceURL override and refuses missing URLs", () => {
		const explicit = extractProvenanceFromStagingManifest(SAMPLE_MANIFEST, {
			sourceURL: "https://mirror.example/luxembourg.osm.pbf",
		})

		expect(explicit.sourceURL).toBe("https://mirror.example/luxembourg.osm.pbf")

		const noURL: StagingManifest = {
			...SAMPLE_MANIFEST,
			input: {
				...SAMPLE_MANIFEST.input,
				filename: "custom-region.osm.pbf",
				pbf_header: { ...SAMPLE_MANIFEST.input.pbf_header, replication_base_url: null },
			},
		}

		expect(() => extractProvenanceFromStagingManifest(noURL)).toThrow(/sourceURL/)
	})

	it("reads staging-manifest.json from disk and combines transformation steps", async () => {
		await using dir = await temporaryDirectory("staging-manifest-")

		await writeLocalJSONFile(SAMPLE_MANIFEST, dir.path(STAGING_MANIFEST_FILE))

		const loaded = await readStagingManifest(dir.path)

		expect(loaded.input.filename).toBe("luxembourg-latest.osm.pbf")
		expect(stagingReleaseTag(loaded)).toBe("2026-12-03")
		expect(stagingReleaseTag(loaded, "2026-12-04")).toBe("2026-12-04")

		expect(
			combineStagingTransformations(loaded, [
				"single-pass hrt-osm pass1+pass2 raw OSM extraction",
				"build OSM street and crossing table",
			])
		).toEqual(["single-pass hrt-osm pass1+pass2 raw OSM extraction", "build OSM street and crossing table"])
	})
})
