// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { indiaPostPINID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { INDIA_POST_LICENSE } from "#tools/pipeline/in/indiapost"
import { buildIndiaPostPINDatabase } from "#tools/pipeline/in/indiapost/database"

const CSV = [
	"circlename,regionname,divisionname,officename,pincode,officetype,delivery,district,statename,latitude,longitude",
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Sahakaranagar S.O",560092,SO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0520556,77.5990833',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Amruthahalli B.O",560092,BO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0568920,77.5985430',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru West","Malleswaram West S.O",560055,SO,Delivery,"BENGALURU URBAN",KARNATAKA,13.0090490,77.5628670',
	'"Karnataka Circle","Bengaluru HQ","Bengaluru East","Vidyanagara B.O",562157,BO,Delivery,"BENGALURU RURAL",KARNATAKA,13.1600000,77.6600000',
].join("\n")

describe("buildIndiaPostPINDatabase", () => {
	it("builds a sealed postalcode-in-indiapost.db with deterministic IDs, bboxes, and LicenseRef-GODL-India manifest", async () => {
		await using dir = await temporaryDirectory("indiapost-db-")
		const csvPath = dir.path("pincode.csv")
		const outPath = dir.path("postalcode-in-indiapost.db")

		await writeLocalFile(CSV, csvPath)

		const built = await buildIndiaPostPINDatabase({
			csvPath,
			out: outPath,
			version: "2026-12-18",
			now: new Date("2026-12-18T00:00:00Z"),
		})

		expect(built.inserted).toBe(3)
		expect(built.sealed).toBe(true)

		using db = new DatabaseClient<WOFDatabase>(outPath, { readOnly: true })

		const rows = db
			.prepare("SELECT id, name, country, latitude, longitude, min_latitude, max_latitude FROM spr ORDER BY name")
			.all() as Array<{
			id: number
			name: string
			country: string
			latitude: number
			longitude: number
			min_latitude: number
			max_latitude: number
		}>

		expect(rows).toHaveLength(3)
		expect(rows[0]!.id).toBe(indiaPostPINID("560055"))
		expect(rows[1]!.id).toBe(indiaPostPINID("560092"))
		expect(rows[1]!.min_latitude).toBeCloseTo(13.0520556, 5)
		expect(rows[1]!.max_latitude).toBeCloseTo(13.056892, 5)
		expect(rows[2]!.id).toBe(indiaPostPINID("562157"))

		const manifest = db.prepare("SELECT name, license, tier FROM layer_manifest").get() as {
			name: string
			license: string
			tier: string
		}

		expect(manifest).toEqual({
			name: "postalcode-in-indiapost",
			license: INDIA_POST_LICENSE,
			tier: "shipped",
		})
	})
})
