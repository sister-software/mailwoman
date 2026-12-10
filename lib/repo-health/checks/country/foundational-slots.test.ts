// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { DiagnosticSeverity } from "#repo-health/check"
import { noSingleCountryFoundationalSlotCheck } from "#repo-health/checks/country/foundational-slots"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function runFoundationalSlotCheck(files: Readonly<Record<string, string>>) {
	const root = fixtures.use(await temporaryDirectory("foundational-slots-")).path

	for (const [file, text] of Object.entries(files)) {
		await makeDirectories(root(file.slice(0, file.lastIndexOf("/"))))
		await writeLocalTextFile(text, root(file))
	}

	return noSingleCountryFoundationalSlotCheck.run({
		repoRoot: root.toString(),
		trackedFiles: Object.keys(files),
	})
}

describe("no-single-country-foundational-slot", () => {
	it("scopes scanning to runtime and Worker packages and skips tests, codex, corpus, and pipeline tools", async () => {
		const diagnostics = await runFoundationalSlotCheck({
			"packages/gazetteer-worker/lib/streets.test.ts": `const bad = "mailwoman/streets/gb-os-open-roads.db"\n`,
			"packages/codex/lib/us/state.ts": `export const ADDRESS_LAYER_VERSIONS = { US: "2026-12-03" }\n`,
			"packages/corpus/lib/gb/adapters/open-roads.ts": `const key = "streets/gb-open-roads.db"\n`,
			"packages/gazetteer/tools/pipeline/streets/us-tiger.ts": `const key = "street/us/ny/interp.db"\n`,
			"packages/mailwoman/lib/geocode/layers/us/new-bad.ts": `export function usStreetTablePath() { return "" }\n`,
		})

		const errors = diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)

		expect(errors).toHaveLength(1)
		expect(errors[0]?.file).toBe("packages/mailwoman/lib/geocode/layers/us/new-bad.ts")
		expect(errors[0]?.message).toContain("usStreetTablePath")
	})

	it("catches country- and publisher-specific artifact keys, URLs, and filenames", async () => {
		const diagnostics = await runFoundationalSlotCheck({
			"packages/gazetteer-worker/lib/bad.ts": `
				const a = "mailwoman/streets/gb-os-open-roads.db"
				const b = \`\${base}street/us/\${slug}/interp.db\`
				const c = "coastal-england.db"
				const d = "zoning-ireland.db"
				const e = "postcode-gb.bin"
				const f = "fst-en-US-slim.bin"
			`,
		})

		const errors = diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)

		expect(errors).toHaveLength(6)

		expect(errors.map((error) => error.message)).toEqual(
			expect.arrayContaining([
				expect.stringContaining("mailwoman/streets/gb-os-open-roads.db"),
				expect.stringContaining("street/us/"),
				expect.stringContaining("coastal-england.db"),
				expect.stringContaining("zoning-ireland.db"),
				expect.stringContaining("postcode-gb.bin"),
				expect.stringContaining("fst-en-US-slim.bin"),
			])
		)
	})

	it("catches single-country service tokens, option properties, and publisher wire unions", async () => {
		const diagnostics = await runFoundationalSlotCheck({
			"packages/api/lib/bad-slot.ts": `
				export const BANLayerService = createToken("ban")
				export interface Options {
					preferGBSectorPostcodes?: boolean
				}
				export type StreetTableSource = "os-open-roads" | "openstreetmap"
				export function usInterpolationSlug(slug: string) { return slug }
			`,
		})

		const errors = diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)

		expect(errors).toHaveLength(4)

		expect(errors.map((error) => error.message)).toEqual(
			expect.arrayContaining([
				expect.stringContaining("BANLayerService"),
				expect.stringContaining("preferGBSectorPostcodes"),
				expect.stringContaining("os-open-roads"),
				expect.stringContaining("usInterpolationSlug"),
			])
		)
	})

	it("catches 1-2 country static layer-discovery maps and lists", async () => {
		const diagnostics = await runFoundationalSlotCheck({
			"packages/mailwoman/lib/geocode/layers/bad-map.ts": `
				export const ADDRESS_LAYER_VERSIONS = { US: "2026-12-03" }
				const NATIONAL_REGISTER_COUNTRIES = ["au"] as const
				const CONVENTIONAL_NATIONAL_STREET_FILES = { gb: "streets-gb.db", fr: "streets-fr.db" }
			`,
		})

		const errors = diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)

		expect(errors).toHaveLength(3)

		expect(errors.map((error) => error.message)).toEqual(
			expect.arrayContaining([
				expect.stringContaining("ADDRESS_LAYER_VERSIONS"),
				expect.stringContaining("NATIONAL_REGISTER_COUNTRIES"),
				expect.stringContaining("CONVENTIONAL_NATIONAL_STREET_FILES"),
			])
		)
	})

	it("passes clean multi-country manifest-driven runtime code without errors", async () => {
		const diagnostics = await runFoundationalSlotCheck({
			"packages/gazetteer-worker/lib/clean.ts": `
				// Comments mentioning streets/gb-os-open-roads.db or os-open-roads are ignored by AST checks.
				export const DEFAULT_STREET_INDEX_KEY = "mailwoman/streets/index.json"
				export const StreetTablesService = createToken("street-tables")
				export interface StreetResponse {
					source: string | null
					release?: string
					license: string | null
				}
				export function streetManifestURL(country: string, version: string): string {
					return \`streets/\${country.toLowerCase()}/\${version}/manifest.json\`
				}
			`,
		})

		const errors = diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)

		expect(errors).toEqual([])
	})

	it("admits tracked #3842 legacy sites, errors on new sites, and warns when a baseline entry is absent", async () => {
		const diagnostics = await runFoundationalSlotCheck({
			"packages/mailwoman/lib/browser-runtime/resources.ts": `
				export const ADDRESS_LAYER_VERSIONS = { US: "2026-12-03" }
				export const NEW_GB_FILE = "streets/gb-new.db"
			`,
		})

		const errors = diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)
		const warnings = diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Warning)

		expect(errors).toHaveLength(1)
		expect(errors[0]?.file).toBe("packages/mailwoman/lib/browser-runtime/resources.ts")
		expect(errors[0]?.message).toContain("streets/gb-new.db")
		expect(warnings.some((warning) => warning.message.includes("postcode-gb.bin"))).toBe(true)
		expect(warnings.some((warning) => warning.message.includes("ADDRESS_LAYER_VERSIONS"))).toBe(false)
	})
})
