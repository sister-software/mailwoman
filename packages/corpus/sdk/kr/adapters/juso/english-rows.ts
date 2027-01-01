// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reader for the Ministry of the Interior and Safety's English road-name address
 * database (`영문도로명주소DB`, product ID `2`, `RN_ENG_YYMM.zip`).
 *
 * The publisher distributes one pipe-delimited CP949 text file per 시·도 (`rneng_<region>.txt`) with
 * 17 columns and zero coordinate columns, labeled `이용허락범위 제한 없음` on `data.go.kr` (`15050414`).
 */

import { decodeByteStream } from "@mailwoman/platform-node/fs/streams"
import { listZipEntries, readZipEntry } from "@mailwoman/platform-node/fs/zip"
import type { PathBuilderLike } from "path-ts"
import { TextSpliterator } from "spliterator"

import { assertCoordinateFreeJusoArchive, assertCoordinateFreeJusoRow } from "#sdk/kr/adapters/juso/coordinate-check"
import { joinJusoNumber, type ReadJusoOptions } from "#sdk/kr/adapters/juso/label-rows"

const ENCODING = "cp949"
const ENGLISH_COLUMN_COUNT = 17

/**
 * Zero-based column indices in `rneng_<region>.txt`.
 */
const ENG = {
	id: 0,
	dongCode: 1,
	region: 2,
	sigungu: 3,
	eupmyeondong: 4,
	ri: 5,
	roadCode: 6,
	road: 7,
	underground: 8,
	main: 9,
	sub: 10,
	postcode: 11,
	mountain: 12,
	lotMain: 13,
	lotSub: 14,
	effectiveDate: 15,
	changeReason: 16,
} as const

/**
 * One address record from the coordinate-free English road-name address register (`영문도로명주소DB`).
 */
export interface JusoEnglishRow {
	region: string
	sigungu: string
	eupmyeondong: string
	ri: string
	road: string
	number: string
	postcode: string
	lot: string
	underground: boolean
}

/**
 * Every full-edition `rneng_<region>.txt` member as `[region suffix, archive name]`, sorted by region.
 *
 * Change-only members (which append a date or `변동` suffix after the region name) do not match.
 */
function englishRegionMembers(names: readonly string[]): Array<[string, string]> {
	return names
		.filter((name) => /^rneng_[a-z]+\.txt$/iu.test(name))
		.map((name): [string, string] => [name.slice("rneng_".length, -4), name])
		.toSorted(([a], [b]) => a.localeCompare(b))
}

/**
 * Streams coordinate-free English road-name address rows region by region from `RN_ENG_YYMM.zip`.
 */
export async function* readJusoEnglishRows(
	archivePath: PathBuilderLike,
	options: ReadJusoOptions = {}
): AsyncGenerator<JusoEnglishRow> {
	const limit = options.maxRowsPerRegion

	if (limit != null && !(Number.isInteger(limit) && limit >= 0)) {
		throw new Error(`maxRowsPerRegion must be a non-negative integer, got ${limit}`)
	}

	const names = (await listZipEntries(archivePath, { filenameEncoding: ENCODING })).map((entry) => entry.name)

	assertCoordinateFreeJusoArchive(archivePath, names)

	const members = englishRegionMembers(names)

	if (!members.length) {
		throw new Error(`no rneng_*.txt member in ${archivePath.toString()}`)
	}

	for (const [, member] of members) {
		let emitted = 0
		const bytes = readZipEntry(archivePath, member, { filenameEncoding: ENCODING })

		for await (const line of TextSpliterator.fromAsync(decodeByteStream(bytes, ENCODING))) {
			if (!line) continue

			const row = line.split("|")

			assertCoordinateFreeJusoRow(member, row, [ENGLISH_COLUMN_COUNT])

			const lot = row[ENG.lotMain]!
				? `${row[ENG.mountain] === "1" ? "San " : ""}${joinJusoNumber(row[ENG.lotMain]!, row[ENG.lotSub]!)}`
				: ""

			yield {
				region: row[ENG.region]!,
				sigungu: row[ENG.sigungu]!,
				eupmyeondong: row[ENG.eupmyeondong]!,
				ri: row[ENG.ri]!,
				road: row[ENG.road]!,
				number: joinJusoNumber(row[ENG.main]!, row[ENG.sub]!),
				postcode: row[ENG.postcode]!,
				lot,
				underground: row[ENG.underground] === "1",
			}

			emitted += 1

			if (typeof limit === "number" && emitted >= limit) break
		}
	}
}
