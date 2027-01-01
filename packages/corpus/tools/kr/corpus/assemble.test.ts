// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file One seeded Korea build over the fixture the Python parity test wrote (a CP949 주소DB archive and a CP949
 *   permit CSV), compared with the rows, boards, centroids and report the Python assembler wrote to
 *   `fixtures/builders/kr/kr-build-reference.json`. `gdaltransform` is replaced by the Python test's stub.
 */

import { pyRound } from "@mailwoman/core/math/numeric"
import { readLocalJSONFile, readLocalTextFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { JSONSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import { readParquetRows } from "#parquet/readers"
import { buildKRCorpus } from "#tools/kr/corpus/assemble"
import { ReferenceFixture, expectSpanInvariants } from "#tools/test-kit"

const fixture = (name: string) => resolvePackagePath("@mailwoman/corpus", "fixtures", "builders", "kr", name)

interface Reference {
	label: unknown[]
	board: unknown[]
	registry: unknown[]
	registry_board: unknown[]
	centroids: Record<string, number[]>
	report: Record<string, unknown>
}

/**
 * The Python test's stand-in for `gdaltransform`, mapping the fixture's planar grid into Korea.
 */
const stubTransform = (points: ReadonlyArray<readonly [number, number]>) =>
	points.map(
		([x, y]) =>
			[pyRound(124 + ((x % 100_000) / 100_000) * 8, 6), pyRound(33 + ((y % 100_000) / 100_000) * 6.5, 6)] as const
	)

async function rendered(directory: string): Promise<unknown[]> {
	const rows: unknown[] = []

	for (const split of ["train", "val"]) {
		const paths = await sortedGlob(`${directory}/${split}`, "*.parquet")

		for (const path of paths) {
			const read = await readParquetRows<Record<string, unknown>>(path, {
				columns: ["raw", "register", "span_starts", "span_ends", "span_tags"],
			})

			rows.push(...read.map((row) => ({ split, ...row })))
		}
	}

	return rows
}

describe("the Korea corpus assembler", async () => {
	const reference = await ReferenceFixture.read<Reference>(fixture("kr-build-reference.json"))

	it("writes the Python assembler's corpora, boards, centroids and report from the same fixture and seed", async () => {
		await using scratch = await temporaryDirectory("mailwoman-kr-corpus-")
		const jusoZip = scratch.path("202608ALLMTCHG00.zip").toString()
		const permitDir = scratch.path("localdata-kr").toString()
		const outDir = scratch.path("corpus").toString()
		const registryOutDir = scratch.path("registry").toString()

		await writeLocalBuffer(
			Buffer.from((await readLocalTextFile(fixture("juso-fixture.zip.b64"))).trim(), "base64"),
			jusoZip
		)

		await writeLocalBuffer(
			Buffer.from((await readLocalTextFile(fixture("permits-fixture.csv.b64"))).trim(), "base64"),
			`${permitDir}/일반음식점.csv`
		)

		await buildKRCorpus({
			jusoZip,
			permitDir,
			permitGlob: "*.csv",
			outDir,
			registryOutDir,
			trainRows: 6,
			valRows: 2,
			boardRows: 3,
			registryRows: 6,
			registryBoardRows: 3,
			registryValFraction: 0.25,
			rowsPerPart: 4,
			statsSamplePerPart: 8,
			countryFraction: 0.4,
			maxFieldChars: 64,
			boardBucketMin: 90,
			seed: 42,
			force: true,
			transform: stubTransform,
		})

		reference.expect("label", await rendered(outDir))
		expectSpanInvariants(await rendered(outDir))
		expectSpanInvariants(await rendered(registryOutDir))
		reference.expect("board", await Array.fromAsync(JSONSpliterator.fromAsync(`${outDir}/kr-board.jsonl`)))
		reference.expect("registry", await rendered(registryOutDir))

		reference.expect(
			"registry_board",
			await Array.fromAsync(JSONSpliterator.fromAsync(`${registryOutDir}/kr-registry-board.jsonl`))
		)

		reference.expect("centroids", await readLocalJSONFile(`${outDir}/kr-sigungu-centroids.json`))

		const report = await readLocalJSONFile<Record<string, unknown>>(`${outDir}/build-report.json`)

		delete report["juso_zip"]
		delete report["permit_dir"]

		reference.expectReport("report", report)
		await reference.save()
	})

	it("names a missing register archive", async () => {
		await using scratch = await temporaryDirectory("mailwoman-kr-corpus-")
		const jusoZip = scratch.path("absent.zip").toString()

		await expect(
			buildKRCorpus({
				jusoZip,
				permitDir: scratch.path().toString(),
				outDir: scratch.path("corpus").toString(),
				registryOutDir: scratch.path("registry").toString(),
				trainRows: 1,
				valRows: 1,
				boardRows: 1,
				registryRows: 1,
				registryBoardRows: 1,
				registryValFraction: 0.5,
				rowsPerPart: 1,
				statsSamplePerPart: 1,
				countryFraction: 0,
				maxFieldChars: 64,
				boardBucketMin: 90,
				seed: 1,
				force: false,
			})
		).rejects.toThrow(jusoZip)
	})
})
