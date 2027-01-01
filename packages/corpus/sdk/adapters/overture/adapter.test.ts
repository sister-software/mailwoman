// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { removePathIfPresent, writeLocalTextFile, writeLocalJSONLFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { runAdapter } from "#runner"
import {
	OVERTURE_ADAPTER_ID,
	OVERTURE_DEFAULT_LICENSE,
	createOvertureAdapter,
	unitFieldIsDesignator,
} from "#sdk/adapters/overture/adapter"
import { readCanonicalRows, useScratchDir } from "#tools/test-kit"

const scratch = useScratchDir("ov")

const loadRows = () => readCanonicalRows(scratch.path, OVERTURE_ADAPTER_ID)

/**
 * Write a per-country Overture corpus jsonl fixture
 * (the shape `ingest-overture-addresses.ts --corpus-jsonl` emits).
 */
async function writeFixture(rows: Record<string, unknown>[]): Promise<PathBuilder> {
	const p = scratch.path("overture-es.corpus.jsonl")
	await writeLocalJSONLFile(rows, p)

	return p
}

const ES = [
	{ street: "CALLE JULAN", number: "12", unit: null, postcode: "38914", locality: "El Pinar de El Hierro" },
	{ street: "CALLE HIBRONES", number: "S-N", unit: null, postcode: "38914", locality: "El Pinar de El Hierro" },
	{ street: "AVENIDA DE LA CONSTITUCION", number: "3", unit: "2A", postcode: "28013", locality: "Madrid" },
]

describe("unitFieldIsDesignator", () => {
	it("keeps a digit-containing or one-word unit and drops a name or NIL", () => {
		expect(unitFieldIsDesignator("2A")).toBe(true)
		expect(unitFieldIsDesignator("#05-67")).toBe(true)
		expect(unitFieldIsDesignator("EG")).toBe(true)
		expect(unitFieldIsDesignator("Penthouse")).toBe(true)
		expect(unitFieldIsDesignator("NIL")).toBe(false)
		expect(unitFieldIsDesignator("nil")).toBe(false)
		expect(unitFieldIsDesignator("SERANGOON GARDEN ESTATE")).toBe(false)
		expect(unitFieldIsDesignator("NATIONAL SHOOTING CENTRE")).toBe(false)
		expect(unitFieldIsDesignator("  ")).toBe(false)
	})
})

describe("overture adapter", () => {
	it("never emits an estate or building name, or NIL, as a unit — the Singapore register's shape", async () => {
		const input = await writeFixture([
			{
				street: "OLD CHOA CHU KANG ROAD",
				number: "990",
				unit: "NATIONAL SHOOTING CENTRE",
				postcode: "699814",
				locality: "Singapore",
			},
			{ street: "SERANGOON GARDEN WAY", number: "12", unit: "NIL", postcode: "555933", locality: "Singapore" },
			{ street: "ANG MO KIO AVENUE 3", number: "123", unit: "#05-67", postcode: "560123", locality: "Singapore" },
		])

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "SG" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()

		expect(rows).toHaveLength(3)
		expect(rows.map((r) => r.components.unit ?? null)).toEqual([null, null, "#05-67"])
	})

	it("emits a row per JSONL line, stamping country from --country and source=overture", async () => {
		const input = await writeFixture(ES)

		const manifest = await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.yielded).toBe(3)
		const rows = await loadRows()
		expect(rows).toHaveLength(3)
		expect(rows.every((r) => r.country === "ES")).toBe(true)
		expect(rows.every((r) => r.source === OVERTURE_ADAPTER_ID)).toBe(true)
		expect(rows.every((r) => r.license === OVERTURE_DEFAULT_LICENSE)).toBe(true)
	})

	it("keeps the street keyword WHOLE (affix-relabel splits the prefix downstream)", async () => {
		const input = await writeFixture(ES)

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const julan = rows.find((r) => r.raw.includes("CALLE JULAN"))

		expect(julan?.components).toMatchObject({
			house_number: "12",
			street: "CALLE JULAN",
			postcode: "38914",
			locality: "El Pinar de El Hierro",
		})

		expect(julan?.raw).toContain("38914")
		expect(julan?.raw).toContain("El Pinar de El Hierro")
		// street_prefix isn't split here — that's the downstream affix-relabel's job.
		expect(julan?.components.street_prefix).toBeUndefined()
	})

	it("treats 'S-N' / 'S/N' (sin número) as no house number", async () => {
		const input = await writeFixture(ES)

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const sinNumero = (await loadRows()).find((r) => r.raw.includes("CALLE HIBRONES"))
		expect(sinNumero?.components.house_number).toBeUndefined()
		expect(sinNumero?.raw).not.toContain("S-N")
	})

	it("includes unit when present", async () => {
		const input = await writeFixture(ES)

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const madrid = (await loadRows()).find((r) => r.raw.includes("Madrid"))
		expect(madrid?.components.unit).toBe("2A")
	})

	it.each([
		{
			country: "CZ",
			row: { street: "Nad Stadiónem", number: "320", unit: "28", postcode: "38501", locality: "Vimperk II" },
			raw: "Nad Stadiónem 320/28, 385 01 Vimperk II",
			components: { house_number: "320/28", postcode: "385 01" },
		},
		{
			country: "DE",
			row: { street: "Neutrale Straße", number: "28", unit: "a", postcode: "66798", locality: "Wallerfangen" },
			raw: "Neutrale Straße 28a, 66798 Wallerfangen",
			components: { house_number: "28a" },
		},
		{
			country: "ES",
			row: { street: "CALLE MAYOR", number: "58", unit: "B", postcode: "31001", locality: "Pamplona" },
			raw: "CALLE MAYOR, 58 B, 31001 Pamplona",
			components: { house_number: "58 B" },
		},
		{
			country: "ES",
			row: { street: "CALLE ANCLA EL", number: "8", unit: "Ñ", postcode: "38917", locality: "El Pinar de El Hierro" },
			raw: "CALLE ANCLA EL, 8 Ñ, 38917 El Pinar de El Hierro",
			components: { house_number: "8 Ñ" },
		},
		{
			country: "NL",
			row: { street: "St. Annastraat", number: "193", unit: null, postcode: "4524JH", locality: "Sluis" },
			raw: "St. Annastraat 193, 4524 JH Sluis",
			components: { postcode: "4524 JH" },
		},
		{
			country: "CA",
			row: { street: "Greenlees DR", number: "219", postcode: "K7K6R2", locality: "KINGSTON", region: "ON" },
			raw: "219 Greenlees DR, KINGSTON ON K7K 6R2",
			components: { region: "ON", postcode: "K7K 6R2" },
		},
		{
			country: "MX",
			row: { street: "CALLE ABETOS", number: "12", postcode: "39090", locality: "Chilpancingo", region: "Guerrero" },
			raw: "CALLE ABETOS 12, 39090 Chilpancingo, GRO",
			components: { region: "GRO" },
		},
		{
			country: "BR",
			row: { street: "AVENIDA JOSE BONIFACIO", number: "2867", postcode: "66083-108", locality: "Belém", region: "PA" },
			raw: "AVENIDA JOSE BONIFACIO, 2867, Belém-PA, 66083-108",
			components: { region: "PA" },
		},
	])("renders a $country row in its operator's form", async ({ country, row, raw, components }) => {
		const input = await writeFixture([row])

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const [emitted] = await loadRows()

		expect(emitted?.raw).toBe(raw)
		expect(emitted?.components).toMatchObject(components)
		expect(emitted?.components.unit).toBeUndefined()
	})

	it("preserves multi-character and digit units in ES while omitting bare single-letter suffixes without a house number", async () => {
		const input = await writeFixture([
			{ street: "CALLE MAYOR", number: "10", unit: "2A", postcode: "28013", locality: "Madrid" },
			{ street: "CALLE ALCALA", number: "10", unit: "3º B", postcode: "28014", locality: "Madrid" },
			{ street: "CALLE SERRANO", number: "10", unit: "IZQ", postcode: "28001", locality: "Madrid" },
			{ street: "CALLE HIBRONES", number: "S-N", unit: "A", postcode: "38914", locality: "El Pinar de El Hierro" },
			{ street: "CALLE ANCLA EL", number: null, unit: "Ñ", postcode: "38917", locality: "El Pinar de El Hierro" },
			{ street: "CALLE LA CRUZ A", number: null, unit: null, postcode: "38914", locality: "El Pinar de El Hierro" },
		])

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()

		expect(rows).toHaveLength(6)
		expect(rows[0]?.components).toMatchObject({ house_number: "10", unit: "2A" })
		expect(rows[1]?.components).toMatchObject({ house_number: "10", unit: "3º B" })
		expect(rows[2]?.components).toMatchObject({ house_number: "10", unit: "IZQ" })
		expect(rows[3]?.components.house_number).toBeUndefined()
		expect(rows[3]?.components.unit).toBeUndefined()
		expect(rows[3]?.raw).toBe("CALLE HIBRONES, 38914 El Pinar de El Hierro")
		expect(rows[4]?.components.house_number).toBeUndefined()
		expect(rows[4]?.components.unit).toBeUndefined()
		expect(rows[4]?.raw).toBe("CALLE ANCLA EL, 38917 El Pinar de El Hierro")
		expect(rows[5]?.components.street).toBe("CALLE LA CRUZ A")
		expect(rows[5]?.components.house_number).toBeUndefined()
		expect(rows[5]?.components.unit).toBeUndefined()
	})

	it.each([
		{
			country: "IT",
			row: { street: "VIA SICILIA", number: "12", unit: "A", postcode: "00187", locality: "Roma" },
			houseNumber: "12",
			unit: "A",
		},
		{
			country: "US",
			row: { street: "MAIN ST", number: "100", unit: "A", postcode: "90001", locality: "Los Angeles" },
			houseNumber: "100",
			unit: "A",
		},
	])(
		"keeps a single-letter unit separate from house_number in $country",
		async ({ country, row, houseNumber, unit }) => {
			const input = await writeFixture([row])

			await runAdapter({
				adapter: createOvertureAdapter(),
				adapterOptions: { inputPath: input, country },
				outputDir: scratch.path,
				corpusVersion: "0.1.0",
			})

			const [emitted] = await loadRows()

			expect(emitted?.components.house_number).toBe(houseNumber)
			expect(emitted?.components.unit).toBe(unit)
		}
	)

	it("renders no region where Overture's first level isn't a form the operator prints", async () => {
		const input = await writeFixture([
			{ street: "VIA ROMA", number: "1", postcode: "09017", locality: "Sant'Antioco", region: "Sardegna" },
		])

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "IT" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const [emitted] = await loadRows()

		expect(emitted?.components.region).toBeUndefined()
		expect(emitted?.raw).not.toContain("Sardegna")
	})

	it("rejects an invocation without --country", async () => {
		const input = await writeFixture(ES)

		await expect(
			runAdapter({
				adapter: createOvertureAdapter(),
				adapterOptions: { inputPath: input },
				outputDir: scratch.path,
				corpusVersion: "0.1.0",
			})
		).rejects.toThrow(/--country is required/)
	})

	it("honors --limit", async () => {
		const input = await writeFixture(ES)

		const manifest = await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES", limit: 2 },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.yielded).toBe(2)
	})

	it("skips blanks, comments, garbage, and street-less rows", async () => {
		const p = scratch.path("messy.jsonl")

		await writeLocalTextFile(
			[
				"",
				"# comment",
				"{not json}",
				stringifyJSON({ postcode: "28013", locality: "Madrid" }), // no street → skip
				stringifyJSON({ street: "PLAZA MAYOR", number: "1", postcode: "28012", locality: "Madrid" }),
				"",
			],
			p
		)

		const manifest = await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: p, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.yielded).toBe(1)
		expect((await loadRows())[0]?.components.street).toBe("PLAZA MAYOR")
	})

	it("two runs over the same dump produce identical sha256", async () => {
		const input = await writeFixture(ES)

		const a = await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		await removePathIfPresent(scratch.path(OVERTURE_ADAPTER_ID))

		const b = await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: input, country: "ES" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(a.sha256).toBe(b.sha256)
	})

	it("emits CA after a Canadian postcode and MX/MEX after a Mexican postcode, but never CA on a US address (#3519)", async () => {
		const caRows = Array.from({ length: 30 }, (_, i) => ({
			street: `Township Road ${1000 + i}`,
			number: String(12_570 + i),
			postcode: "T0H2H0",
			locality: "LA CRETE",
		}))

		const caInput = await writeFixture(caRows)

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: caInput, country: "CA", countryFraction: 1, seed: 42 },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const caEmitted = await loadRows()
		const caAlpha2 = caEmitted.filter((row) => row.components.country === "CA")

		expect(caAlpha2.length).toBeGreaterThan(0)
		expect(caAlpha2.every((row) => row.raw.endsWith("T0H 2H0, CA"))).toBe(true)

		// Without a postcode, a Canadian row never emits bare `CA`.
		await removePathIfPresent(scratch.path(OVERTURE_ADAPTER_ID))

		const caNoPostcodeInput = await writeFixture(
			Array.from({ length: 20 }, (_, i) => ({
				street: `Main St ${i}`,
				number: String(10 + i),
				postcode: null,
				locality: "LA CRETE",
			}))
		)

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: caNoPostcodeInput, country: "CA", countryFraction: 1, seed: 42 },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect((await loadRows()).some((row) => row.components.country === "CA")).toBe(false)

		// A US address never emits `CA` as a country.
		await removePathIfPresent(scratch.path(OVERTURE_ADAPTER_ID))

		const usInput = await writeFixture(
			Array.from({ length: 30 }, (_, i) => ({
				street: `Oak Ave ${i}`,
				number: String(100 + i),
				postcode: "90001",
				locality: "Los Angeles",
			}))
		)

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: usInput, country: "US", countryFraction: 1, seed: 42 },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect((await loadRows()).some((row) => row.components.country === "CA")).toBe(false)

		// A Mexican address with postcode emits both `MX` and `MEX` as country.
		await removePathIfPresent(scratch.path(OVERTURE_ADAPTER_ID))

		const mxInput = await writeFixture(
			Array.from({ length: 40 }, (_, i) => ({
				street: `CALLE FRANCISCO SARABIA ${i}`,
				number: String(900 + i),
				postcode: "90337",
				locality: "Apizaco",
			}))
		)

		await runAdapter({
			adapter: createOvertureAdapter(),
			adapterOptions: { inputPath: mxInput, country: "MX", countryFraction: 1, seed: 42 },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const mxEmitted = await loadRows()
		const mxCountries = new Set(mxEmitted.map((row) => row.components.country))

		expect(mxCountries.has("MX")).toBe(true)
		expect(mxCountries.has("MEX")).toBe(true)
	})
})
