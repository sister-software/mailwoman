// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import ADMZip from "adm-zip"
import { expect, test } from "vitest"

import { parenthetical, readJusoLabelRows } from "#sdk/kr/adapters/juso/label-rows"
import { renderKRRow } from "#tools/kr/corpus/rows"

const FIXTURE = resolvePackagePath("@mailwoman/corpus", "fixtures", "builders", "kr", "juso-fixture.zip.b64")

test("joins the archive's four files into one row per address and recodes the member names", async () => {
	await using scratch = await temporaryDirectory("mailwoman-kr-juso-")
	const jusoZip = scratch.path("202608ALLMTCHG00.zip").toString()

	await writeLocalBuffer(Buffer.from((await readLocalTextFile(FIXTURE)).trim(), "base64"), jusoZip)

	const rows = await Array.fromAsync(readJusoLabelRows(jusoZip))
	const jongno = rows.find((row) => row.road === "자하문로" && row.number === "94")

	// The fixture holds four 시도.
	// The 읍/면 rendering a Gangwon row exercised in Python is in `kr/corpus/rows.test.ts`.
	expect([...new Set(rows.map((row) => row.region))].toSorted()).toEqual([
		"경기도",
		"부산광역시",
		"서울특별시",
		"제주특별자치도",
	])

	expect(jongno).toEqual({
		region: "서울특별시",
		sigungu: "종로구",
		eupmyeon: "",
		dong: "청운동",
		ri: "",
		road: "자하문로",
		number: "94",
		postcode: "03047",
		building: "청운빌딩",
		lot: "52-1",
		underground: false,
	})

	expect(parenthetical(jongno!)).toBe("청운동")
	expect(renderKRRow(jongno!, { register: "official" }).raw).toBe("서울특별시 종로구 자하문로 94 (청운동)")

	// The smoke-build cap is per region: one row from each 시도.
	await expect(Array.fromAsync(readJusoLabelRows(jusoZip, { maxRowsPerRegion: 1 }))).resolves.toHaveLength(
		new Set(rows.map((row) => row.region)).size
	)
})

test("a limit of 0 rows per region emits one row per region, as Python's loop did", async () => {
	await using scratch = await temporaryDirectory("mailwoman-kr-juso-")
	const jusoZip = scratch.path("202608ALLMTCHG00.zip").toString()

	await writeLocalBuffer(Buffer.from((await readLocalTextFile(FIXTURE)).trim(), "base64"), jusoZip)

	const regions = new Set((await Array.fromAsync(readJusoLabelRows(jusoZip))).map((row) => row.region))
	const limited = await Array.fromAsync(readJusoLabelRows(jusoZip, { maxRowsPerRegion: 0 }))

	expect(regions.size).toBeGreaterThan(0)
	expect(limited.map((row) => row.region)).toEqual([...regions])
})

test("a negative or fractional row limit is refused rather than read as one row or unlimited", async () => {
	for (const maxRowsPerRegion of [-1, Number.NaN, 0.5]) {
		await expect(Array.fromAsync(readJusoLabelRows("/nonexistent.zip", { maxRowsPerRegion }))).rejects.toThrow(
			/maxRowsPerRegion must be a non-negative integer/
		)
	}
})

test("refuses archives containing entrc_* entrance-coordinate files or korea-feb2017.zip", async () => {
	await using scratch = await temporaryDirectory("mailwoman-kr-juso-refuse-")
	const entrcZip = scratch.path("202611ALLMTCHG00.zip").toString()
	const zip = new ADMZip()

	zip.addFile("entrc_seoul.txt", Buffer.from("11110|953891.123456|1952012.654321\n", "utf8"))
	zip.writeZip(entrcZip)

	await expect(Array.fromAsync(readJusoLabelRows(entrcZip))).rejects.toThrow(/도로명주소법 제25조 제10항/u)

	const legacyZip = scratch.path("korea-feb2017.zip").toString()
	const validBytes = Buffer.from((await readLocalTextFile(FIXTURE)).trim(), "base64")

	await writeLocalBuffer(validBytes, legacyZip)
	await expect(Array.fromAsync(readJusoLabelRows(legacyZip))).rejects.toThrow(/korea-feb2017/u)
})
