// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	buildNeedsPBF,
	cloudBuildLogKey,
	computeWorldCoverJobs,
	DEFAULT_PLANET_BUILD_CONFIG,
	formatSchedulerDeadline,
	MAX_EC2_USER_DATA_BYTES,
	parseCloudTileLayers,
	renderCloudInitUserData,
	resolveCHMCachePrefix,
	validateCloudTileBuildConfig,
} from "#tools/tiles/cloud/build"

describe("cloud tile build configuration", () => {
	test("validates the default planet build and keeps gzipped user-data below EC2's 16 KiB cap", () => {
		const { raw, gzipped } = renderCloudInitUserData(DEFAULT_PLANET_BUILD_CONFIG)

		expect(raw).toContain("export AREA='planet'")
		expect(raw).toContain("export OUTPUT_PREFIX='tiles/planet-2026-12'")
		expect(raw).toContain("export BUCKET='mailwoman-tiles'")
		expect(gzipped.length).toBeGreaterThan(500)
		expect(gzipped.length).toBeLessThan(MAX_EC2_USER_DATA_BYTES)
	})

	test("refuses non-mailwoman-tiles buckets and prefixes outside tiles/ or osm-staging/", () => {
		expect(() => validateCloudTileBuildConfig({ ...DEFAULT_PLANET_BUILD_CONFIG, bucket: "mailwoman-public" })).toThrow(
			/mailwoman-tiles/u
		)

		expect(() =>
			validateCloudTileBuildConfig({ ...DEFAULT_PLANET_BUILD_CONFIG, outputPrefix: "public/planet" })
		).toThrow(/tiles\//u)

		expect(() =>
			validateCloudTileBuildConfig({ ...DEFAULT_PLANET_BUILD_CONFIG, osmStagingPrefix: "staging/2026-12-10" })
		).toThrow(/osm-staging\//u)
	})

	test("requires geofabrikPath and four-number bbox for regional areas", () => {
		expect(() => validateCloudTileBuildConfig({ ...DEFAULT_PLANET_BUILD_CONFIG, area: "japan" })).toThrow(
			/geofabrikPath/u
		)

		expect(() =>
			validateCloudTileBuildConfig({
				...DEFAULT_PLANET_BUILD_CONFIG,
				area: "japan",
				geofabrikPath: "asia/japan",
				bbox: "129,31,146",
			})
		).toThrow(/bbox/u)
	})

	test("scales WorldCover worker count to host RAM and vCPU headroom", () => {
		expect(computeWorldCoverJobs(64, 16)).toBe(6)
		expect(computeWorldCoverJobs(256, 32)).toBe(25)
		expect(computeWorldCoverJobs(512, 64)).toBe(48)
		expect(computeWorldCoverJobs(32, 8)).toBe(4)
	})

	test("parses and deduplicates layers and checks PBF requirements", () => {
		expect(parseCloudTileLayers("buildings3d, nature, trees, land-texture, buildings3d")).toEqual([
			"buildings3d",
			"nature",
			"trees",
			"land-texture",
		])

		expect(() => parseCloudTileLayers("unknown")).toThrow(/unknown cloud tile layer/u)
		expect(buildNeedsPBF(["districts", "buildings", "nature", "land-texture"])).toBe(false)
		expect(buildNeedsPBF(["trees"])).toBe(true)
		expect(buildNeedsPBF(["buildings3d"])).toBe(true)
	})

	test("formats EventBridge Scheduler deadlines in UTC without milliseconds", () => {
		expect(formatSchedulerDeadline(new Date("2026-12-11T15:59:28.456Z"), 24)).toBe("2026-12-12T15:59:28")
	})

	test("resolves CHM cache prefixes by SMOD class, rejects non-inputs prefixes, and computes per-layer log keys", () => {
		expect(resolveCHMCachePrefix({})).toBe("")
		expect(resolveCHMCachePrefix({ chmSmodMinClass: 30 })).toBe("inputs/chm-2020-parquet/smod-30")

		expect(resolveCHMCachePrefix({ chmSmodMinClass: 30, chmCachePrefix: "inputs/chm-custom" })).toBe(
			"inputs/chm-custom"
		)

		expect(() => validateCloudTileBuildConfig({ ...DEFAULT_PLANET_BUILD_CONFIG, chmCachePrefix: "tiles/chm" })).toThrow(
			/inputs\//u
		)

		const { raw } = renderCloudInitUserData({
			...DEFAULT_PLANET_BUILD_CONFIG,
			layers: ["trees"],
			chmSmodMinClass: 30,
		})

		expect(raw).toContain("export CHM_CACHE_PREFIX='inputs/chm-2020-parquet/smod-30'")
		expect(cloudBuildLogKey("tiles/planet-2026-12-16", ["nature"])).toBe("tiles/planet-2026-12-16-nature.log")

		expect(cloudBuildLogKey("tiles/planet-2026-12-16", ["geography", "streets"])).toBe(
			"tiles/planet-2026-12-16-geography-streets.log"
		)

		expect(cloudBuildLogKey("tiles/planet-2026-12-16")).toBe("tiles/planet-2026-12-16.log")
	})
})
