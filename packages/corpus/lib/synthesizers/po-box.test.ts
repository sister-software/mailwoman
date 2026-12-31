// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { makeLcg } from "@mailwoman/core/math/random"
import { describe, expect, it } from "vitest"

import {
	poBoxTemplateLocale,
	maybeNoisifyBoxNumber,
	supportedLocales,
	synthesizeMilitaryPoBoxRow,
	synthesizePoBoxRow,
} from "#synthesizers/po-box"
import type { CanonicalRow } from "#types"
import { alignRow } from "#utils"

describe("synthesizePoBoxRow", () => {
	it("US: replaces street with PO Box leader + number", () => {
		const row = synthesizePoBoxRow(
			{ locality: "Burlington", region: "VT", postcode: "05401", country: "US" },
			{ random: makeLcg(42), pickNumber: () => "123" }
		)

		expect(row).not.toBeNull()
		expect(row!.template).toBe("po-box")
		expect(row!.locale).toBe("en-US")
		expect(row!.raw).toContain("123")
		expect(row!.raw).toContain("Burlington")
		expect(row!.raw).toContain("VT")
		expect(row!.raw).toContain("05401")
		expect(row!.components.po_box).toBeDefined()
		expect(row!.components.po_box!).toMatch(/^(PO Box|P\.O\. Box|P\.O\.Box|PO BOX|POB|Post Office Box|Box) 123$/)
		expect(row!.components.street).toBeUndefined()
		expect(row!.components.house_number).toBeUndefined()
	})

	it("FR: uses BP / Boîte Postale leaders", () => {
		const row = synthesizePoBoxRow(
			{ locality: "Paris", region: "Île-de-France", postcode: "75001", country: "FR" },
			{ random: makeLcg(1), pickNumber: () => "42" }
		)

		expect(row).not.toBeNull()
		expect(row!.locale).toBe("fr-FR")
		expect(row!.components.po_box!).toMatch(/^(BP|B\.P\.|Boîte Postale|BP\.) 42$/)
	})

	it("ES: uses Apartado / Apdo. leaders", () => {
		const row = synthesizePoBoxRow(
			{ locality: "Madrid", region: "Madrid", postcode: "28001", country: "ES" },
			{ random: makeLcg(7), pickNumber: () => "100" }
		)

		expect(row).not.toBeNull()
		expect(row!.locale).toBe("es-ES")
		expect(row!.components.po_box!).toMatch(/^(Apdo\.|Apdo|Apartado|Apartado de Correos) 100$/)
	})

	it("AR: uses Casilla leaders", () => {
		const row = synthesizePoBoxRow(
			{ locality: "Buenos Aires", region: "CABA", postcode: "C1000", country: "AR" },
			{ random: makeLcg(13), pickNumber: () => "55" }
		)

		expect(row).not.toBeNull()
		expect(row!.locale).toBe("es-AR")
		expect(row!.components.po_box!).toMatch(/^(Casilla|Casilla de Correo|CC) 55$/)
	})

	it("NZ: Private Bag / Private Box / Response Bag / Community Mail Box leaders, region-less format", () => {
		const seen = new Set<string>()
		const random = makeLcg(5)

		for (let i = 0; i < 80; i++) {
			const row = synthesizePoBoxRow(
				{ locality: "Auckland", region: "", postcode: "1010", country: "NZ" },
				{ random, pickNumber: () => "12" }
			)

			expect(row).not.toBeNull()
			expect(row!.locale).toBe("en-NZ")

			expect(row!.components.po_box!).toMatch(
				/^(PO Box|P\.O\. Box|Post Office Box|Private Bag|Private Box|Response Bag|Community Mail Box) (?:12|1 2)$/
			)

			expect(row!.components.region).toBeUndefined()
			expect(row!.raw).toBe(`${row!.components.po_box}, Auckland 1010`)
			seen.add(row!.components.po_box!.replace(/ (?:12|1 2)$/, ""))

			const aligned = alignRow({
				raw: row!.raw,
				components: { po_box: row!.components.po_box!, locality: "Auckland", postcode: "1010" },
				country: "NZ",
				locale: row!.locale,
				source: "synth-po-box",
				source_id: `nz:${i}`,
				license: "synthetic fixture — not distributed",
			})

			expect(aligned.kind).toBe("labeled")

			if (aligned.kind === "labeled") {
				expect(aligned.row.span_tags).toEqual(["po_box", "locality", "postcode"])
			}
		}

		expect(seen.has("Private Bag")).toBe(true)
		expect(seen.has("Private Box")).toBe(true)
		expect(seen.has("Response Bag")).toBe(true)
		expect(seen.has("Community Mail Box")).toBe(true)
	})

	it("AU: GPO Box / Locked Bag / Private Bag / Community Mail Bag leaders align cleanly (#517)", () => {
		const seen = new Set<string>()
		const random = makeLcg(19)

		for (let i = 0; i < 80; i++) {
			const row = synthesizePoBoxRow(
				{ locality: "Sydney", region: "NSW", postcode: "2001", country: "AU" },
				{ random, pickNumber: () => "1234" }
			)

			expect(row).not.toBeNull()
			expect(row!.locale).toBe("en-AU")
			expect(row!.components.region).toBe("NSW")
			expect(row!.components.postcode).toBe("2001")
			seen.add(row!.components.po_box!.replace(/ [\d,\- ]+$/, ""))

			const aligned = alignRow({
				raw: row!.raw,
				components: {
					po_box: row!.components.po_box!,
					locality: "Sydney",
					region: "NSW",
					postcode: "2001",
				},
				country: "AU",
				locale: row!.locale,
				source: "synth-po-box",
				source_id: `au:${i}`,
				license: "synthetic fixture — not distributed",
			})

			expect(aligned.kind).toBe("labeled")

			if (aligned.kind === "labeled") {
				expect(aligned.row.span_tags).toEqual(["po_box", "locality", "region", "postcode"])
			}
		}

		expect(seen.has("GPO Box")).toBe(true)
		expect(seen.has("Locked Bag")).toBe(true)
		expect(seen.has("Private Bag")).toBe(true)
		expect(seen.has("Community Mail Bag")).toBe(true)
	})

	it("PMB variant: when locale supports it and street is provided", () => {
		const row = synthesizePoBoxRow(
			{
				locality: "New York",
				region: "NY",
				postcode: "10001",
				country: "US",
				street: "Main St",
				houseNumber: "100",
			},
			{ random: makeLcg(99), pickNumber: () => "200", pmbRatio: 1 }
		)

		expect(row).not.toBeNull()
		expect(row!.template).toBe("pmb-with-street")
		expect(row!.components.street).toBe("Main St")
		expect(row!.components.house_number).toBe("100")
		expect(row!.components.po_box).toBeDefined()
		expect(row!.components.po_box!).toMatch(/^(PMB|#) 200$/)
		expect(row!.raw).toContain("Main St")
		expect(row!.raw).toContain(row!.components.po_box!)
	})

	it("standard PO box: drops street even if provided", () => {
		const row = synthesizePoBoxRow(
			{
				locality: "Burlington",
				region: "VT",
				postcode: "05401",
				country: "US",
				street: "Main St",
				houseNumber: "100",
			},
			{ random: makeLcg(42), pickNumber: () => "123", pmbRatio: 0 }
		)

		expect(row!.template).toBe("po-box")
		expect(row!.components.street).toBeUndefined()
		expect(row!.components.house_number).toBeUndefined()
	})

	it("refuses a country no layout names, rather than writing it in US order", () => {
		expect(poBoxTemplateLocale("ZZ")).toBe("en-US")

		const row = synthesizePoBoxRow(
			{ locality: "Somewhere", region: "??", postcode: "00000", country: "ZZ" },
			{ random: makeLcg(3), pickNumber: () => "1" }
		)

		expect(row).toBeNull()
	})

	it("writes each country's own order: FR puts the postcode first and drops the region", () => {
		const row = synthesizePoBoxRow(
			{ locality: "Paris", region: "Île-de-France", postcode: "75001", country: "FR" },
			{ random: () => 0.5, pickNumber: () => "123" }
		)

		expect(row!.raw).toBe("Boîte Postale 123, 75001 Paris")
		expect(row!.components.region).toBeUndefined()
		expect(row!.components.postcode).toBe("75001")
	})
})

describe("SynthesizeMilitaryPoBoxRow", () => {
	it("generates a unit-line po_box + APO/FPO/DPO locality + AA/AE/AP region + theater ZIP", () => {
		const row = synthesizeMilitaryPoBoxRow({ random: makeLcg(7) })
		expect(row.template).toBe("military-po-box")
		expect(row.locale).toBe("en-US")
		expect(row.components.po_box!).toMatch(/^(PSC|CMR|Unit) \d+( Box \d+)?$/)
		expect(["APO", "FPO", "DPO"]).toContain(row.components.locality)
		expect(["AA", "AE", "AP"]).toContain(row.components.region)
		expect(row.components.postcode!).toMatch(/^\d{5}$/)

		for (const v of [row.components.po_box, row.components.locality, row.components.region, row.components.postcode]) {
			expect(row.raw).toContain(v!)
		}
	})

	it("Aligns cleanly through alignRow (po_box + locality + region + postcode without quarantine)", () => {
		for (const seed of [11, 23, 42, 7, 100]) {
			const row = synthesizeMilitaryPoBoxRow({ random: makeLcg(seed) })

			const canonical: CanonicalRow = {
				...row,
				source: "synth-po-box",
				source_id: `mil:${seed}`,

				country: row.locale.split("-")[1] ?? "US",
				license: "synthetic fixture — not distributed",
			}

			const result = alignRow(canonical)
			expect(result.kind, `should align, raw=${row.raw}`).toBe("labeled")

			if (result.kind !== "labeled") continue
			expect(result.row.labels).toContain("B-po_box")
			expect(result.row.labels).toContain("B-locality")
			expect(result.row.labels).toContain("B-postcode")
		}
	})

	it("covers CMR/PSC/Unit Box formats, APO/FPO/DPO localities, AA/AE/AP regions, and case variants (#517)", () => {
		const random = makeLcg(517)
		const units = new Set<string>()
		const localities = new Set<string>()
		const regions = new Set<string>()
		let sawUpper = false
		let sawLower = false
		let sawUnitBox = false

		for (let i = 0; i < 150; i++) {
			const row = synthesizeMilitaryPoBoxRow({ random, varyCase: true })
			const poBox = row.components.po_box!

			units.add(poBox.split(" ")[0]!.toUpperCase())
			localities.add(row.components.locality!.toUpperCase())
			regions.add(row.components.region!.toUpperCase())

			if (/^UNIT \d+ BOX \d+$/u.test(poBox) || /^PSC \d+ BOX \d+$/u.test(poBox) || /^CMR \d+ BOX \d+$/u.test(poBox)) {
				sawUpper = true
			}

			if (/^(psc|cmr|unit) \d+/u.test(poBox) && row.components.locality === row.components.locality!.toLowerCase()) {
				sawLower = true
			}

			if (/^unit \d+ box \d+$/iu.test(poBox)) {
				sawUnitBox = true
			}

			const aligned = alignRow({
				raw: row.raw,
				components: {
					po_box: row.components.po_box!,
					locality: row.components.locality!,
					region: row.components.region!,
					postcode: row.components.postcode!,
				},
				country: "US",
				locale: "en-US",
				source: "synth-po-box",
				source_id: `mil-var:${i}`,
				license: "synthetic fixture — not distributed",
			})

			expect(aligned.kind).toBe("labeled")

			if (aligned.kind === "labeled") {
				expect(aligned.row.span_tags).toEqual(["po_box", "locality", "region", "postcode"])
			}
		}

		expect([...units].toSorted()).toEqual(["CMR", "PSC", "UNIT"])
		expect([...localities].toSorted()).toEqual(["APO", "DPO", "FPO"])
		expect([...regions].toSorted()).toEqual(["AA", "AE", "AP"])
		expect(sawUpper).toBe(true)
		expect(sawLower).toBe(true)
		expect(sawUnitBox).toBe(true)
	})
})

describe("maybeNoisifyBoxNumber", () => {
	it("returns original number when random > 0.1", () => {
		expect(maybeNoisifyBoxNumber("12345", () => 0.5)).toBe("12345")
	})

	it("applies noise when random <= 0.1", () => {
		let attempts = 0

		const rng = (() => {
			const seq = [0.05, 0.5, 0.05, 0.99, 0.05, 0.01]

			return () => seq[attempts++ % seq.length]!
		})()

		const result = maybeNoisifyBoxNumber("12345", rng)

		// The noise only groups the digits, so the result differs and its digits are the input's.
		expect(result).not.toBe("12345")
		expect(result.replaceAll(/\D/gu, "")).toBe("12345")
	})
})

describe("poBoxTemplateLocale", () => {
	it("stays template-scoped: a locale without a PO-box template falls back to en-US", () => {
		expect(supportedLocales()).not.toContain("de-DE")
		expect(poBoxTemplateLocale("DE")).toBe("en-US")
		expect(poBoxTemplateLocale("Germany")).toBe("en-US")
		expect(poBoxTemplateLocale("France")).toBe("fr-FR")
	})
})

describe("supportedLocales", () => {
	it("returns the locale template list", () => {
		const locs = supportedLocales()
		expect(locs).toContain("en-US")
		expect(locs).toContain("fr-FR")
		expect(locs).toContain("es-ES")
		expect(locs).toContain("en-AU")
	})
})
