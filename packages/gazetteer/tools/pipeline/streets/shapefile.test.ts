// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { streamShapefileRecords } from "#tools/pipeline/streets/shapefile"
import { encodeSyntheticDBF, encodeSyntheticPolylineSHP } from "#tools/pipeline/streets/test-kit"

const TW_ZHONGXIAO_CP950 = Buffer.from([0xa9, 0xbe, 0xa7, 0xb5, 0xaa, 0x46, 0xb8, 0xf4, 0xa5, 0x7c, 0xac, 0x71])
const JP_MEIJI_CP932 = Buffer.from([0x96, 0xbe, 0x8e, 0xa1, 0x92, 0xca, 0x82, 0xe8])

describe("streamShapefileRecords", () => {
	it("streams PolyLine, PolyLineZ, and PolyLineM geometries with UTF-8 .cpg decoding and skips deleted rows", async () => {
		await using directory = await temporaryDirectory("shp-utf8-")

		for (const shapeType of [3, 13, 23] as const) {
			const shpPath = directory.path(`roads-${shapeType}.shp`)
			const dbfPath = directory.path(`roads-${shapeType}.dbf`)
			const cpgPath = directory.path(`roads-${shapeType}.cpg`)

			const shp = encodeSyntheticPolylineSHP(
				[
					[
						[-99.1676, 19.427],
						[-99.166, 19.428],
					],
					[
						[-99.165, 19.429],
						[-99.164, 19.43],
					],
					null,
				],
				shapeType
			)

			const dbf = encodeSyntheticDBF(
				[{ name: "NOMBRE", type: "C", length: 48 }],
				[
					{ values: { NOMBRE: "Paseo de la Reforma" } },
					{ values: { NOMBRE: "Deleted Road" }, deleted: true },
					{ values: { NOMBRE: "Avenida Juárez" } },
				],
				{ encoding: "utf8" }
			)

			await Promise.all([
				writeLocalFile(shp, shpPath),
				writeLocalFile(dbf, dbfPath),
				writeLocalTextFile("UTF-8\n", cpgPath),
			])

			const records = await Array.fromAsync(streamShapefileRecords(shpPath))

			expect(records).toHaveLength(2)
			expect(records[0]?.properties["NOMBRE"]).toBe("Paseo de la Reforma")
			expect(records[0]?.geometry?.start).toEqual({ lat: 19.427, lon: -99.1676 })
			expect(records[0]?.geometry?.end).toEqual({ lat: 19.428, lon: -99.166 })
			expect(records[0]?.geometry?.meters).toBeGreaterThan(150)
			expect(records[1]?.properties["NOMBRE"]).toBe("Avenida Juárez")
			expect(records[1]?.geometry).toBeNull()
		}
	})

	it("decodes CP950 (Big5) and Shift-JIS (CP932) DBF attributes without a .cpg sidecar", async () => {
		await using directory = await temporaryDirectory("shp-cjk-")

		const twSHP = directory.path("tw.shp")
		const twDBF = directory.path("tw.dbf")

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[121.5436, 25.0418],
						[121.545, 25.0418],
					],
				]),
				twSHP
			),
			writeLocalFile(
				encodeSyntheticDBF(
					[{ name: "ROADNAME", type: "C", length: 24 }],
					[{ values: { ROADNAME: TW_ZHONGXIAO_CP950 } }]
				),
				twDBF
			),
		])

		const twRecords = await Array.fromAsync(streamShapefileRecords(twSHP, { defaultEncoding: "cp950" }))

		expect(twRecords).toHaveLength(1)
		expect(twRecords[0]?.properties["ROADNAME"]).toBe("忠孝東路四段")

		const jpSHP = directory.path("jp.shp")
		const jpDBF = directory.path("jp.dbf")

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[139.7016, 35.658],
						[139.7025, 35.661],
					],
				]),
				jpSHP
			),
			writeLocalFile(
				encodeSyntheticDBF([{ name: "NAME", type: "C", length: 24 }], [{ values: { NAME: JP_MEIJI_CP932 } }], {
					languageDriverID: 0x7b,
				}),
				jpDBF
			),
		])

		// Decodes Shift-JIS via DBF language driver ID even when defaultEncoding is omitted.
		const jpRecords = await Array.fromAsync(streamShapefileRecords(jpSHP))

		expect(jpRecords).toHaveLength(1)
		expect(jpRecords[0]?.properties["NAME"]).toBe("明治通り")
	})

	it("rejects shapefiles missing their companion .dbf or with an invalid magic code", async () => {
		await using directory = await temporaryDirectory("shp-errors-")
		const missingDBF = directory.path("orphan.shp")

		await writeLocalFile(encodeSyntheticPolylineSHP([]), missingDBF)

		await expect(Array.fromAsync(streamShapefileRecords(missingDBF))).rejects.toThrow(
			/Missing shapefile attribute table/u
		)

		const badSHP = directory.path("bad.shp")
		const badDBF = directory.path("bad.dbf")

		await Promise.all([
			writeLocalFile(Buffer.alloc(100, 0), badSHP),
			writeLocalFile(encodeSyntheticDBF([{ name: "NAME", type: "C", length: 8 }], []), badDBF),
		])

		await expect(Array.fromAsync(streamShapefileRecords(badSHP))).rejects.toThrow(/Invalid ESRI shapefile header/u)
	})
})
