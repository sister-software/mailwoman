// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { removePathIfPresent, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { describe, expect, it } from "vitest"

import { runAdapter } from "#runner"
import { BAN_ADAPTER_ID, createBanAdapter } from "#sdk/fr/adapters/ban/adapter"
import { writeStreetIndex } from "#street-index/write"
import { readCanonicalRows, useScratchDir } from "#tools/test-kit"
import { alignRow } from "#utils"

const scratch = useScratchDir("ban")

const fixtureCSV = workspacePath("corpus", "fixtures", "ban", "sample.csv")

describe("ban adapter against fixture sample.csv", () => {
	it("emits a row per CSV record under Licence Ouverte (the elected BAN license, #26)", async () => {
		const manifest = await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		// The fixture holds 18 records.
		// The Pirae row has no `nom_voie`, so the street check drops it and 17 rows remain.
		expect(manifest.yielded).toBe(17)

		const rows = await readCanonicalRows(scratch.path, BAN_ADAPTER_ID)

		expect(rows).toHaveLength(17)
		expect(rows.every((r) => r.license === "Licence Ouverte 2.0")).toBe(true)
		expect(rows.every((r) => r.source === BAN_ADAPTER_ID)).toBe(true)
		// One language across every jurisdiction, with the region carrying the jurisdiction.
		expect(rows.every((r) => r.locale === `fr-${r.country}`)).toBe(true)
	})

	it("reads each row's country from its INSEE commune code", async () => {
		await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await readCanonicalRows(scratch.path, BAN_ADAPTER_ID)
		const byCountry = new Map<string, number>()

		for (const row of rows) {
			byCountry.set(row.country, (byCountry.get(row.country) ?? 0) + 1)
		}

		expect(Object.fromEntries(byCountry)).toEqual({
			FR: 7,
			GP: 1,
			MQ: 1,
			GF: 1,
			RE: 1,
			PM: 1,
			YT: 1,
			BL: 1,
			MF: 1,
			PF: 1,
			NC: 1,
		})
	})

	it("keeps only the named jurisdiction's rows when --country is given", async () => {
		const manifest = await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV, country: "GP" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.yielded).toBe(1)

		const rows = await readCanonicalRows(scratch.path, BAN_ADAPTER_ID)

		expect(rows[0]!.country).toBe("GP")
		expect(rows[0]!.locale).toBe("fr-GP")
		expect(rows[0]!.raw).toBe("202 Chemin de Bois Rimbault, 97123 Baillif")
	})

	it("composes the canonical FR raw line", async () => {
		await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await readCanonicalRows(scratch.path, BAN_ADAPTER_ID)

		const rivoli = rows.find((r) => r.raw.includes("Rivoli") && r.components.house_number === "1")
		expect(rivoli?.raw).toBe("1 Rue de Rivoli, 75001 Paris")

		expect(rivoli?.components).toEqual({
			house_number: "1",
			street_prefix: "Rue",
			street: "de Rivoli",
			postcode: "75001",
			locality: "Paris",
		})

		const champs = rows.find((r) => r.raw.includes("Champs"))
		expect(champs?.raw).toBe("1 bis Avenue des Champs-Élysées, 75008 Paris")
		expect(champs?.components.house_number).toBe("1 bis")
	})

	it("labels a building written at the end of the street as the unit when the street index holds the street", async () => {
		const csv = scratch.path("bat.csv")

		await writeLocalTextFile(
			[
				"id;id_fantoir;numero;rep;nom_voie;code_postal;code_insee;nom_commune",
				"2A249_0010_00002;2A2490010;2;;Rue du General Charles de Gaulle Bat B;20110;2A249;Propriano",
			].join("\n") + "\n",
			csv
		)

		const streetIndex = scratch.path("street-index.db")

		await writeStreetIndex(
			[{ country: "FR", street: "Rue du Général Charles de Gaulle", locality: "Propriano" }],
			streetIndex
		)

		await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: csv, streetIndex },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const [row] = await readCanonicalRows(scratch.path, BAN_ADAPTER_ID)

		// La Poste prints the delivery point above the street, so the rendered row leads with it.
		expect(row?.raw).toBe("Bat B, 2 Rue du General Charles de Gaulle, 20110 Propriano")

		expect(row?.components).toEqual({
			house_number: "2",
			street_prefix: "Rue",
			street: "du General Charles de Gaulle",
			unit: "Bat B",
			postcode: "20110",
			locality: "Propriano",
		})
	})

	it("rejects a jurisdiction BAN does not publish", async () => {
		await expect(
			runAdapter({
				adapter: createBanAdapter(),
				adapterOptions: { inputPath: fixtureCSV, country: "US" },
				outputDir: scratch.path,
				corpusVersion: "0.1.0",
			})
		).rejects.toThrow(/the dataset covers FR, GP/)
	})

	it("honors --limit", async () => {
		const manifest = await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV, limit: 2 },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.yielded).toBe(2)
		expect(manifest.written).toBe(2)
	})

	it("source_id uses BAN's native id (deterministic)", async () => {
		await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await readCanonicalRows(scratch.path, BAN_ADAPTER_ID)

		expect(rows[0]!.source_id).toBe("ban-75108_0001_00001-75001")
	})

	it("two runs over the same CSV produce identical sha256", async () => {
		const a = await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		await removePathIfPresent(scratch.path(BAN_ADAPTER_ID))

		const b = await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(a.sha256).toBe(b.sha256)
	})

	it("renders a deterministic ~5% share of French postcode-first and separator shapes with exact postcode spans", async () => {
		const csv = scratch.path("postcode-first.csv")
		const lines = ["id;id_fantoir;numero;rep;nom_voie;code_postal;code_insee;nom_commune"]

		for (let i = 0; i < 600; i++) {
			const num = String(i + 1)
			const cp = String(35_000 + i)

			lines.push(`47252_${String(i).padStart(4, "0")}_${num};472520001;${num};;Rue Mozart;${cp};47252;Commune-${i}`)
		}

		await writeLocalTextFile(lines.join("\n") + "\n", csv)

		await runAdapter({
			adapter: createBanAdapter(),
			adapterOptions: { inputPath: csv },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await readCanonicalRows(scratch.path, BAN_ADAPTER_ID)
		expect(rows).toHaveLength(600)

		const canonicalCount = rows.filter((r) => /^\d+ Rue Mozart, \d{5} Commune-\d+$/.test(r.raw)).length
		const pcStreetLoc = rows.filter((r) => /^\d{5}, \d+ Rue Mozart, Commune-\d+$/.test(r.raw))
		const pcCommaLoc = rows.filter((r) => /^\d{5}, Commune-\d+$/.test(r.raw))
		const pcDashLoc = rows.filter((r) => /^\d{5} - Commune-\d+$/.test(r.raw))
		const pcLocStreet = rows.filter((r) => /^\d{5}, Commune-\d+, \d+ Rue Mozart$/.test(r.raw))
		const pcDashStreetLoc = rows.filter((r) => /^\d{5} - \d+ Rue Mozart, Commune-\d+$/.test(r.raw))

		// Majority (~95%) stays in canonical French street-first order.
		expect(canonicalCount).toBeGreaterThan(540)
		expect(canonicalCount).toBeLessThan(595)

		// All five postcode-first and separator shapes appear.
		expect(pcStreetLoc.length).toBeGreaterThan(0)
		expect(pcCommaLoc.length).toBeGreaterThan(0)
		expect(pcDashLoc.length).toBeGreaterThan(0)
		expect(pcLocStreet.length).toBeGreaterThan(0)
		expect(pcDashStreetLoc.length).toBeGreaterThan(0)

		// Every postcode-first and separator row aligns with `postcode` as its first span.
		for (const row of [...pcStreetLoc, ...pcCommaLoc, ...pcDashLoc, ...pcLocStreet, ...pcDashStreetLoc]) {
			const aligned = alignRow(row)

			expect(aligned.kind, row.raw).toBe("labeled")

			if (aligned.kind === "labeled") {
				expect(aligned.row.span_tags?.[0]).toBe("postcode")
				const start = aligned.row.span_starts?.[0]
				const end = aligned.row.span_ends?.[0]

				expect(start).toBeDefined()
				expect(end).toBeDefined()
				expect(aligned.row.raw.slice(start!, end!)).toBe(row.components.postcode)
			}
		}
	})
})
