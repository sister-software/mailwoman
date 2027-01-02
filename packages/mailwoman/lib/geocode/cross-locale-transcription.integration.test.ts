// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { StreetCentroidLookup } from "@mailwoman/core/resolver"
import { EpistemicStatus, NameKind } from "@mailwoman/evidence"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { createWOFResolver } from "@mailwoman/resolver"
import { buildCandidateTable } from "@mailwoman/resolver-wof-sqlite/build/candidate"
import { WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite/candidate/lookup"
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { classifyWOFName } from "@mailwoman/resolver-wof-sqlite/schema/name-variant"
import { createUnifiedSchema, populateAncestors } from "@mailwoman/resolver-wof-sqlite/schema/unified"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import { extractGeocodeResult } from "#geocode/result"

const US_ID = 85_633_793
const NY_STATE_ID = 85_688_543
const NYC_ID = 85_977_539

describe("narrowed query-time transcription and cross-locale administrative aliases (#2283)", () => {
	test("ブロードウェイ, ニューヨーク, NY 10036 resolves New York via recorded exonym and Broadway via narrowed transcription without writing to names", async () => {
		await using scratch = await temporaryDirectory("mailwoman-cross-locale-2283-")
		const adminPath = scratch.path("admin.db")
		const candidatePath = scratch.path("candidate.db")
		let initialNamesCount: number

		{
			using db = new DatabaseClient<WOFDatabase>(adminPath)
			await createUnifiedSchema(db)

			const insSPR = db.prepare(
				`INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified)
				 VALUES (?, ?, ?, ?, 'US', ?, ?, ?, ?, ?, ?, 1, 0, 0, 0, 0, 0)`
			)

			insSPR.run(US_ID, -1, "United States", "country", 39.8, -98.6, 24, -125, 49, -66)
			insSPR.run(NY_STATE_ID, US_ID, "New York", "region", 42.9, -75.5, 40.4, -79.8, 45.1, -71.8)
			insSPR.run(NYC_ID, NY_STATE_ID, "New York", "locality", 40.7128, -74.006, 40.47, -74.26, 40.92, -73.7)

			db.prepare("INSERT INTO place_population VALUES (?, ?)").run(NYC_ID, 8_804_190)
			db.prepare("INSERT INTO place_population VALUES (?, ?)").run(NY_STATE_ID, 19_570_000)
			db.exec("CREATE TABLE place_abbr (id INTEGER NOT NULL, abbr TEXT NOT NULL)")
			db.prepare("INSERT INTO place_abbr VALUES (?, ?)").run(NY_STATE_ID, "NY")

			const insName = db.prepare(
				`INSERT INTO names (id, name, placetype, country, language, privateuse, official, lastmodified, source, script, kind, attestation)
				 VALUES (?, ?, ?, 'US', ?, ?, ?, 0, 'wof', ?, ?, ?)`
			)

			const addName = (
				id: number,
				placetype: string,
				name: string,
				language: string,
				privateuse: string,
				official: number
			) => {
				const meta = classifyWOFName({ name, language, privateuse, official, country: "US" })

				insName.run(id, name, placetype, language, privateuse, official, meta.script, meta.kind, meta.attestation)
			}

			addName(NYC_ID, "locality", "New York", "eng", "preferred", 1)
			addName(NYC_ID, "locality", "ニューヨーク", "jpn", "preferred", 0)
			addName(NY_STATE_ID, "region", "New York", "eng", "preferred", 1)

			populateAncestors(db)
			buildPlaceSearchFTS(db)

			initialNamesCount = (db.prepare("SELECT COUNT(*) AS n FROM names").get() as { n: number }).n
		}

		await buildCandidateTable({ input: adminPath, output: candidatePath })

		const streetLookup: StreetCentroidLookup = {
			find({ street, postcode }) {
				if (postcode === "10036" && street.toLowerCase() === "broadway") {
					return {
						lat: 40.758,
						lon: -73.9855,
						uncertaintyM: 250,
						source: "overture:NAD",
						release: "2026-11-18",
					}
				}

				return null
			},
			listStreets({ postcode }) {
				if (postcode === "10036") {
					return ["Broadway", "W 42nd St", "W 45th St", "7th Ave", "8th Ave"]
				}

				return []
			},
		}

		const input = "ブロードウェイ, ニューヨーク, NY 10036"

		const tree: AddressTree = {
			raw: input,
			roots: [
				{ tag: "street", value: "ブロードウェイ", start: 0, end: 7, confidence: 0.9, children: [] },
				{ tag: "locality", value: "ニューヨーク", start: 9, end: 15, confidence: 0.95, children: [] },
				{ tag: "region", value: "NY", start: 17, end: 19, confidence: 0.98, children: [] },
				{ tag: "postcode", value: "10036", start: 20, end: 25, confidence: 0.99, children: [] },
			],
		}

		using lookup = new WOFCandidateTableLookup({ databasePath: candidatePath })

		const resolved = await createWOFResolver(lookup).resolveTree(tree, {
			defaultCountry: { country: "US", source: "caller" },
			streetCentroids: (cc) => (cc === "us" ? streetLookup : null),
		})

		const result = extractGeocodeResult(input, resolved)

		// 1. ニューヨーク resolved to New York with exonym + observed + Kana provenance.
		const localityNode = resolved.roots.find((n) => n.tag === "locality")
		expect(localityNode?.metadata?.["resolver_name"]).toBe("New York")

		expect(localityNode?.metadata?.["resolver_name_match"]).toEqual({
			kind: NameKind.Exonym,
			attestation: EpistemicStatus.Observed,
			script: "Kana",
		})

		// 2. ブロードウェイ resolved to Broadway via narrowed query-time transcription inside postcode:10036.
		expect(result.resolution_tier).toBe("street")
		expect(result.lat).toBeCloseTo(40.758, 4)
		expect(result.lon).toBeCloseTo(-73.9855, 4)

		expect(result.transcriptions).toEqual([
			{
				original: "ブロードウェイ",
				candidate: "Broadway",
				mechanism: "katakana-phonetic-match",
				provider: "mailwoman:katakana-phonetic",
				searchedWithin: "postcode:10036",
			},
		])

		// 3. The generated candidate is never written to the gazetteer's `names` table.
		using adminCheck = new DatabaseClient<WOFDatabase>(adminPath, { readOnly: true })
		const finalNamesCount = (adminCheck.prepare("SELECT COUNT(*) AS n FROM names").get() as { n: number }).n

		const broadwayRows = (
			adminCheck.prepare("SELECT COUNT(*) AS n FROM names WHERE name IN ('Broadway', 'ブロードウェイ')").get() as {
				n: number
			}
		).n

		expect(finalNamesCount).toBe(initialNamesCount)
		expect(broadwayRows).toBe(0)
	})

	test("refuses query-time transcription when no postcode or locality narrows the search area", async () => {
		const streetLookup: StreetCentroidLookup = {
			find() {
				return {
					lat: 40.758,
					lon: -73.9855,
					uncertaintyM: 250,
					source: "overture:NAD",
					release: "2026-11-18",
				}
			},
			listStreets() {
				return ["Broadway"]
			},
		}

		const tree: AddressTree = {
			raw: "ブロードウェイ",
			roots: [{ tag: "street", value: "ブロードウェイ", start: 0, end: 7, confidence: 0.9, children: [] }],
		}

		const emptyBackend = { findPlace: async () => [] }

		const resolved = await createWOFResolver(emptyBackend).resolveTree(tree, {
			defaultCountry: { country: "US", source: "caller" },
			streetCentroids: () => streetLookup,
		})

		const result = extractGeocodeResult("ブロードウェイ", resolved)
		expect(result.transcriptions).toBeUndefined()
		expect(result.lat).toBeNull()
	})
})
