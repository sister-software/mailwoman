// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import ADMZip from "adm-zip"
import { describe, expect, it } from "vitest"

import { readJusoEnglishRows } from "#sdk/kr/adapters/juso/english-rows"

function writeZip(path: string, entries: Record<string, string>): void {
	const zip = new ADMZip()

	for (const [name, content] of Object.entries(entries)) {
		zip.addFile(name, Buffer.from(content, "utf8"))
	}

	zip.writeZip(path)
}

describe("readJusoEnglishRows", () => {
	it("reads coordinate-free 17-column rneng_*.txt members and skips change-only files", async () => {
		await using scratch = await temporaryDirectory("mailwoman-kr-eng-")
		const archive = scratch.path("RN_ENG_2611.zip").toString()

		writeZip(archive, {
			"rneng_seoul.txt": [
				"11110101310001200009400000|1111010100|Seoul|Jongno-gu|Cheongun-dong||111103100012|Jahamun-ro|0|94|0|03047|0|144|3|20110729|",
				"11110107310000510013000000|1111010700|Seoul|Jongno-gu|Jeokseon-dong||111103100005|Sajik-ro|1|130|2|03170|0|81|1|20110729|",
			].join("\n"),
			"rneng_gangwon.txt":
				"51110250321802600000600000|5111025021|Gangwon-do|Chuncheon-si|Sinbuk-eup|Yulmun-ri|511103218026|Sinbuk-ro|0|6|0|24205|1|272|53|20230611|\n",
			"rneng_sejong.txt":
				"36110101200000200181100000|3611010100|Sejong-si||Bangok-dong||361102000002|Hannuri-daero|0|1811|0|30145|0|899|0|20181204|\n",
			"rneng_seoul_변동분.txt": "ignored|line\n",
		})

		const rows = await Array.fromAsync(readJusoEnglishRows(archive))

		expect(rows).toEqual([
			{
				region: "Gangwon-do",
				sigungu: "Chuncheon-si",
				eupmyeondong: "Sinbuk-eup",
				ri: "Yulmun-ri",
				road: "Sinbuk-ro",
				number: "6",
				postcode: "24205",
				lot: "San 272-53",
				underground: false,
			},
			{
				region: "Sejong-si",
				sigungu: "",
				eupmyeondong: "Bangok-dong",
				ri: "",
				road: "Hannuri-daero",
				number: "1811",
				postcode: "30145",
				lot: "899",
				underground: false,
			},
			{
				region: "Seoul",
				sigungu: "Jongno-gu",
				eupmyeondong: "Cheongun-dong",
				ri: "",
				road: "Jahamun-ro",
				number: "94",
				postcode: "03047",
				lot: "144-3",
				underground: false,
			},
			{
				region: "Seoul",
				sigungu: "Jongno-gu",
				eupmyeondong: "Jeokseon-dong",
				ri: "",
				road: "Sajik-ro",
				number: "130-2",
				postcode: "03170",
				lot: "81-1",
				underground: true,
			},
		])

		const limited = await Array.fromAsync(readJusoEnglishRows(archive, { maxRowsPerRegion: 1 }))

		expect(limited).toHaveLength(3)
	})

	it("refuses archives containing entrc_* coordinate members or coordinate-valued columns", async () => {
		await using scratch = await temporaryDirectory("mailwoman-kr-eng-bad-")
		const entrcArchive = scratch.path("RN_ENG_2611.zip").toString()

		writeZip(entrcArchive, {
			"entrc_seoul.txt": "1|2|3\n",
		})

		await expect(Array.fromAsync(readJusoEnglishRows(entrcArchive))).rejects.toThrow(/도로명주소법 제25조 제10항/u)

		const spoofedArchive = scratch.path("RN_ENG_SPOOFED.zip").toString()

		writeZip(spoofedArchive, {
			"rneng_seoul.txt":
				"11110101310001200009400000|1111010100|Seoul|Jongno-gu|Cheongun-dong||111103100012|Jahamun-ro|0|94|0|03047|0|144|3|126.9780|37.5665\n",
		})

		await expect(Array.fromAsync(readJusoEnglishRows(spoofedArchive))).rejects.toThrow(/coordinate-valued columns/u)
	})
})
