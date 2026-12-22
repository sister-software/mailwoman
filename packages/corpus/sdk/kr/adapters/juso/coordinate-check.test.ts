// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { assertCoordinateFreeJusoArchive, assertCoordinateFreeJusoRow } from "#sdk/kr/adapters/juso/coordinate-check"

describe("assertCoordinateFreeJusoArchive", () => {
	it("admits coordinate-free Korean 주소DB and English 영문도로명주소DB archives", () => {
		expect(() =>
			assertCoordinateFreeJusoArchive("/tmp/202611ALLMTCHG00.zip", [
				"개선_도로명코드_전체분.txt",
				"주소_서울특별시.txt",
				"지번_서울특별시.txt",
				"부가정보_서울특별시.txt",
			])
		).not.toThrow()

		expect(() =>
			assertCoordinateFreeJusoArchive("/tmp/RN_ENG_2611.zip", ["rneng_seoul.txt", "rneng_busan.txt"])
		).not.toThrow()
	})

	it.each([
		["/tmp/korea-feb2017.zip", ["주소_서울특별시.txt"]],
		["/tmp/202611_위치정보요약DB.zip", ["주소_서울특별시.txt"]],
		["/tmp/202611_도로명주소_전자지도.zip", ["주소_서울특별시.txt"]],
		["/tmp/202611_주소정보기본도.zip", ["주소_서울특별시.txt"]],
		["/tmp/202611_주소정보안내도.zip", ["주소_서울특별시.txt"]],
		["/tmp/202611ALLMTCHG00.zip", ["entrc_seoul.txt"]],
		["/tmp/202611ALLMTCHG00.zip", ["kr/11/entrc_seoul.txt"]],
		["/tmp/202611ALLMTCHG00.zip", ["도로명주소_위치정보요약DB.txt"]],
		["/tmp/202611ALLMTCHG00.zip", ["seoul_buildings.shp"]],
		["/tmp/202611ALLMTCHG00.zip", ["seoul_buildings.geojson"]],
	])("refuses %s with members %j and cites 도로명주소법 제25조 제10항", (archivePath, members) => {
		expect(() => assertCoordinateFreeJusoArchive(archivePath, members)).toThrow(/도로명주소법 제25조 제10항/u)
		expect(() => assertCoordinateFreeJusoArchive(archivePath, members)).toThrow(/시행령 제46조/u)
	})
})

describe("assertCoordinateFreeJusoRow", () => {
	it("admits text-only 주소DB and 영문도로명주소DB rows with expected column counts", () => {
		const addressRow = "1111011900102150000000001|111102005001|01|0|145|2|03186||||0".split("|")
		const supplementRow = "1111010100100010000030843|1111051500|청운효자동|03046|||X|X|1".split("|")
		const gyeongdoBuildingRow = "4723031033102970000017104|4723031000|청통면|38868||||경도|0".split("|")

		const englishRow =
			"11110101310001200009400000|1111010100|Seoul|Jongno-gu|Cheongun-dong||111103100012|Jahamun-ro|0|94|0|03047|0|144|3|20110729|".split(
				"|"
			)

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", addressRow, [11])).not.toThrow()
		expect(() => assertCoordinateFreeJusoRow("부가정보_서울특별시.txt", supplementRow, [9])).not.toThrow()
		expect(() => assertCoordinateFreeJusoRow("부가정보_경상북도.txt", gyeongdoBuildingRow, [9])).not.toThrow()
		expect(() => assertCoordinateFreeJusoRow("rneng_seoul.txt", englishRow, [17])).not.toThrow()
	})

	it("refuses a 19-column entrc-shaped row carrying TM coordinates", () => {
		const entrcRow =
			"11110|1111010100100010000030843|1|1111010100|서울특별시|종로구|청운동|111103100012|자하문로|0|94|0|청운빌딩|03047|0|1|953891.123456|1952012.654321|0".split(
				"|"
			)

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", entrcRow, [11])).toThrow(
			/도로명주소법 제25조 제10항/u
		)
	})

	it("refuses rows carrying WGS84 lat/lon or TM coordinate pairs even when column count matches", () => {
		const spoofedWgs = "1111011900102150000000001|111102005001|01|0|145|2|03186|126.9780|37.5665||0".split("|")
		const spoofedTm = "1111011900102150000000001|111102005001|01|0|145|2|03186|953891.123|1952012.456||0".split("|")

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", spoofedWgs, [11])).toThrow(
			/coordinate-valued columns/u
		)

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", spoofedTm, [11])).toThrow(
			/coordinate-valued columns/u
		)
	})

	it("refuses rows with coordinate header labels", () => {
		const krHeader = "관리번호|도로명코드|일련번호|지하|본번|부번|우편번호|X좌표|Y좌표||비고".split("|")
		const krLonLatHeader = "관리번호|도로명코드|일련번호|지하|본번|부번|우편번호|경도|위도||비고".split("|")
		const enHeader = "id|code|seq|ug|main|sub|postcode|lon|lat|a|b".split("|")
		const xyHeader = "id|code|seq|ug|main|sub|postcode|x|y|a|b".split("|")

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", krHeader, [11])).toThrow(
			/coordinate header column/u
		)

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", krLonLatHeader, [11])).toThrow(
			/coordinate header columns/u
		)

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", enHeader, [11])).toThrow(
			/coordinate header columns/u
		)

		expect(() => assertCoordinateFreeJusoRow("주소_서울특별시.txt", xyHeader, [11])).toThrow(
			/coordinate header columns/u
		)
	})
})
