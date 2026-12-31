// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The support-targets check over planted targets.
 *
 *   The check takes no input from its context: it reads the support targets from the imported `@mailwoman/codex/support`
 *   module and the gauntlet cases and release specification from this repository. The tests replace the target list.
 *   The depth test supplies one locality case so a change to the committed corpus cannot change the tested condition.
 */

import type { CountryISO2 } from "@mailwoman/codex/country/codes"
import type { SupportTarget } from "@mailwoman/codex/support"
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest"

import { DiagnosticSeverity, type RepoContext } from "#repo-health/check"

const planted = vi.hoisted(() => ({ targets: [] as unknown[] }))

vi.mock("@mailwoman/codex/support", async (importOriginal) => ({
	...(await importOriginal<typeof import("@mailwoman/codex/support")>()),
	get SUPPORT_TARGETS() {
		return planted.targets
	},
}))

const context: RepoContext = { repoRoot: "/checkout", trackedFiles: [] }

// Test files share one module graph per worker, so an earlier file may have
// loaded the check with the declared target list.
// Each case loads the check again after the reset.
beforeEach(() => {
	vi.resetModules()
})

// The next test file in this worker loads its modules without the replacement.
afterAll(() => {
	vi.resetModules()
})

/**
 * The messages of the errors the check reports when the declaration holds `targets`.
 */
async function errorsFor(targets: readonly SupportTarget[]): Promise<string[]> {
	planted.targets = [...targets]

	const { supportTargetsCheck } = await import("#repo-health/checks/locale/support-targets")
	const diagnostics = await supportTargetsCheck.run(context)

	return diagnostics
		.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error)
		.map((diagnostic) => diagnostic.message)
}

async function declaredTargets(): Promise<readonly SupportTarget[]> {
	const actual = await vi.importActual<typeof import("@mailwoman/codex/support")>("@mailwoman/codex/support")

	return actual.SUPPORT_TARGETS
}

describe("supportTargetsCheck", () => {
	it("reports a target whose country the registry refuses", async () => {
		const errors = await errorsFor([
			{ country: "ZZ" as CountryISO2, input: "en-Latn", embeddedNameScripts: [], depth: "street" },
		])

		expect(errors).toContainEqual(expect.stringMatching(/^ZZ × en-Latn: country ZZ/u))
	})

	it("reports a target in a script no gauntlet case of its country is written in", async () => {
		const [declared] = await declaredTargets()

		// Ogham is registered, and no address in the gauntlet is written in it.
		const errors = await errorsFor([{ ...declared!, input: "en-Ogam" }])

		expect(errors).toHaveLength(1)
		expect(errors[0]).toContain(`${declared!.country} × en-Ogam`)
	})

	it("reports a target declared twice", async () => {
		const [declared] = await declaredTargets()
		const errors = await errorsFor([declared!, declared!])

		expect(errors).toHaveLength(1)
		expect(errors[0]).toContain(`${declared!.country} × ${declared!.input}`)
	})

	it("reports no error for a target this repository declares", async () => {
		const [declared] = await declaredTargets()

		await expect(errorsFor([declared!])).resolves.toEqual([])
	})

	it("warns when no passing gauntlet case exercises the target's declared depth", async () => {
		planted.targets = [{ country: "JP", input: "ja-Jpan", embeddedNameScripts: [], depth: "postcode" }]
		const cases = await import("mailwoman/tools/eval-harness/gauntlet/cases/load")

		vi.spyOn(cases, "loadRegressionCases").mockResolvedValueOnce([
			{
				id: "test-jp-locality",
				input: "東京都新宿区",
				source: "test",
				addressKind: "jp_native",
				country: "JP",
				status: "pass",
				expectComponents: { municipality: "新宿区" },
				addedAt: "2026-12-24",
			},
		])

		const { supportTargetsCheck } = await import("#repo-health/checks/locale/support-targets")
		const diagnostics = await supportTargetsCheck.run(context)

		const warnings = diagnostics
			.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Warning)
			.map((diagnostic) => diagnostic.message)

		expect(warnings.some((message) => message.includes('declared depth "postcode"'))).toBe(true)
	})
})
