// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CoordinateProvenance, REGISTER_COORDINATE_PROVENANCE, SourceRegister } from "@mailwoman/corpus/registers"
import { openDuckDB } from "@mailwoman/duckdb"
import { readLocalBuffer, readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { CONTINENT_IDS, ECONOMIC_CLASSIFICATION_IDS, TRADE_UNION_IDS } from "@mailwoman/registry"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, test } from "vitest"

import {
	buildOrAuditDarkMatterSidecar,
	type DarkMatterSidecarReport,
} from "#tools/training/dark-matter/build-sidecar.run"
import {
	createCoverageAccumulator,
	evaluateCoverageCheck,
	MIN_SOURCE_ROWS_FOR_ZERO_JOIN_CHECK,
	MIN_SUPPORT_TARGET_ROWS,
} from "#tools/training/dark-matter/coverage-check"
import {
	CompactSignalBuffer,
	computeWithinCountryMorphology,
	DMSB1_HEADER_BYTES,
	DMSB1_RECORD_BYTES,
	decodeDMSB1Header,
	encodeDMSB1,
	hashSourceKey,
	K_MORPH,
	lookupDMSB1,
	type DarkMatterSidecarRecord,
} from "#tools/training/dark-matter/dmsb1"
import { openGoldSpanResolver } from "#tools/training/dark-matter/gold-span-resolver"
import { classifyDarkMatterProvenance } from "#tools/training/dark-matter/provenance"
import { extractDirectRegisterKey } from "#tools/training/dark-matter/registers"
import { extractGoldSpansFromRow, postcodeLookupKeys } from "#tools/training/dark-matter/span-extract"

function createCandidateFixtureDB(dbPath: string): void {
	using db = new DatabaseClient<Record<string, never>>(dbPath)

	db.exec(`
		CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT UNIQUE);
		CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT UNIQUE);
		CREATE TABLE candidate_key_fold (fold TEXT PRIMARY KEY);
		CREATE TABLE candidate (
			name_key TEXT NOT NULL,
			country_id INTEGER NOT NULL,
			region_id INTEGER NOT NULL,
			placetype_id INTEGER NOT NULL,
			neg_rank REAL NOT NULL,
			spr_id INTEGER NOT NULL,
			name TEXT,
			latitude REAL,
			longitude REAL,
			population INTEGER,
			is_primary INTEGER,
			PRIMARY KEY (name_key, country_id, region_id, placetype_id, neg_rank, spr_id)
		) WITHOUT ROWID;

		INSERT INTO country_codes VALUES
			(1, 'JP'), (2, 'KR'), (3, 'CN'), (4, 'GB'), (5, 'DE'), (6, 'AU'), (7, 'US'), (8, 'FR');
		INSERT INTO placetype_codes VALUES
			(1, 'region'), (2, 'county'), (3, 'neighbourhood'), (4, 'locality'),
			(7, 'localadmin'), (10, 'borough'), (11, 'postalcode');
	`)

	const insert = db.prepare(`
		INSERT INTO candidate (name_key, country_id, region_id, placetype_id, neg_rank, spr_id, name, latitude, longitude, population, is_primary)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`)

	const rows: Array<[string, number, number, number, number, number, string, number, number, number | null, number]> = [
		// Japan: Tokyo vs Chiba disambiguation for 渋谷区 + 道玄坂.
		["東京都", 1, 85_672_817, 1, -100, 85_672_817, "Tokyo", 35.6751, 139.3933, 13_159_388, 0],
		["渋谷区", 1, 85_672_797, 4, -10, 1_276_340_821, "Shibuya (Chiba)", 35.469, 140.2981, null, 0],
		["渋谷区", 1, 85_672_817, 10, -80, 1_762_721_429, "Shibuya", 35.6586, 139.7021, 227_850, 0],
		["道玄坂", 1, 85_672_817, 3, -50, 85_911_425, "Dogenzaka", 35.6591, 139.6982, null, 0],
		// South Korea: Seoul + Gangnam (NFKD folded Hangul, matching candidate.db).
		["서울특별시", 2, 85_673_185, 1, -100, 85_673_185, "Seoul", 37.5489, 126.9962, 9_741_381, 0],
		["강남구", 2, 85_673_185, 2, -80, 890_474_447, "Gangnam", 37.4989, 127.054, 508_135, 0],
		// Deliberately wrong-location KR postalcode row verifying admin-span-only-legal skips postalcodes.
		["06236", 2, 0, 11, -10, 9_990_001, "06236", 10, 10, 0, 1],
		// China: Beijing + Chaoyang.
		["北京市", 3, 85_669_727, 1, -100, 85_669_727, "Beijing", 40.2537, 116.3966, 19_612_368, 0],
		["朝阳区", 3, 85_669_727, 7, -80, 890_512_207, "Chaoyang Qu", 39.9546, 116.5029, 3_402_000, 0],
		// GB postcode + London.
		["SW1A 2AA", 4, 0, 11, -10, 9_500_001, "SW1A 2AA", 51.5034, -0.1276, 0, 1],
		["London", 4, 1_880_762_729, 4, -100, 101_750_367, "London", 51.5096, -0.0991, 8_799_728, 1],
		// US region disambiguation: Springfield IL vs Springfield MA.
		["IL", 7, 85_688_697, 1, -100, 85_688_697, "Illinois", 40.27, -89.19, 12_549_689, 0],
		["MA", 7, 85_688_645, 1, -100, 85_688_645, "Massachusetts", 42.36, -71.53, 7_001_399, 0],
		["Springfield", 7, 85_688_697, 4, -60, 85_940_195, "Springfield", 39.7817, -89.6501, 114_394, 1],
		["Springfield", 7, 85_688_645, 4, -70, 85_950_361, "Springfield", 42.1015, -72.5898, 155_929, 1],
		// AU locality (postcode 4021 comes from the national address detail.db fixture).
		["Kippa-Ring", 6, 85_681_463, 4, -40, 101_933_417, "Kippa-Ring", -27.226, 153.084, 9500, 1],
		["QLD", 6, 85_681_463, 1, -100, 85_681_463, "Queensland", -23.03, 144.42, 4_332_739, 0],
		// DE Munich for direct-ID test compatibility.
		["Munich", 5, 85_682_517, 4, -100, 1001, "Munich", 48.1351, 11.582, 1_500_000, 1],
	]

	for (const [rawKey, ccID, regID, ptID, negRank, sprID, name, lat, lon, pop, isPrimary] of rows) {
		insert.run(normalizeLocalityForKey(rawKey), ccID, regID, ptID, negRank, sprID, name, lat, lon, pop, isPrimary)
	}
}

describe("DMSB1 dark-matter sidecar builder and coverage auditor", () => {
	test("hashSourceKey matches Rust FNV-1a 64-bit golden vectors", () => {
		expect(hashSourceKey("", "")).toBe(0xaf_63_bd_4c_86_01_b7_dfn)
		expect(hashSourceKey("a", "bc")).not.toBe(hashSourceKey("ab", "c"))

		const refHash = (source: string, id: string): bigint => {
			let h = 0xcb_f2_9c_e4_84_22_23_25n
			const bytes = new TextEncoder().encode(`${source}\0${id}`)

			for (const b of bytes) {
				h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x00_00_01_00_00_00_01_b3n)
			}

			return h
		}

		expect(hashSourceKey("ban", "ban-75101_0001")).toBe(0x4a_32_c1_28_af_a4_69_88n)
		expect(hashSourceKey("ban", "ban-75101_0001")).toBe(refHash("ban", "ban-75101_0001"))
		expect(hashSourceKey("wof-admin", "東京")).toBe(0x71_5b_fe_33_a9_d5_a7_29n)
		expect(hashSourceKey("wof-admin", "東京")).toBe(refHash("wof-admin", "東京"))
	})

	test("encodes, sorts, deduplicates, and binary-searches DMSB1 records", () => {
		const r1: DarkMatterSidecarRecord = {
			key: hashSourceKey("wof-admin", "wof-admin-101736545"),
			lat: 48.8566,
			lon: 2.3522,
			morph: [0.95, 0.92, 0.88, 0.1, 0.02, 0, 0.99, 0.97],
		}

		const r2: DarkMatterSidecarRecord = {
			key: hashSourceKey("ban", "ban-75101_0001"),
			lat: 48.8606,
			lon: 2.3376,
			morph: [0.91, 0.87, 0.8, 0.15, 0.05, Number.NaN, 0.94, Number.NaN],
		}

		const r3: DarkMatterSidecarRecord = {
			key: hashSourceKey("geonames-features", "geonames-features-2994701-v"),
			lat: 43.6047,
			lon: 1.4442,
			morph: [0.5, 0.4, 0, 0.25, 0.75, 0, Number.NaN, 0.65],
		}

		const bytes = encodeDMSB1([r3, r1, r2, r1])
		const header = decodeDMSB1Header(bytes)

		expect(header).toEqual({ version: 1, morphDim: K_MORPH, recordCount: 3 })
		expect(bytes.byteLength).toBe(DMSB1_HEADER_BYTES + 3 * DMSB1_RECORD_BYTES)

		const hit1 = lookupDMSB1(bytes, "wof-admin", "wof-admin-101736545")
		expect(hit1).not.toBeNull()
		expect(hit1!.lat).toBeCloseTo(48.8566, 4)
		expect(hit1!.lon).toBeCloseTo(2.3522, 4)
		expect(hit1!.morph[0]).toBeCloseTo(0.95, 4)

		const hit2 = lookupDMSB1(bytes, "ban", "ban-75101_0001")
		expect(hit2).not.toBeNull()
		expect(Number.isNaN(hit2!.morph[5])).toBe(true)
		expect(Number.isNaN(hit2!.morph[7])).toBe(true)
		expect(hit2!.morph[6]).toBeCloseTo(0.94, 4)

		expect(lookupDMSB1(bytes, "ban", "missing")).toBeNull()
		expect(lookupDMSB1(bytes, "other", "wof-admin-101736545")).toBeNull()
	})

	test("normalizes morphology quantiles strictly within each country", () => {
		const records = computeWithinCountryMorphology([
			{
				source: "wof-admin",
				canonicalID: "us-rural",
				country: "US",
				lat: 41,
				lon: -100,
				smodClass: 12,
				builtRatio: 0.05,
				population: 1000,
			},
			{
				source: "wof-admin",
				canonicalID: "us-urban",
				country: "US",
				lat: 40.7,
				lon: -74,
				smodClass: 30,
				builtRatio: 0.9,
				population: 8_000_000,
			},
			{
				source: "wof-admin",
				canonicalID: "jp-rural",
				country: "JP",
				lat: 36,
				lon: 138,
				smodClass: 13,
				builtRatio: 0.1,
				population: 5000,
			},
			{
				source: "wof-admin",
				canonicalID: "jp-urban",
				country: "JP",
				lat: 35.68,
				lon: 139.76,
				smodClass: 30,
				builtRatio: 0.95,
				population: 14_000_000,
			},
		])

		expect(records).toHaveLength(4)
		expect(records[0]!.morph[0]).toBeCloseTo(0, 4)
		expect(records[0]!.morph[4]).toBeCloseTo(1, 4)
		expect(records[1]!.morph[0]).toBeCloseTo(1, 4)
		expect(records[1]!.morph[2]).toBeCloseTo(1, 4)
		expect(records[1]!.morph[7]).toBeCloseTo(1, 4)
		expect(records[2]!.morph[7]).toBeCloseTo(0, 4)
		expect(records[3]!.morph[7]).toBeCloseTo(1, 4)
	})

	test("extracts direct register keys using generic address-register family without country-specific kinds", () => {
		expect(extractDirectRegisterKey("wof-admin", "wof-admin-1209294969-default-with-country")).toEqual({
			register: "wof",
			lookupID: "1209294969",
		})

		expect(extractDirectRegisterKey("geonames-features", "geonames-features-2994701-v")).toEqual({
			register: "geonames",
			lookupID: "2994701",
		})

		expect(extractDirectRegisterKey("wikidata-vital-places", "wikidata-vital-places-Q6651815-en-bare")).toEqual({
			register: "landmarks",
			lookupID: "Q6651815",
		})

		expect(
			extractDirectRegisterKey("overture-places-in", "overture-places-in-cf14b3ca-7f74-4270-91e3-1334feccd59a")
		).toEqual({
			register: "poi",
			lookupID: "cf14b3ca-7f74-4270-91e3-1334feccd59a",
		})

		expect(extractDirectRegisterKey("ban", "ban-95598_0040_00002-95230")).toEqual({
			register: "address-register",
			lookupID: "95598_0040_00002",
		})

		expect(
			extractDirectRegisterKey("usgov-nad", "usgov-nad-564e945d-c7e9-459d-be40-3bb8ebfc718e-314c70094691")
		).toEqual({
			register: "address-register",
			lookupID: "564e945d-c7e9-459d-be40-3bb8ebfc718e",
		})

		expect(extractDirectRegisterKey("invented-house-venue", "invented-house-venue-dd505a4c703f")).toBeNull()
	})

	test("enforces exhaustive REGISTER_COORDINATE_PROVENANCE and juso-kr admin-span-only-legal", () => {
		for (const register of Object.values(SourceRegister)) {
			expect(REGISTER_COORDINATE_PROVENANCE[register]).toBeDefined()
		}

		expect(REGISTER_COORDINATE_PROVENANCE[SourceRegister.KoreaJuso]).toBe(CoordinateProvenance.AdminSpanOnlyLegal)
		expect(classifyDarkMatterProvenance("juso-kr", "no_dong")).toBe(CoordinateProvenance.AdminSpanOnlyLegal)
		expect(classifyDarkMatterProvenance("localdata-kr", "registry_lot")).toBe(CoordinateProvenance.AdminSpanOnlyLegal)
		expect(classifyDarkMatterProvenance("overture-jp", "native")).toBe(CoordinateProvenance.GoldSpanAdminPostcode)
		expect(classifyDarkMatterProvenance("invented-house-venue", null)).toBe(CoordinateProvenance.SyntheticNoCoords)

		expect(classifyDarkMatterProvenance("wof-admin", SourceRegister.WhosOnFirst)).toBe(
			CoordinateProvenance.DirectRegisterID
		)
	})

	test("resolves gold spans across Kanji, Hangul, Hanzi, GB/DE postcodes, AU address DB, and region disambiguation", async () => {
		await using scratch = await temporaryDirectory("dark-matter-gold-span-")
		const candidateDBPath = scratch.path("candidate.db").toString()
		const addressesDir = scratch.path("addresses").toString()
		const auDetailPath = scratch.path("addresses", "au", "2026-12-21", "detail.db").toString()
		const auManifestPath = scratch.path("addresses", "au", "2026-12-21", "manifest.json").toString()
		const geonamesPostalDir = scratch.path("geonames-postal").toString()

		createCandidateFixtureDB(candidateDBPath)

		await writeLocalJSONFile(
			{
				schemaVersion: 1,
				countries: {
					AU: { version: "2026-12-21", manifest: "addresses/au/2026-12-21/manifest.json" },
				},
			},
			scratch.path("addresses", "index.json").toString()
		)

		await writeLocalJSONFile(
			{
				country: "AU",
				version: "2026-12-21",
				regions: [{ region: "au", detail: { path: "addresses/au/2026-12-21/detail.db" } }],
			},
			auManifestPath
		)

		{
			using auDB = new DatabaseClient<Record<string, never>>(auDetailPath)

			auDB.exec(`
				CREATE TABLE address (
					address_id INTEGER PRIMARY KEY,
					source_record_id TEXT,
					country TEXT,
					postcode TEXT,
					lat REAL,
					lon REAL
				);
				INSERT INTO address VALUES (1, 'au:1', 'AU', '4021', -27.224, 153.082);
				INSERT INTO address VALUES (2, 'au:2', 'AU', '4021', -27.228, 153.086);
			`)
		}

		await writeLocalTextFile(
			"DE\t10115\tBerlin\tBerlin\tBE\t\t\t\t\t52.5323\t13.3846\t4\n",
			scratch.path("geonames-postal", "DE.txt").toString()
		)

		using resolver = await openGoldSpanResolver({
			candidateDBPath,
			addressesDir,
			geonamesPostalDir,
		})

		// Kanji (unspaced character spans): 東京都渋谷区道玄坂1-2-3 resolves to Shibuya, Tokyo (not Chiba).
		const jpRaw = "東京都渋谷区道玄坂1-2-3"

		const jpSpans = extractGoldSpansFromRow({
			country: "JP",
			raw: jpRaw,
			span_starts: [0, 3, 6, 9],
			span_ends: [3, 6, 9, 14],
			span_tags: ["prefecture", "municipality", "district", "house_number"],
		})

		const jpHit = resolver.resolve(jpSpans, CoordinateProvenance.GoldSpanAdminPostcode)

		expect(jpHit).not.toBeNull()
		expect(jpHit!.lat).toBeCloseTo(35.6591, 3)
		expect(jpHit!.lon).toBeCloseTo(139.6982, 3)
		expect(jpHit!.level).toBe("district-wof")

		const jpWardHit = resolver.resolve(
			{ country: "JP", region: "東京都", locality: "渋谷区" },
			CoordinateProvenance.GoldSpanAdminPostcode
		)

		expect(jpWardHit).not.toBeNull()
		expect(jpWardHit!.lat).toBeCloseTo(35.6586, 3)
		expect(jpWardHit!.lon).toBeCloseTo(139.7021, 3)

		// Hangul under admin-span-only-legal resolves to Gangnam and skips postcode 06236.
		const krRaw = "06236 서울특별시 강남구 테헤란로 152"

		const krSpans = extractGoldSpansFromRow({
			country: "KR",
			raw: krRaw,
			span_starts: [0, 6, 12, 16, 21],
			span_ends: [5, 11, 15, 20, 24],
			span_tags: ["postcode", "region", "subregion", "street", "house_number"],
		})

		const krHit = resolver.resolve(krSpans, CoordinateProvenance.AdminSpanOnlyLegal)

		expect(krHit).not.toBeNull()
		expect(krHit!.lat).toBeCloseTo(37.4989, 3)
		expect(krHit!.lon).toBeCloseTo(127.054, 3)
		expect(krHit!.level).toBe("subregion-wof")

		// Hanzi: 北京市朝阳区建国门外大街1号 resolves to Chaoyang, Beijing.
		const cnRaw = "北京市朝阳区建国门外大街1号"

		const cnSpans = extractGoldSpansFromRow({
			country: "CN",
			raw: cnRaw,
			span_starts: [0, 3, 6, 12],
			span_ends: [3, 6, 12, 14],
			span_tags: ["region", "district", "street", "house_number"],
		})

		const cnHit = resolver.resolve(cnSpans, CoordinateProvenance.GoldSpanAdminPostcode)

		expect(cnHit).not.toBeNull()
		expect(cnHit!.lat).toBeCloseTo(39.9546, 3)
		expect(cnHit!.lon).toBeCloseTo(116.5029, 3)

		// GB postcode via WOF postalcode.
		const gbHit = resolver.resolve(
			{ country: "GB", postcode: "SW1A 2AA", locality: "London" },
			CoordinateProvenance.GoldSpanAdminPostcode
		)

		expect(gbHit).not.toBeNull()
		expect(gbHit!.lat).toBeCloseTo(51.5034, 3)
		expect(gbHit!.level).toBe("postcode-wof")

		// DE postcode via GeoNames postal table.
		const deHit = resolver.resolve({ country: "DE", postcode: "10115" }, CoordinateProvenance.GoldSpanAdminPostcode)

		expect(deHit).not.toBeNull()
		expect(deHit!.lat).toBeCloseTo(52.5323, 3)
		expect(deHit!.level).toBe("postcode-geonames")

		// AU postcode via national address DB detail.db centroid fallback and AU locality.
		const auPostcodeHit = resolver.resolve(
			{ country: "AU", postcode: "4021", locality: "Kippa-Ring", region: "QLD" },
			CoordinateProvenance.GoldSpanAdminPostcode
		)

		expect(auPostcodeHit).not.toBeNull()
		expect(auPostcodeHit!.lat).toBeCloseTo(-27.226, 3)
		expect(auPostcodeHit!.lon).toBeCloseTo(153.084, 3)
		expect(auPostcodeHit!.level).toBe("postcode-address-db")

		const auLocalityHit = resolver.resolve(
			{ country: "AU", locality: "Kippa-Ring", region: "QLD" },
			CoordinateProvenance.GoldSpanAdminPostcode
		)

		expect(auLocalityHit).not.toBeNull()
		expect(auLocalityHit!.lat).toBeCloseTo(-27.226, 3)
		expect(auLocalityHit!.level).toBe("locality-wof")

		// Disambiguated (country, region, locality): Springfield, IL vs Springfield, MA.
		const ilHit = resolver.resolve(
			{ country: "US", locality: "Springfield", region: "IL" },
			CoordinateProvenance.GoldSpanAdminPostcode
		)

		const maHit = resolver.resolve(
			{ country: "US", locality: "Springfield", region: "MA" },
			CoordinateProvenance.GoldSpanAdminPostcode
		)

		expect(ilHit).not.toBeNull()
		expect(maHit).not.toBeNull()
		expect(ilHit!.lat).toBeCloseTo(39.7817, 3)
		expect(maHit!.lat).toBeCloseTo(42.1015, 3)

		// Unresolvable or synthetic text returns null.
		expect(
			resolver.resolve({ country: "US", locality: "Springfield", region: "IL" }, CoordinateProvenance.SyntheticNoCoords)
		).toBeNull()

		expect(
			resolver.resolve({ country: "US", locality: "Nonexistentville999" }, CoordinateProvenance.GoldSpanAdminPostcode)
		).toBeNull()
	})

	test("enforces fail-closed coverage check on zero-join sources and support-target floors and stratifies groupings", () => {
		const acc = createCoverageAccumulator()

		acc.observeRow("JP", "東京都渋谷区道玄坂1-2-3", 30, true)
		acc.observeRow("JP", "東京都渋谷区道玄坂1-2-3", 90, false)
		acc.observeRow("GB", "10 Downing Street, London SW1A 2AA", 120, true)
		acc.observeRow("GB", "10 Downing Street, London SW1A 2AA", 30, false)

		const targets = acc.summarizeSupportTargets()
		const jpTarget = targets.find((t) => t.country === "JP" && t.input === "ja-Jpan")
		const gbTarget = targets.find((t) => t.country === "GB" && t.input === "en-Latn")
		const absentTarget = targets.find((t) => t.country === "UY" && t.input === "es-Latn")

		expect(jpTarget?.status).toBe("fail")
		expect(jpTarget?.coverageShare).toBeCloseTo(0.25, 4)
		expect(gbTarget?.status).toBe("pass")
		expect(gbTarget?.coverageShare).toBeCloseTo(0.8, 4)
		expect(absentTarget?.status).toBe("absent-from-manifest")

		const groupings = acc.summarizeGroupings("2026-12-27")

		expect(groupings.economicClassifications.map((g) => g.grouping)).toEqual([...ECONOMIC_CLASSIFICATION_IDS])
		expect(groupings.tradeUnions.map((g) => g.grouping)).toEqual([...TRADE_UNION_IDS])
		expect(groupings.continents.map((g) => g.grouping)).toEqual([...CONTINENT_IDS])

		const imfAdvanced = groupings.economicClassifications.find((g) => g.grouping === "imf-advanced")
		const asia = groupings.continents.find((g) => g.grouping === "asia")

		expect(imfAdvanced?.manifestRows).toBe(270)
		expect(imfAdvanced?.joinedRows).toBe(150)
		expect(asia?.manifestRows).toBe(120)
		expect(asia?.joinedRows).toBe(30)

		const failingCheck = evaluateCoverageCheck({
			bySource: [
				{
					source: "overture-jp",
					provenance: CoordinateProvenance.GoldSpanAdminPostcode,
					totalRows: MIN_SOURCE_ROWS_FOR_ZERO_JOIN_CHECK,
					joinedRows: 0,
				},
				{
					source: "invented-house-venue",
					provenance: CoordinateProvenance.SyntheticNoCoords,
					totalRows: 5000,
					joinedRows: 0,
				},
			],
			bySupportTarget: targets,
			enforced: true,
		})

		expect(failingCheck.passed).toBe(false)
		expect(failingCheck.failures).toHaveLength(2)
		expect(failingCheck.failures.map((f) => f.kind)).toEqual(["zero-join-source", "support-target-below-floor"])

		const passingAcc = createCoverageAccumulator()

		passingAcc.observeRow("JP", "東京都渋谷区道玄坂1-2-3", MIN_SUPPORT_TARGET_ROWS, true)
		passingAcc.observeRow("GB", "10 Downing Street, London SW1A 2AA", MIN_SUPPORT_TARGET_ROWS, true)

		const passingCheck = evaluateCoverageCheck({
			bySource: [
				{
					source: "overture-jp",
					provenance: CoordinateProvenance.GoldSpanAdminPostcode,
					totalRows: 2000,
					joinedRows: 1900,
				},
			],
			bySupportTarget: passingAcc.summarizeSupportTargets(),
			enforced: true,
		})

		expect(passingCheck.passed).toBe(true)
		expect(passingCheck.failures).toHaveLength(0)
	})

	test("audits COALESCE(base_source_id, source_id) coverage and writes DMSB1 via library and CLI", async () => {
		await using scratch = await temporaryDirectory("dark-matter-sidecar-")
		const parquetPath = scratch.path("corpus.parquet").toString()
		const manifestPath = scratch.path("MANIFEST.json").toString()
		const candidateDBPath = scratch.path("candidate.db").toString()
		const landmarksDBPath = scratch.path("landmarks.db").toString()
		const ghslCSVPath = scratch.path("ghsl.csv").toString()
		const sidecarPath = scratch.path("dark-matter.dmsb1").toString()
		const reportPath = scratch.path("audit.json").toString()

		{
			using conn = await openDuckDB({ threads: 1 })

			await conn.run(`
				COPY (
					SELECT * FROM (VALUES
						('wof-admin', 'wof-admin-1001-base', NULL, 'DE'),
						('wof-admin', 'wof-admin-1001-base+case-lower', 'wof-admin-1001-base', 'DE'),
						('wikidata-vital-places', 'wikidata-vital-places-Q90-en', NULL, 'FR'),
						('invented-house-venue', 'invented-1', NULL, 'US')
					) t(source, source_id, base_source_id, country)
				) TO '${parquetPath.replaceAll("'", "''")}' (FORMAT parquet)
			`)
		}

		await writeLocalJSONFile(
			{
				corpus_version: "0.9.5-compact-test",
				files: [{ path: parquetPath, source: "wof-admin", rows: 4 }],
			},
			manifestPath
		)

		createCandidateFixtureDB(candidateDBPath)

		{
			using landmarksDB = new DatabaseClient<Record<string, never>>(landmarksDBPath)

			landmarksDB.exec(`
				CREATE TABLE landmark_name (
					qid TEXT,
					latitude REAL,
					longitude REAL,
					is_primary INTEGER
				);
				INSERT INTO landmark_name VALUES ('Q90', 48.8566, 2.3522, 1);
			`)
		}

		await writeLocalTextFile(
			"lat_cell,lon_cell,smod_class,built_ratio\n4813,1158,30,0.85\n4885,235,30,0.92\n",
			ghslCSVPath
		)

		const script = workspacePath("mailwoman", "tools", "training", "dark-matter", "build-sidecar.run.ts").toString()

		await runFile(process.execPath, [
			script,
			"--manifest",
			manifestPath,
			"--audit-only",
			"--report",
			reportPath,
			"--candidate-db",
			candidateDBPath,
			"--landmarks-db",
			landmarksDBPath,
			"--ghsl-table",
			ghslCSVPath,
		])

		const auditReport = await readLocalJSONFile<DarkMatterSidecarReport>(reportPath)

		expect(auditReport.auditOnly).toBe(true)
		expect(auditReport.totals.totalRows).toBe(4)
		expect(auditReport.totals.derivedRows).toBe(1)
		expect(auditReport.totals.uniqueCanonicalPairs).toBe(3)
		expect(auditReport.totals.joinedCanonicalPairs).toBe(2)
		expect(auditReport.totals.joinedRows).toBe(3)
		expect(auditReport.totals.recordsWritten).toBe(0)
		expect(auditReport.coverageCheck.passed).toBe(true)
		expect(auditReport.byGrouping.continents).toHaveLength(CONTINENT_IDS.length)

		const buildReport = await buildOrAuditDarkMatterSidecar({
			manifestPath,
			outPath: sidecarPath,
			auditOnly: false,
			candidateDBPath,
			landmarksDBPath,
			ghslTablePath: ghslCSVPath,
		})

		expect(buildReport.totals.recordsWritten).toBe(2)
		expect(buildReport.totals.sidecarBytes).toBe(DMSB1_HEADER_BYTES + 2 * DMSB1_RECORD_BYTES)

		const rawBytes = new Uint8Array(await readLocalBuffer(sidecarPath))
		const wofHit = lookupDMSB1(rawBytes, "wof-admin", "wof-admin-1001-base")

		expect(wofHit).not.toBeNull()
		expect(wofHit!.lat).toBeCloseTo(48.1351, 3)
		expect(wofHit!.lon).toBeCloseTo(11.582, 3)
		expect(wofHit!.morph[2]).toBeCloseTo(1, 4)

		const wdHit = lookupDMSB1(rawBytes, "wikidata-vital-places", "wikidata-vital-places-Q90-en")

		expect(wdHit).not.toBeNull()
		expect(wdHit!.lat).toBeCloseTo(48.8566, 3)
		expect(lookupDMSB1(rawBytes, "invented-house-venue", "invented-1")).toBeNull()
	})

	test("refuses full build when coverage check fails and allows explicit --allow-coverage-gaps override", async () => {
		await using scratch = await temporaryDirectory("dark-matter-check-fail-")
		const parquetPath = scratch.path("corpus.parquet").toString()
		const manifestPath = scratch.path("MANIFEST.json").toString()
		const sidecarPath = scratch.path("dark-matter.dmsb1").toString()
		const reportPath = scratch.path("report.json").toString()

		{
			using conn = await openDuckDB({ threads: 1 })

			await conn.run(`
				COPY (
					SELECT
						'overture-jp' AS source,
						'overture-jp-' || CAST(i AS VARCHAR) AS source_id,
						NULL::VARCHAR AS base_source_id,
						'JP' AS country,
						'native' AS register,
						'東京都渋谷区道玄坂1-2-3' AS raw
					FROM range(1200) t(i)
				) TO '${parquetPath.replaceAll("'", "''")}' (FORMAT parquet)
			`)
		}

		await writeLocalJSONFile(
			{
				corpus_version: "0.9.5-check-test",
				files: [{ path: parquetPath, source: "overture-jp", rows: 1200 }],
			},
			manifestPath
		)

		await expect(
			buildOrAuditDarkMatterSidecar({
				manifestPath,
				outPath: sidecarPath,
				reportPath,
				auditOnly: false,
				candidateDBPath: scratch.path("missing-candidate.db").toString(),
			})
		).rejects.toThrow(/dark-matter coverage check failed/u)

		const failedReport = await readLocalJSONFile<DarkMatterSidecarReport>(reportPath)

		expect(failedReport.coverageCheck.passed).toBe(false)
		expect(failedReport.coverageCheck.enforced).toBe(true)
		expect(failedReport.totals.recordsWritten).toBe(0)

		const bypassedReport = await buildOrAuditDarkMatterSidecar({
			manifestPath,
			outPath: sidecarPath,
			auditOnly: false,
			allowCoverageGaps: true,
			candidateDBPath: scratch.path("missing-candidate.db").toString(),
		})

		expect(bypassedReport.coverageCheck.passed).toBe(false)
		expect(bypassedReport.coverageCheck.enforced).toBe(false)
	})

	test("streams CompactSignalBuffer DMSB1 chunks identically to in-memory encoding and handles ZIP+4 prefixes", async () => {
		const buffer = new CompactSignalBuffer()

		const raw = [
			{
				source: "overture-jp",
				canonicalID: "jp-1",
				country: "JP",
				lat: 35.659,
				lon: 139.698,
				smodClass: 30,
				builtRatio: 0.85,
				population: 230_000,
			},
			{
				source: "overture-jp",
				canonicalID: "jp-2",
				country: "JP",
				lat: 45.415,
				lon: 141.673,
				smodClass: 12,
				builtRatio: 0.02,
				population: 31_000,
			},
			{
				source: "overture-jp",
				canonicalID: "jp-1",
				country: "JP",
				lat: 35.659,
				lon: 139.698,
				smodClass: 30,
				builtRatio: 0.85,
				population: 230_000,
			},
			{
				source: "usgov-nppes",
				canonicalID: "us-1",
				country: "US",
				lat: 34.09,
				lon: -118.406,
				smodClass: 30,
				builtRatio: 0.62,
				population: 34_000,
			},
		]

		for (const row of raw) {
			buffer.push(
				row.source,
				row.canonicalID,
				row.country,
				row.lat,
				row.lon,
				row.smodClass,
				row.builtRatio,
				row.population
			)
		}

		const monolithic = buffer.encodeDMSB1()
		const chunks: Uint8Array[] = []

		const summary = await buffer.writeDMSB1Chunks((chunk) => {
			chunks.push(chunk)
		}, 2)

		const streamed = new Uint8Array(summary.byteLength)
		let offset = 0

		for (const chunk of chunks) {
			streamed.set(chunk, offset)
			offset += chunk.byteLength
		}

		expect(summary.recordCount).toBe(3)
		expect(streamed).toEqual(monolithic)
		expect(postcodeLookupKeys("90210-1234")).toContain("90210")
	})
})
