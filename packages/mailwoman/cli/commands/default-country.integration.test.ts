// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { spec as parseSpec } from "mailwoman/commands/parse"
import { describe, expect, test, vi } from "vitest"

import { parseCommand } from "#cli/native/spec"
import { $public } from "#env"
import { localeToCountry, resolverDefaultCountry } from "#geocode/scope/country"
import { mailwomanCLIPath } from "#package/metadata"
import { withCLISpawnLockAsync } from "#test-kit/cli-spawn-lock"

const CLI_SPAWN_TIMEOUT_MS = 60_000
const CLI_TEST_TIMEOUT_MS = 120_000

vi.setConfig({ testTimeout: CLI_TEST_TIMEOUT_MS })

const cliBin = await mailwomanCLIPath()
const GLOBAL_WOF = $public.MAILWOMAN_WOF_GLOBAL_DB ?? wofDatabasePath("admin-global-priority.db")

describe("localeToCountry", () => {
	test("infers the ISO country from a BCP-47 region subtag", () => {
		expect(localeToCountry("en-US")).toBe("US")
		expect(localeToCountry("fr-FR")).toBe("FR")
		expect(localeToCountry("de-DE")).toBe("DE")
	})

	test("ignores script subtags and language-only tags (no guessing)", () => {
		expect(localeToCountry("en")).toBeNull()
		expect(localeToCountry("zh-Hant")).toBeNull()
		expect(localeToCountry(null)).toBeNull()
	})

	test("reads the trailing region of a multi-subtag tag", () => {
		expect(localeToCountry("zh-Hant-TW")).toBe("TW")
	})
})

describe("resolverDefaultCountry", () => {
	test("explicit --default-country wins over the locale", () => {
		expect(resolverDefaultCountry({ defaultCountry: "FR", locale: "en-US" })).toEqual({
			country: "FR",
			source: "caller",
		})
	})

	test("falls back to the locale's country when unset", () => {
		expect(resolverDefaultCountry({ locale: "de-DE" })).toEqual({ country: "DE", source: "inferred" })
	})

	test("'none' disables the filter", () => {
		expect(resolverDefaultCountry({ defaultCountry: "none", locale: "en-US" })).toBeNull()
	})
})

describe("--country-scope separates country policy from the resolver backend", () => {
	test("'auto' passes the locale country as an inferred scope", () => {
		expect(resolverDefaultCountry({ locale: "en-US" })).toEqual({ country: "US", source: "inferred" })
	})

	test("'locale' scopes by the locale country as the caller's choice, which evidence never withholds", () => {
		expect(resolverDefaultCountry({ locale: "en-US", countryScope: "locale" })).toEqual({
			country: "US",
			source: "caller",
		})
	})

	test("'none' disables the locale scope", () => {
		expect(resolverDefaultCountry({ locale: "en-US", countryScope: "none" })).toBeNull()
	})

	test("an explicit --default-country outranks every scope", () => {
		expect(resolverDefaultCountry({ defaultCountry: "FR", locale: "en-US", countryScope: "none" })).toEqual({
			country: "FR",
			source: "caller",
		})

		expect(resolverDefaultCountry({ defaultCountry: "none", locale: "en-US", countryScope: "locale" })).toBeNull()
	})
})

describe("--default-country schema validation", () => {
	test("accepts an explicit ISO country", () => {
		expect(parseCommand(parseSpec, ["--default-country", "US", "address"]).values["default-country"]).toBe("US")
	})

	test("is optional (undefined when omitted)", () => {
		expect(parseCommand(parseSpec, ["address"]).values["default-country"]).toBeUndefined()
	})
})

// oxlint-disable-next-line vitest/valid-title, vitest/valid-describe-callback -- an aliased describe. the title and callback arrive where it is invoked
const describeIfGlobal = describe.skipIf(!(await pathExists(GLOBAL_WOF)))

describeIfGlobal(`parse --resolve against the global WOF (${GLOBAL_WOF})`, () => {
	const run = (address: string, extra: string[] = []) =>
		withCLISpawnLockAsync(() =>
			runFile(
				"node",
				[cliBin, "parse", "--neural", "--resolve", "--resolve-db", GLOBAL_WOF, "--format", "xml", ...extra, address],
				{
					env: childEnv({ NODE_NO_WARNINGS: "1" }),
					maxBuffer: 4 * 1024 * 1024,
					timeout: CLI_SPAWN_TIMEOUT_MS,
				}
			)
		)

	const resolvedPlaceLat = (xml: string): number | null => {
		const localityMatch = /<locality[^>]*lat="([-0-9.]+)"/.exec(xml)

		if (localityMatch) return Number(localityMatch[1])

		const regionMatch = /<region[^>]*lat="([-0-9.]+)"/.exec(xml)

		return regionMatch ? Number(regionMatch[1]) : null
	}

	test(
		"default (US inferred from en-US) resolves New York to the US city, not a foreign homonym",
		async () => {
			const { stdout } = await run("350 5th Ave, New York, NY 10118")

			const m = /locality[^>]*lat="(4[01]\.\d+)" lon="(-7[34]\.\d+)"/.exec(stdout)
			expect(m, `expected a NYC-range locality coordinate, got:\n${stdout}`).not.toBeNull()
		},
		CLI_TEST_TIMEOUT_MS
	)

	test(
		"--default-country scoping is a real mechanism: US vs FR flips the resolved namesake",
		async () => {
			const usLat = resolvedPlaceLat((await run("Paris", ["--default-country", "US"])).stdout)
			const frLat = resolvedPlaceLat((await run("Paris", ["--default-country", "FR"])).stdout)

			expect(usLat, "expected a resolved Paris place under --default-country US").not.toBeNull()
			expect(frLat, "expected a resolved Paris place under --default-country FR").not.toBeNull()

			expect(usLat!).toBeGreaterThan(30)
			expect(usLat!).toBeLessThan(45)
			expect(frLat!).toBeGreaterThan(45)

			expect(usLat).not.toBe(frLat)
		},
		CLI_TEST_TIMEOUT_MS
	)

	test("AdminCoherence (default-ON,) binds a namesake to its region token even with no country scope", async () => {
		const lat = resolvedPlaceLat((await run("Paris, TX", ["--default-country", "none"])).stdout)

		expect(lat, "expected a Paris locality").not.toBeNull()
		expect(lat!).toBeGreaterThan(32)
		expect(lat!).toBeLessThan(36)
	})

	test(
		"parse --resolve withholds the inferred US scope for Ciudad de México and Shanghai, matching geocode (#1669)",
		async () => {
			const runPipeline = (address: string, extra: string[] = []) =>
				withCLISpawnLockAsync(() =>
					runFile("node", [cliBin, "parse", "--resolve", "--format", "xml", ...extra, address], {
						env: childEnv({ NODE_NO_WARNINGS: "1" }),
						maxBuffer: 4 * 1024 * 1024,
						timeout: CLI_SPAWN_TIMEOUT_MS,
					})
				)

			const cdmxLat = resolvedPlaceLat((await runPipeline("Av. Insurgentes Sur 1602, Ciudad de México")).stdout)

			expect(cdmxLat, "expected Ciudad de México to resolve in Mexico, not Mexico, Missouri").not.toBeNull()
			expect(cdmxLat!).toBeGreaterThan(18)
			expect(cdmxLat!).toBeLessThan(21)

			const shanghaiLat = resolvedPlaceLat((await runPipeline("Nanjing Road, Huangpu, Shanghai")).stdout)

			expect(shanghaiLat, "expected Shanghai to resolve in China, not Shanghai, West Virginia").not.toBeNull()
			expect(shanghaiLat!).toBeGreaterThan(30)
			expect(shanghaiLat!).toBeLessThan(32)

			const frOut = (await runPipeline("12 Bd Haussmann, 75009 Paris")).stdout

			expect(frOut).toContain(">Boulevard</street_prefix>")
		},
		CLI_TEST_TIMEOUT_MS
	)
})
