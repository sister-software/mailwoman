// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { openDuckDB } from "@mailwoman/duckdb"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import { countRenderedPlaces, readCoveredPlaces } from "./coverage.ts"

/**
 * A corpus of `wof-admin` rows under the evaluation-group policy:
 *
 * - place 1 has two train rows, one of them in the listed group `wof-admin-1-default-self`.
 * - place 2's only train row is in the listed group `wof-admin-2-default-self`.
 * - place 3 has a `rendered-prominent-places` row whose `base_source_id` is
 *   `wof-admin-3`, which isn't `wof-admin`.
 * - place 4's only row is in a `test` file.
 */
async function corpus(directory: string): Promise<string> {
	{
		using db = await openDuckDB()

		const row = (source: string, id: string, base: string | null) =>
			`('${source}', '${id}', ${base ? `'${base}'` : "NULL::VARCHAR"})`

		const write = (name: string, rows: string[]) =>
			db.run(
				`COPY (SELECT * FROM (VALUES ${rows.join(", ")}) AS t(source, source_id, base_source_id)) ` +
					`TO '${directory}/${name}' (FORMAT PARQUET)`
			)

		await write("train.parquet", [
			row("wof-admin", "wof-admin-1-default-self", null),
			row("wof-admin", "wof-admin-1-default-with-region", null),
			row("wof-admin", "wof-admin-2-default-self", null),
		])

		await write("prominent.parquet", [row("rendered-prominent-places", "p-3", "wof-admin-3")])
		await write("test.parquet", [row("wof-admin", "wof-admin-4-default-self", null)])
	}

	const frozen = `${directory}/evaluation-groups.json`
	const validation = `${directory}/validation-groups.json`

	await writeLocalTextFile(
		stringifyJSON({
			attribute: "evaluation-groups",
			datasets: [{ datasetID: "heldout-test", version: "0000000000000000", rows: 2, groups: 2 }],
			groups: ["wof-admin-1-default-self", "wof-admin-2-default-self"],
		}),
		frozen
	)

	await writeLocalTextFile(
		stringifyJSON({
			attribute: "validation-groups",
			quota: { margin: 2, minimumRows: 200, capRows: 20_000 },
			evaluationGroups: { sha256: await sha256File(frozen) },
			groups: [],
		}),
		validation
	)

	const manifest = `${directory}/MANIFEST.json`

	await writeLocalTextFile(
		stringifyJSON({
			files: [
				{ path: `${directory}/train.parquet`, split: "train", source: "wof-admin" },
				{ path: `${directory}/prominent.parquet`, split: "train", source: "rendered-prominent-places" },
				{ path: `${directory}/test.parquet`, split: "test", source: "wof-admin" },
			],
			evaluation_groups: {
				paths: { evaluationGroups: frozen, validationGroups: validation },
				evaluationGroups: { sha256: await sha256File(frozen) },
				validationGroups: { sha256: await sha256File(validation) },
			},
		}),
		manifest
	)

	return manifest
}

describe("readCoveredPlaces", () => {
	it("counts a place once any of its wof-admin rows stays in train after the listed groups leave", async () => {
		await using directory = await temporaryDirectory("place-coverage-")
		const covered = await readCoveredPlaces(await corpus(directory.path.toString()), {})

		expect([...covered.places]).toEqual([1])
		expect(covered).toMatchObject({ filesRead: 1, trainRows: 1, listedGroups: 2 })
	})
})

describe("countRenderedPlaces", () => {
	it("counts deduplicated homonyms as covered and excludes parentless dependent localities from the denominator", async () => {
		await using directory = await temporaryDirectory("place-coverage-store-")
		const root = directory.path.toString()
		const repo = `${root}/whosonfirst-data-admin-us/data`

		const writeFeature = async (id: number, props: Record<string, unknown>): Promise<void> => {
			await writeLocalJSONFile(
				{
					type: "Feature",
					id,
					properties: {
						"wof:id": id,
						"wof:country": "US",
						"mz:is_current": 1,
						"geom:latitude": 40,
						"geom:longitude": -83,
						...props,
					},
				},
				`${repo}/${id}.geojson`
			)
		}

		await writeFeature(85_633_793, { "wof:name": "United States", "wof:placetype": "country", "wof:parent_id": -1 })

		await writeFeature(85_688_485, {
			"wof:name": "Ohio",
			"wof:placetype": "region",
			"wof:parent_id": 85_633_793,
			"wof:hierarchy": [{ country_id: 85_633_793, region_id: 85_688_485 }],
		})

		await writeFeature(1001, {
			"wof:name": "Springfield",
			"wof:placetype": "locality",
			"wof:parent_id": 85_688_485,
			"wof:hierarchy": [{ country_id: 85_633_793, region_id: 85_688_485, locality_id: 1001 }],
		})

		await writeFeature(1002, {
			"wof:name": "Springfield",
			"wof:placetype": "locality",
			"wof:parent_id": 85_688_485,
			"wof:hierarchy": [{ country_id: 85_633_793, region_id: 85_688_485, locality_id: 1002 }],
		})

		await writeFeature(1003, {
			"wof:name": "Missingtown",
			"wof:placetype": "locality",
			"wof:parent_id": 85_688_485,
			"wof:hierarchy": [{ country_id: 85_633_793, region_id: 85_688_485, locality_id: 1003 }],
		})

		await writeFeature(1004, {
			"wof:name": "Downtown",
			"wof:placetype": "neighbourhood",
			"wof:parent_id": 1001,
			"wof:hierarchy": [{ country_id: 85_633_793, region_id: 85_688_485, locality_id: 1001, neighbourhood_id: 1004 }],
		})

		await writeFeature(1005, {
			"wof:name": "Cragmere",
			"wof:placetype": "neighbourhood",
			"wof:parent_id": 85_688_485,
			"wof:hierarchy": [{ country_id: 85_633_793, region_id: 85_688_485, neighbourhood_id: 1005 }],
		})

		const trainParquet = `${root}/train.parquet`

		{
			using db = await openDuckDB()

			await db.run(
				`COPY (SELECT * FROM (VALUES ` +
					`('wof-admin', 'wof-admin-1001-default-with-region-country', NULL::VARCHAR, 'US', ` +
					`'Springfield, Ohio, United States of America', [0, 13, 19], [11, 17, 43], ` +
					`['locality', 'region', 'country'], NULL::VARCHAR)` +
					`) AS t(source, source_id, base_source_id, country, raw, span_starts, span_ends, span_tags, augmentation)) ` +
					`TO '${trainParquet}' (FORMAT PARQUET)`
			)
		}

		const manifest = `${root}/MANIFEST.json`

		await writeLocalTextFile(
			stringifyJSON({ files: [{ path: trainParquet, split: "train", source: "wof-admin" }] }),
			manifest
		)

		const covered = await readCoveredPlaces(manifest, {})
		const report = await countRenderedPlaces(`${root}`, covered, { refresh: true })

		// 6 renderable places: US, Ohio, Springfield (1001), Springfield (1002),
		// Missingtown (1003), Downtown (1004).
		// Cragmere (1005) has no parent locality so wof-admin renders zero rows for it.
		// Springfield (1001) is covered by id and Springfield (1002) is covered as its deduplicated twin.
		expect(report.all).toEqual({ covered: 2, renderable: 6, share: 2 / 6 })
		expect(report.covered_by_id).toBe(1)
		expect(report.covered_by_twin).toBe(1)
		expect(report.unrenderable_dependent_localities).toBe(1)
		expect(report.by_placetype["locality"]).toEqual({ covered: 2, renderable: 3, share: 2 / 3 })
		expect(report.by_placetype["neighbourhood"]).toEqual({ covered: 0, renderable: 1, share: 0 })
	})
})
