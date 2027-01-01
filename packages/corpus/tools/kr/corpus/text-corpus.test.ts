// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile, readLocalTextFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import ADMZip from "adm-zip"
import { JSONSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import { readParquetRows } from "#parquet/readers"
import { buildKRTextCorpus } from "#tools/kr/corpus/text-corpus"
import { expectSpanInvariants } from "#tools/test-kit"

const FIXTURE = resolvePackagePath("@mailwoman/corpus", "fixtures", "builders", "kr", "juso-fixture.zip.b64")

describe("buildKRTextCorpus", () => {
	it("builds a coordinate-free text-only corpus from Korean 주소DB and English 영문도로명주소DB", async () => {
		await using scratch = await temporaryDirectory("mailwoman-kr-text-")
		const jusoZip = scratch.path("202611ALLMTCHG00.zip").toString()
		const englishZip = scratch.path("RN_ENG_2611.zip").toString()
		const outDir = scratch.path("out").toString()

		await writeLocalBuffer(Buffer.from((await readLocalTextFile(FIXTURE)).trim(), "base64"), jusoZip)

		const eng = new ADMZip()

		eng.addFile(
			"rneng_seoul.txt",
			Buffer.from(
				[
					"11110101310001200009400000|1111010100|Seoul|Jongno-gu|Cheongun-dong||111103100012|Jahamun-ro|0|94|0|03047|0|144|3|20110729|",
					"11110107310000510013000000|1111010700|Seoul|Jongno-gu|Jeokseon-dong||111103100005|Sajik-ro|0|130|0|03170|0|81|1|20110729|",
				].join("\n"),
				"utf8"
			)
		)

		eng.addFile(
			"rneng_gangwon.txt",
			Buffer.from(
				"51110250321802600000600000|5111025021|Gangwon-do|Chuncheon-si|Sinbuk-eup|Yulmun-ri|511103218026|Sinbuk-ro|0|6|0|24205|0|272|53|20230611|\n",
				"utf8"
			)
		)

		eng.writeZip(englishZip)

		const report = await buildKRTextCorpus({
			jusoZip,
			englishZip,
			outDir,
			trainRows: 6,
			valRows: 2,
			boardRows: 3,
			englishTrainRows: 2,
			englishValRows: 1,
			boardBucketMin: 90,
			rowsPerPart: 4,
			statsSamplePerPart: 8,
			countryFraction: 0.4,
			maxFieldChars: 64,
			seed: 42,
			force: true,
		})

		expect(report.coordinate_free).toBe(true)
		expect(report.juso_zip_sha256).toMatch(/^[0-9a-f]{64}$/u)
		expect(report.english_zip_sha256).toMatch(/^[0-9a-f]{64}$/u)
		expect(report.splits.get("train")?.rows).toBe(8)
		expect(report.splits.get("val")?.rows).toBe(3)
		expect(report.english_eligible_rows_scanned).toBe(3)

		const allRows: Array<Record<string, unknown>> = []

		for (const split of ["train", "val"]) {
			const paths = await sortedGlob(`${outDir}/${split}`, "*.parquet")

			for (const path of paths) {
				const rows = await readParquetRows<Record<string, unknown>>(path, {
					columns: ["raw", "register", "source", "span_starts", "span_ends", "span_tags"],
				})

				allRows.push(...rows)
			}
		}

		expectSpanInvariants(allRows)
		expect(allRows.every((row) => row["source"] === "juso-kr")).toBe(true)
		expect(allRows.some((row) => String(row["register"]).startsWith("english_"))).toBe(true)

		const boardRows = await Array.fromAsync(
			JSONSpliterator.fromAsync<Record<string, unknown>>(`${outDir}/kr-board.jsonl`)
		)

		expect(boardRows.length).toBeGreaterThan(0)

		for (const boardRow of boardRows) {
			expect(boardRow).not.toHaveProperty("lon")
			expect(boardRow).not.toHaveProperty("lat")
		}

		const diskReport = await readLocalJSONFile<Record<string, unknown>>(`${outDir}/build-report.json`)

		expect(diskReport["coordinate_free"]).toBe(true)
		expect(diskReport["juso_zip_sha256"]).toBe(report.juso_zip_sha256)
		expect(diskReport["english_zip_sha256"]).toBe(report.english_zip_sha256)
	})

	it("refuses an archive carrying entrc_* entrance coordinates", async () => {
		await using scratch = await temporaryDirectory("mailwoman-kr-text-bad-")
		const badZip = scratch.path("202611ALLMTCHG00.zip").toString()
		const zip = new ADMZip()

		zip.addFile("entrc_seoul.txt", Buffer.from("1|2|953891.123|1952012.456\n", "utf8"))
		zip.writeZip(badZip)

		await expect(
			buildKRTextCorpus({
				jusoZip: badZip,
				outDir: scratch.path("out").toString(),
				trainRows: 1,
				valRows: 1,
				boardRows: 1,
				boardBucketMin: 90,
				rowsPerPart: 4,
				statsSamplePerPart: 4,
				countryFraction: 0,
				maxFieldChars: 64,
				seed: 1,
				force: true,
			})
		).rejects.toThrow(/도로명주소법 제25조 제10항/u)
	})
})
