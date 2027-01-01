// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Unit tests for {@linkcode findDisallowedUSStreetPrefixToken} and {@linkcode auditCorpusSchemaInvariants}.
 */

import { thoroughfareClassOf } from "@mailwoman/codex/labels/street/thoroughfare-classes"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import {
	auditCorpusSchemaInvariants,
	findDisallowedUSStreetPrefixToken,
	US_STREET_PREFIX_DISALLOWED_WORDS,
} from "#build/schema-invariants"
import type { ParquetRow } from "#parquet/schema"
import { writeParquetFile } from "#parquet/writers"

const root = await temporaryDirectory("mw-schema-invariants-")

afterAll(() => root[Symbol.asyncDispose]())

const FIXTURE_DERIVATION = { extractHash: "fixture", codeHash: "fixture", config: {} }

function makeRow(options: {
	country: string
	locale: string
	source: string
	sourceID: string
	houseNumber?: string
	streetPrefix?: string
	street: string
	locality: string
}): ParquetRow {
	const parts: Array<{ tag: string; text: string }> = []

	if (options.houseNumber) {
		parts.push({ tag: "house_number", text: options.houseNumber })
	}

	if (options.streetPrefix) {
		parts.push({ tag: "street_prefix", text: options.streetPrefix })
	}

	parts.push({ tag: "street", text: options.street })
	parts.push({ tag: "locality", text: options.locality })

	const starts: number[] = []
	const ends: number[] = []
	const tags: string[] = []
	let raw = ""

	for (const part of parts) {
		if (raw.length) {
			raw += part.tag === "locality" ? ", " : " "
		}

		const start = raw.length

		raw += part.text
		starts.push(start)
		ends.push(raw.length)
		tags.push(part.tag)
	}

	const tokens = raw.split(" ")

	return {
		raw,
		tokens,
		labels: tokens.map(() => "O"),
		span_starts: starts,
		span_ends: ends,
		span_tags: tags,
		country: options.country,
		locale: options.locale,
		source: options.source,
		source_id: options.sourceID,
		license: "CC-BY-4.0",
		register: null,
		surface: "composed",
		augmentation: null,
		base_source_id: null,
	}
}

describe("findDisallowedUSStreetPrefixToken", () => {
	it.each([
		"N",
		"S",
		"E",
		"W",
		"NE",
		"NW",
		"SE",
		"SW",
		"N.",
		"North",
		"South",
		"East",
		"West",
		"Northeast",
		"Northwest",
		"Southeast",
		"Southwest",
		"Upper",
		"Lower",
		"Center",
		"Central",
		"Middle",
		"Old",
		"New",
		"C",
		"Western",
		"Eastern",
		"",
		"   ",
	])("accepts valid directional or positional US prefix %j", (prefix) => {
		expect(findDisallowedUSStreetPrefixToken(prefix)).toBeNull()
	})

	it.each([
		["Highway", "highway"],
		["Hwy", "hwy"],
		["State Highway", "state"],
		["County Road", "county"],
		["United States Highway", "highway"],
		["U.S. Highway", "us"],
		["Farm to Market", "farm"],
		["Route", "route"],
		["Rte.", "rte"],
		["Interstate", "interstate"],
		["North Highway", "highway"],
		["East County Road", "county"],
		["South Avenue", "avenue"],
		["Calle", "calle"],
		["East Via", "via"],
		["East Placita", "placita"],
		["Turnpike", "turnpike"],
		["Parkway", "parkway"],
		["Freeway", "freeway"],
		["Expressway", "expressway"],
		["Drive", "drive"],
		["C.R.", "cr"],
	])("rejects US street_prefix %j on offending token %j", (prefix, expectedToken) => {
		expect(findDisallowedUSStreetPrefixToken(prefix)).toBe(expectedToken)
	})

	it("keeps US_STREET_PREFIX_DISALLOWED_WORDS deduplicated against thoroughfareClassOf", () => {
		for (const word of US_STREET_PREFIX_DISALLOWED_WORDS) {
			expect(
				thoroughfareClassOf(word, "us"),
				`"${word}" is already classified by thoroughfareClassOf(..., "us")`
			).toBeNull()
		}
	})
})

describe("auditCorpusSchemaInvariants", () => {
	it("passes when US street_prefix holds only directionals and ignores legal Romance street_prefix in FR/IT/ES", async () => {
		const dir = root.path("clean-corpus")
		const tigerFile = dir("tiger.parquet")
		const banFile = dir("ban.parquet")
		const itFile = dir("overture-it.parquet")
		const esFile = dir("es-navarra.parquet")

		await writeParquetFile(
			[
				makeRow({
					country: "US",
					locale: "en-US",
					source: "tiger",
					sourceID: "tiger-1",
					houseNumber: "100",
					streetPrefix: "N",
					street: "Main St",
					locality: "Austin",
				}),
				makeRow({
					country: "US",
					locale: "en-US",
					source: "tiger",
					sourceID: "tiger-2",
					houseNumber: "200",
					streetPrefix: "SW",
					street: "Highway 54",
					locality: "Dumas",
				}),
				makeRow({
					country: "US",
					locale: "en-US",
					source: "tiger",
					sourceID: "tiger-3",
					houseNumber: "300",
					street: "Highway 82",
					locality: "Hamburg",
				}),
			],
			tigerFile,
			FIXTURE_DERIVATION
		)

		await writeParquetFile(
			[
				makeRow({
					country: "FR",
					locale: "fr-FR",
					source: "ban",
					sourceID: "ban-1",
					houseNumber: "12",
					streetPrefix: "Rue",
					street: "de Rivoli",
					locality: "Paris",
				}),
			],
			banFile,
			FIXTURE_DERIVATION
		)

		await writeParquetFile(
			[
				makeRow({
					country: "IT",
					locale: "it-IT",
					source: "overture",
					sourceID: "it-1",
					streetPrefix: "Via",
					street: "Roma",
					houseNumber: "5",
					locality: "Milano",
				}),
			],
			itFile,
			FIXTURE_DERIVATION
		)

		await writeParquetFile(
			[
				makeRow({
					country: "ES",
					locale: "es-ES",
					source: "es-navarra",
					sourceID: "es-1",
					streetPrefix: "Calle",
					street: "Mayor",
					houseNumber: "8",
					locality: "Pamplona",
				}),
			],
			esFile,
			FIXTURE_DERIVATION
		)

		await writeLocalJSONFile(
			{
				files: [
					{ path: "tiger.parquet", split: "train" },
					{ path: "ban.parquet", split: "train" },
					{ path: "overture-it.parquet", split: "train" },
					{ path: "es-navarra.parquet", split: "train" },
				],
			},
			dir("MANIFEST.json")
		)

		const report = await auditCorpusSchemaInvariants({ corpusDir: dir })

		expect(report.status).toBe("pass")
		expect(report.files_scanned).toBe(4)

		const inv = report.invariants[0]!

		expect(inv.id).toBe("us_street_prefix_directional_only")
		expect(inv.status).toBe("pass")
		expect(inv.total_us_rows).toBe(3)
		expect(inv.total_checked_rows).toBe(2)
		expect(inv.violation_rows).toBe(0)
		expect(inv.violation_rate).toBe(0)

		expect(inv.by_source.tiger).toEqual({
			us_rows: 3,
			checked_rows: 2,
			violation_rows: 0,
			violation_rate: 0,
			top_prefixes: [],
			samples: [],
		})
	})

	it("flags stale US thoroughfare street_prefix rows per source with exact counts and UTF-16 samples", async () => {
		const dir = root.path("stale-nad-corpus")
		const nadFile = dir("usgov-nad.parquet")
		const tigerFile = dir("tiger.parquet")

		await writeParquetFile(
			[
				makeRow({
					country: "US",
					locale: "en-US",
					source: "usgov-nad",
					sourceID: "nad-ok",
					houseNumber: "10",
					streetPrefix: "North",
					street: "Oak Ave",
					locality: "Little Rock",
				}),
				makeRow({
					country: "US",
					locale: "en-US",
					source: "usgov-nad",
					sourceID: "nad-hwy",
					houseNumber: "26042",
					streetPrefix: "Highway",
					street: "54",
					locality: "Dumas",
				}),
				makeRow({
					country: "US",
					locale: "en-US",
					source: "usgov-nad",
					sourceID: "nad-shwy",
					houseNumber: "100",
					streetPrefix: "State Highway",
					street: "82",
					locality: "Hamburg",
				}),
				makeRow({
					country: "US",
					locale: "en-US",
					source: "usgov-nad",
					sourceID: "nad-fm",
					houseNumber: "450",
					streetPrefix: "Farm to Market",
					street: "1638",
					locality: "Nacogdoches",
				}),
			],
			nadFile,
			FIXTURE_DERIVATION
		)

		await writeParquetFile(
			[
				makeRow({
					country: "US",
					locale: "en-US",
					source: "tiger",
					sourceID: "tiger-clean",
					houseNumber: "55",
					streetPrefix: "E",
					street: "Pine St",
					locality: "Boise",
				}),
			],
			tigerFile,
			FIXTURE_DERIVATION
		)

		await writeLocalJSONFile(
			{
				files: [
					{ path: "usgov-nad.parquet", split: "train" },
					{ path: "tiger.parquet", split: "train" },
				],
			},
			dir("MANIFEST.json")
		)

		const report = await auditCorpusSchemaInvariants({ corpusDir: dir })

		expect(report.status).toBe("fail")

		const inv = report.invariants[0]!

		expect(inv.total_us_rows).toBe(5)
		expect(inv.total_checked_rows).toBe(5)
		expect(inv.violation_rows).toBe(3)
		expect(inv.violation_rate).toBeCloseTo(3 / 5)

		expect(inv.by_source.tiger?.violation_rows).toBe(0)
		expect(inv.by_source["usgov-nad"]?.us_rows).toBe(4)
		expect(inv.by_source["usgov-nad"]?.checked_rows).toBe(4)
		expect(inv.by_source["usgov-nad"]?.violation_rows).toBe(3)

		expect(inv.by_source["usgov-nad"]?.top_prefixes).toEqual([
			{ prefix: "farm to market", count: 1, offending_token: "farm" },
			{ prefix: "highway", count: 1, offending_token: "highway" },
			{ prefix: "state highway", count: 1, offending_token: "state" },
		])

		expect(inv.by_source["usgov-nad"]?.samples).toHaveLength(3)

		expect(inv.by_source["usgov-nad"]?.samples).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					source_id: "nad-hwy",
					raw: "26042 Highway 54, Dumas",
					street_prefix: "Highway",
					street: "54",
					offending_token: "highway",
				}),
			])
		)

		const filtered = await auditCorpusSchemaInvariants({ corpusDir: dir, sources: ["tiger"] })

		expect(filtered.status).toBe("pass")
		expect(filtered.sources_filter).toEqual(["tiger"])
		expect(filtered.invariants[0]?.total_checked_rows).toBe(1)
	})

	it("refuses a missing manifest, an empty manifest, an empty sources filter, a missing parquet file, and an unreadable parquet file", async () => {
		await expect(auditCorpusSchemaInvariants({ corpusDir: root.path("does-not-exist") })).rejects.toThrow(
			"file is missing"
		)

		const emptyDir = root.path("empty-manifest")

		await writeLocalJSONFile({ files: [] }, emptyDir("MANIFEST.json"))
		await expect(auditCorpusSchemaInvariants({ corpusDir: emptyDir })).rejects.toThrow("zero parquet files")

		const missingParquetDir = root.path("missing-parquet")

		await writeLocalJSONFile(
			{ files: [{ path: "absent.parquet", split: "train" }] },
			missingParquetDir("MANIFEST.json")
		)

		await expect(auditCorpusSchemaInvariants({ corpusDir: missingParquetDir })).rejects.toThrow("missing parquet file")

		const corruptDir = root.path("corrupt-parquet")

		await writeLocalTextFile("not a valid parquet binary", corruptDir("bad.parquet"))
		await writeLocalJSONFile({ files: [{ path: "bad.parquet", split: "train" }] }, corruptDir("MANIFEST.json"))
		await expect(auditCorpusSchemaInvariants({ corpusDir: corruptDir })).rejects.toThrow(/parquet|magic|invalid/iu)

		await expect(auditCorpusSchemaInvariants({ corpusDir: corruptDir, sources: [] })).rejects.toThrow(
			"empty sources filter"
		)
	})
})
