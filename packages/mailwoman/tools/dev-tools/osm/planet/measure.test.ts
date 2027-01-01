// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, test } from "vitest"

import {
	buildExtractCommand,
	buildPlanetMeasurement,
	formatPlanetMeasurementMarkdown,
	measureFromExisting,
	parseGnuTimeVerbose,
	type StagingManifest,
} from "#tools/dev-tools/osm/planet/measure"

const FIXTURE_MANIFEST: StagingManifest = {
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
			bounds: [5.733033, 49.44553, 6.532249, 50.18496],
			replication_timestamp: 1_796_338_851,
			snapshot_date: "2026-12-03T23:00:51Z",
			replication_sequence_number: 4988,
			replication_base_url: "https://download.geofabrik.de/europe/luxembourg/updates",
			writing_program: "osmium/1.16.0",
			source: null,
		},
	},
	borders: {
		filename: "borders.json",
		bytes: 610_018,
		sha256: "fed54bf3e0eca7b45f8de3f0792cbbdd0cbb953f53c9f5d8f0bc4f30aa45b527",
	},
	options: {
		flush_rows: 131_072,
		row_group_rows: 65_536,
		compression: "zstd(3)",
		tiles_output: null,
	},
	pass2: {
		tagged_nodes: 254_381,
		ways: 614_622,
		multipolygons: 2727,
		skipped_missing_geometry: 115,
	},
	totals: { rows: 261_881, files: 21, bytes: 14_482_284 },
	by_kind: {
		address: { rows: 171_892, files: 5, bytes: 6_744_303 },
		road: { rows: 37_151, files: 4, bytes: 4_564_326 },
		poi: { rows: 39_979, files: 4, bytes: 2_318_558 },
		place: { rows: 3716, files: 4, bytes: 319_541 },
		feature: { rows: 9143, files: 4, bytes: 535_556 },
	},
	by_country: {
		lu: {
			rows: 257_317,
			files: 6,
			bytes: 14_098_205,
			by_kind: {
				address: { rows: 170_014, files: 2, bytes: 6_654_702 },
			},
		},
	},
	transforms: ["single-pass hrt-osm pass1+pass2 raw OSM extraction"],
}

describe("parseGnuTimeVerbose", () => {
	test("parses m:ss.cc wall clock, peak RSS in kbytes, CPU times, and exit code", () => {
		const sample = [
			'\tCommand being timed: "hrt-cli extract luxembourg.osm.pbf out/"',
			"\tUser time (seconds): 11.42",
			"\tSystem time (seconds): 0.85",
			"\tPercent of CPU this job got: 680%",
			"\tElapsed (wall clock) time (h:mm:ss or m:ss): 0:01.75",
			"\tMaximum resident set size (kbytes): 524288",
			"\tExit status: 0",
		].join("\n")

		expect(parseGnuTimeVerbose(sample)).toEqual({
			wall_seconds: 1.75,
			user_seconds: 11.42,
			system_seconds: 0.85,
			peak_rss_bytes: 524_288 * 1024,
			cpu_percent: 680,
			exit_status: 0,
		})
	})

	test("parses h:mm:ss wall clock for multi-hour planet runs", () => {
		const sample = [
			"\tElapsed (wall clock) time (h:mm:ss or m:ss): 3:12:45",
			"\tMaximum resident set size (kbytes): 104857600",
			"\tExit status: 0",
		].join("\n")

		const parsed = parseGnuTimeVerbose(sample)
		expect(parsed.wall_seconds).toBe(3 * 3600 + 12 * 60 + 45)
		expect(parsed.peak_rss_bytes).toBe(104_857_600 * 1024)
	})
})

describe("buildExtractCommand", () => {
	test("builds direct binary and cargo invocations with optional flags", () => {
		expect(
			buildExtractCommand({
				hrtBin: "/mnt/nvme/bin/hrt-cli",
				inputPath: "/mnt/nvme/input/planet.osm.pbf",
				stagingDir: "/mnt/nvme/staging",
				bordersPath: "/mnt/nvme/input/borders.json",
				tilesPath: "/mnt/nvme/tiles/planet.pmtiles",
				layers: "roads,pois,places,buildings",
				flushRows: 262_144,
			})
		).toEqual({
			executable: "/mnt/nvme/bin/hrt-cli",
			args: [
				"extract",
				"/mnt/nvme/input/planet.osm.pbf",
				"/mnt/nvme/staging",
				"borders=/mnt/nvme/input/borders.json",
				"flush-rows=262144",
				"tiles=/mnt/nvme/tiles/planet.pmtiles",
				"layer=roads,pois,places,buildings",
			],
		})

		expect(buildExtractCommand({ inputPath: "in.pbf", stagingDir: "out/" })).toEqual({
			executable: "cargo",
			args: ["run", "--release", "-p", "hrt-cli", "--", "extract", "in.pbf", "out/"],
		})

		expect(() => buildExtractCommand({ inputPath: "in.pbf", stagingDir: "out/", flushRows: 0 })).toThrow(RangeError)
	})
})

describe("buildPlanetMeasurement and measureFromExisting", () => {
	test("computes per-kind bytes/row, projections, and keeps unmeasured fields null", () => {
		const report = buildPlanetMeasurement({
			mode: "from_existing",
			manifest: FIXTURE_MANIFEST,
			recordedAt: "2026-12-04T07:50:00Z",
		})

		expect(report.wall_seconds).toBeNull()
		expect(report.peak_rss_bytes).toBeNull()
		expect(report.projection.projected_wall_hours).toBeNull()
		expect(report.projection.projected_spot_usd).toBeNull()
		expect(report.kinds.map((k) => k.kind)).toEqual(["address", "road", "poi", "place", "feature"])
		expect(report.kinds[0]?.bytes_per_row).toBe(39.24)
		expect(report.kinds[1]?.bytes_per_row).toBe(122.86)

		const markdown = formatPlanetMeasurementMarkdown(report)
		expect(markdown).toContain("unmeasured")
		expect(markdown).toContain("`address`")
		expect(markdown).toContain("luxembourg-latest.osm.pbf")
	})

	test("reads staging-manifest.json, time log, and optional PMTiles file size from disk", async () => {
		await using dir = await temporaryDirectory("planet-measure-test-")
		const stagingDir = dir.path("staging")
		const timeLog = dir.path("time.txt")
		const tilesFile = dir.path("sample.pmtiles")

		await writeLocalJSONFile(FIXTURE_MANIFEST, stagingDir("staging-manifest.json"))

		await writeLocalTextFile(
			[
				"\tUser time (seconds): 9.10",
				"\tSystem time (seconds): 0.40",
				"\tElapsed (wall clock) time (h:mm:ss or m:ss): 0:01.75",
				"\tMaximum resident set size (kbytes): 409600",
				"\tExit status: 0",
			].join("\n"),
			timeLog
		)

		await writeLocalTextFile("0123456789", tilesFile)

		const report = await measureFromExisting({
			manifestOrDirPath: stagingDir,
			timeLogPath: timeLog,
			tilesPath: tilesFile,
			spotHourlyUSD: 1,
			onDemandHourlyUSD: 2,
			recordedAt: "2026-12-04T07:55:00Z",
		})

		expect(report.wall_seconds).toBe(1.75)
		expect(report.peak_rss_bytes).toBe(409_600 * 1024)
		expect(report.tileset_bytes).toBe(10)
		expect(report.projection.projected_wall_hours).toBeGreaterThan(0.8)
		expect(report.projection.projected_spot_usd).toBe(report.projection.projected_wall_hours)
	})
})
