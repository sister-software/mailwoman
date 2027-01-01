// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { removePathIfPresent } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { describe, expect, it } from "vitest"

import { runAdapter } from "#runner"
import {
	USGOV_SAMHSA_ADAPTER_ID,
	USGOV_SAMHSA_DEFAULT_LICENSE,
	createUsgovSamhsaTreatmentLocatorAdapter,
} from "#sdk/us/adapters/usgov/samhsa-treatment-locator/adapter"
import { readCanonicalRows, useScratchDir } from "#tools/test-kit"
import { alignRow } from "#utils"

const scratch = useScratchDir("samhsa")

const loadRows = () => readCanonicalRows(scratch.path, USGOV_SAMHSA_ADAPTER_ID)

const fixtureCSV = workspacePath("corpus", "fixtures", "usgov-samhsa-treatment-locator", "sample.csv")

describe("usgov-samhsa-treatment-locator adapter against fixture sample.csv", () => {
	it("emits one row per valid CSV record + drops invalid ones", async () => {
		const m = await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		// 9 fixture rows minus 1 (invalid state "ZZ" on row SR0009).
		// SR0008 has empty name1 but non-empty name2, so composeVenue returns the parent org → still emitted.
		expect(m.yielded).toBe(8)
		const rows = await loadRows()
		expect(rows).toHaveLength(8)
		expect(rows.every((r) => r.country === "US")).toBe(true)
		expect(rows.every((r) => r.locale === "en-US")).toBe(true)
		expect(rows.every((r) => r.license === USGOV_SAMHSA_DEFAULT_LICENSE)).toBe(true)
		expect(rows.every((r) => r.source === USGOV_SAMHSA_ADAPTER_ID)).toBe(true)
	})

	it("joins name1 + name2 with ' - ' when both are present", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const row = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0002")!
		expect(row.components.venue).toBe("Mountain Plains Counseling Services - Catholic Charities of Wyoming")
	})

	it("labels a designator second line as the unit", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const row = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0001")!
		expect(row.components).toMatchObject({ house_number: "500", street: "SW Madison St", unit: "Suite 300" })
	})

	it("keeps a narrative second line that opens with a designator verbatim as the unit, and drops one without", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const row = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0003")!
		expect(row.components).toMatchObject({ street: "Elmwood Ave", unit: "Suite C, behind main building" })

		const floor = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0002")!
		expect(floor.components).toMatchObject({ street: "Capitol Ave" })
		expect(floor.components.unit).toBeUndefined()
	})

	it("kryptonite case: 'Buffalo Treatment Services' + 'Buffalo NY' aligns to disjoint spans", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const row = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0003")!
		const result = alignRow(row)
		expect(result.kind).toBe("labeled")

		if (result.kind !== "labeled") return
		const buffaloIndices = result.row.tokens.map((t, i) => (t === "Buffalo" ? i : -1)).filter((i) => i >= 0)
		expect(buffaloIndices).toHaveLength(2)
		expect(result.row.labels[buffaloIndices[0]!]).toBe("B-venue")
		expect(result.row.labels[buffaloIndices[1]!]).toBe("B-locality")
	})

	it("hyphenated NYC-style house number splits cleanly", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const row = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0004")!
		expect(row.components.house_number).toBe("40-12")
		expect(row.components.street).toBe("Bell Blvd")
	})

	it("labels a whole-line PO Box as po_box", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const row = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0007")!
		expect(row.components.house_number).toBeUndefined()
		expect(row.components.street).toBeUndefined()
		expect(row.components.po_box).toBe("PO Box 5678")
	})

	it("uses name2 as fallback venue when name1 is empty", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		const row = rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0008")!
		expect(row.components.venue).toBe("Some Parent Org")
	})

	it("drops rows whose state is not a recognized USPS abbreviation", async () => {
		await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		const rows = await loadRows()
		expect(rows.find((r) => r.source_id === "usgov-samhsa-treatment-locator-SR0009")).toBeUndefined()
	})

	it("rejects non-US --country", async () => {
		await expect(
			runAdapter({
				adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
				adapterOptions: { inputPath: fixtureCSV, country: "FR" },
				outputDir: scratch.path,
				corpusVersion: "0.1.0",
			})
		).rejects.toThrow(/only US supported/)
	})

	it("honors --limit", async () => {
		const m = await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV, limit: 3 },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(m.yielded).toBe(3)
		expect(m.written).toBe(3)
	})

	it("two runs against the same fixture produce identical sha256", async () => {
		const a = await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		await removePathIfPresent(scratch.path(USGOV_SAMHSA_ADAPTER_ID))

		const b = await runAdapter({
			adapter: createUsgovSamhsaTreatmentLocatorAdapter(),
			adapterOptions: { inputPath: fixtureCSV },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(a.sha256).toBe(b.sha256)
	})
})
