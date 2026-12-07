// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { runFile } from "@mailwoman/core/scripting/process"
import { childEnv } from "@mailwoman/core/scripting/utils"
import { stripANSI } from "@mailwoman/core/strings/terminal"
import type { HRTBordersGeoJSON } from "@mailwoman/gazetteer/tools/pipeline/hrt/borders"
import { describe, expect, test } from "vitest"

import { mailwomanCLIPath } from "#package/metadata"

const cliBin = await mailwomanCLIPath()

describe("mailwoman gazetteer build hrt-inputs", () => {
	test("builds borders.json from a temporary WOF clone root with --no-places", async () => {
		await using tmp = await temporaryDirectory("hrt-inputs-cli-")
		const reposDir = tmp.path("repos")
		const outDir = tmp.path("out")

		await writeLocalJSONFile(
			{
				type: "Feature",
				id: 85_633_959,
				properties: {
					"wof:id": 85_633_959,
					"wof:name": "Vatican City",
					"wof:placetype": "country",
					"wof:country": "VA",
					"iso:country": "VA",
					"mz:is_current": 1,
				},
				geometry: {
					type: "Polygon",
					coordinates: [
						[
							[12.44, 41.9],
							[12.46, 41.9],
							[12.46, 41.91],
							[12.44, 41.91],
							[12.44, 41.9],
						],
					],
				},
			},
			reposDir("whosonfirst-data-admin-va", "data", "85633959.geojson")
		)

		const { stdout } = await runFile(
			process.execPath,
			[
				cliBin,
				"gazetteer",
				"build",
				"hrt-inputs",
				"--out",
				outDir.toString(),
				"--repos",
				reposDir.toString(),
				"--countries",
				"va",
				"--no-places",
			],
			{ env: childEnv({ MAILWOMAN_TEST_MODE: "1" }) }
		)

		const plain = stripANSI(stdout)

		expect(plain).toContain("borders: 1 ISO polygons")

		const borders = await readLocalJSONFile<HRTBordersGeoJSON>(outDir("borders.json"))

		expect(borders.type).toBe("FeatureCollection")
		expect(borders.features.map((feature) => feature.properties.iso1A2)).toEqual(["VA"])
	})
})
