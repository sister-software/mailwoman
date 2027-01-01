// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { createCandidateDel1 } from "#candidate/del1"
import { CANDIDATE_DEL1_TABLE, del1Keys } from "#candidate/del1/keys"
import { applyCandidateKeyFold } from "#candidate/key-fold"
import { CandidateKeyFold } from "#candidate/key-fold/apply"
import { WOFCandidateTableLookup } from "#candidate/lookup"
import { type CandidateDatabase, createCandidateStagingTables, createCandidateTable } from "#candidate/schema"
import { createCandidateSkel } from "#candidate/skel"
import { CANDIDATE_SKEL_TABLE } from "#candidate/skel/keys"
import { normalizeLocalityForKey } from "#labels/street/normalize"

async function buildFixtureCandidateDB(path: string): Promise<void> {
	using db = new DatabaseClient<CandidateDatabase>(path)

	await createCandidateStagingTables(db)
	await createCandidateTable(db)

	db.exec(`
		INSERT INTO country_codes VALUES (1, 'US'), (2, 'DE'), (3, 'DK'), (4, 'JP'), (5, 'EG'), (6, 'IN');
		INSERT INTO placetype_codes VALUES (1, 'country'), (2, 'region'), (3, 'locality');
	`)

	const insert = db.prepare(
		"INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary, name_role, name_kind) " +
			"VALUES (?, ?, 0, 3, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
	)

	// Redmond WA (pop 73,256)
	insert.run(
		normalizeLocalityForKey("Redmond"),
		1,
		-4.86,
		101_729_803,
		"Redmond",
		47.674,
		-122.1215,
		73_256,
		1,
		null,
		"preferred"
	)

	// Munich primary + prominent non-primary exonym `Munchen` (pop 1,488,202 >= 50,000)
	insert.run(
		normalizeLocalityForKey("Munich"),
		2,
		-6.17,
		101_748_779,
		"Munich",
		48.1351,
		11.582,
		1_488_202,
		1,
		null,
		"preferred"
	)

	insert.run(
		normalizeLocalityForKey("München"),
		2,
		-6.17,
		101_748_779,
		"Munich",
		48.1351,
		11.582,
		1_488_202,
		0,
		null,
		"exonym"
	)

	// Sub-threshold non-primary exonym (pop 12,000 < 50,000): must stay out of candidate_del1/candidate_skel
	insert.run(
		normalizeLocalityForKey("Smallburg"),
		1,
		-4.08,
		200_001,
		"Smallburg",
		40,
		-90,
		12_000,
		1,
		null,
		"preferred"
	)

	insert.run(normalizeLocalityForKey("Smallexonym"), 1, -4.08, 200_001, "Smallburg", 40, -90, 12_000, 0, null, "exonym")

	// København (Denmark)
	insert.run(
		normalizeLocalityForKey("København"),
		3,
		-5.8,
		101_748_001,
		"København",
		55.6761,
		12.5683,
		638_117,
		1,
		null,
		"preferred"
	)

	// Japanese 霞が関
	insert.run(
		normalizeLocalityForKey("霞が関"),
		4,
		-5,
		101_900_001,
		"霞が関",
		35.675,
		139.751,
		100_000,
		1,
		null,
		"preferred"
	)

	// Arabic Ismailia
	insert.run(
		normalizeLocalityForKey("الإسماعيلية"),
		5,
		-5.6,
		101_800_001,
		"الإسماعيلية",
		30.5965,
		32.2715,
		400_000,
		1,
		null,
		"preferred"
	)

	// Indic Chandni Chowk
	insert.run(
		normalizeLocalityForKey("Chandni Chowk"),
		6,
		-5.3,
		101_950_001,
		"Chandni Chowk",
		28.6506,
		77.2303,
		200_000,
		1,
		null,
		"preferred"
	)

	await applyCandidateKeyFold(db, CandidateKeyFold.ArabicLetterVariants)
	await createCandidateDel1(db)
	await createCandidateSkel(db)
}

describe("candidate_del1 exonyms and candidate_skel multilingual recovery", () => {
	test("del1Keys returns strictly sorted del_key batches", () => {
		const keys = del1Keys("redmond")

		expect(keys).toEqual([...keys].toSorted())
	})

	test("indexes prominent non-primary exonyms (>= 50,000) and excludes sub-50K non-primary aliases", async () => {
		await using dir = await temporaryDirectory("candidate-skel-test-")
		const dbPath = dir.path("candidate.db").toString()

		await buildFixtureCandidateDB(dbPath)

		using db = new DatabaseClient<CandidateDatabase>(dbPath, { readOnly: true })

		const del1KeysSet = new Set(
			(db.prepare(`SELECT DISTINCT name_key FROM ${CANDIDATE_DEL1_TABLE}`).all() as Array<{ name_key: string }>).map(
				(row) => row.name_key
			)
		)

		expect(del1KeysSet.has("munchen")).toBe(true)
		expect(del1KeysSet.has("smallexonym")).toBe(false)

		const skelKeysSet = new Set(
			(db.prepare(`SELECT DISTINCT name_key FROM ${CANDIDATE_SKEL_TABLE}`).all() as Array<{ name_key: string }>).map(
				(row) => row.name_key
			)
		)

		expect(skelKeysSet.has("munchen")).toBe(true)
		expect(skelKeysSet.has("smallexonym")).toBe(false)
	})

	test("recovers multi-edit multilingual skeletons and 1-edit prominent exonyms on Node WOFCandidateTableLookup", async () => {
		await using dir = await temporaryDirectory("candidate-skel-lookup-")
		const dbPath = dir.path("candidate.db").toString()

		await buildFixtureCandidateDB(dbPath)

		using lk = new WOFCandidateTableLookup({ databasePath: dbPath })

		// 1-edit adjacent transposition on prominent non-primary exonym (`Munchen` -> `Munich`).
		const munichTypo = await lk.findPlace({ text: "Muncehn", placetype: "locality", country: "DE" })
		expect(munichTypo[0]?.name).toBe("Munich")
		expect(munichTypo[0]?.exactMatch).toBe(false)

		// Multi-edit orthographic/phonetic skeletons via candidate_skel.
		const muenchen = await lk.findPlace({ text: "Muenchen", placetype: "locality", country: "DE" })
		expect(muenchen[0]?.name).toBe("Munich")
		expect(muenchen[0]?.exactMatch).toBe(false)

		const koebenhavn = await lk.findPlace({ text: "Koebenhavn", placetype: "locality", country: "DK" })
		expect(koebenhavn[0]?.name).toBe("København")
		expect(koebenhavn[0]?.exactMatch).toBe(false)

		const kasumigaseki = await lk.findPlace({ text: "霞ヶ関", placetype: "locality", country: "JP" })
		expect(kasumigaseki[0]?.name).toBe("霞が関")
		expect(kasumigaseki[0]?.exactMatch).toBe(false)

		const chandni = await lk.findPlace({ text: "Chandni Chauk", placetype: "locality", country: "IN" })
		expect(chandni[0]?.name).toBe("Chandni Chowk")
		expect(chandni[0]?.exactMatch).toBe(false)

		// Arabic fold match via candidate_key_fold.
		const ismailia = await lk.findPlace({ text: "الاسماعيليه", placetype: "locality", country: "EG" })
		expect(ismailia[0]?.name).toBe("الإسماعيلية")
		expect(ismailia[0]?.exactMatch).toBe(true)

		// Redmond typo recovery.
		const redmond = await lk.findPlace({ text: "Redmund", placetype: "locality", country: "US" })
		expect(redmond[0]?.name).toBe("Redmond")
		expect(redmond[0]?.exactMatch).toBe(false)
	})
})
