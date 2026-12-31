// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The shipping-scope comparison: an unplaced shipping country, an admitted reason, and two kinds of stale reason.
 */

import { describe, expect, it } from "vitest"

import { compareShippingScope, localeScopeCheck } from "#repo-health/checks/locale/scope"
import { plantFixtureRepository } from "#repo-health/test/fixture-repository"

const messages = (scope: Parameters<typeof compareShippingScope>[0]): string[] =>
	compareShippingScope(scope).map((diagnostic) => diagnostic.message)

describe("compareShippingScope", () => {
	it("passes when every shipping country holds a support target", () => {
		expect(messages({ shipping: new Set(["US", "FR"]), targeted: new Set(["US", "FR"]), untargeted: {} })).toEqual([])
	})

	it("reports a shipping country with neither a support target nor a reason", () => {
		expect(messages({ shipping: new Set(["US", "CN"]), targeted: new Set(["US"]), untargeted: {} })).toEqual([
			"CN ships a weights package, holds no support target, and has no entry in untargetedShippingLocales saying why",
		])
	})

	it("admits a shipping country without a support target when a reason is stated", () => {
		expect(
			messages({ shipping: new Set(["US", "CN"]), targeted: new Set(["US"]), untargeted: { CN: "no open source" } })
		).toEqual([])
	})

	it("reports a reason whose country now holds a support target", () => {
		expect(messages({ shipping: new Set(["GB"]), targeted: new Set(["GB"]), untargeted: { GB: "stale" } })).toEqual([
			"untargetedShippingLocales still lists GB, which now holds a support target; remove the entry",
		])
	})

	it("reports a reason whose country stopped shipping", () => {
		expect(messages({ shipping: new Set(), targeted: new Set(), untargeted: { NZ: "stale" } })).toEqual([
			"untargetedShippingLocales lists NZ, which no longer ships a weights package; remove the entry",
		])
	})
})

describe("localeScopeCheck", () => {
	/**
	 * A tree that ships one locale in `ZZ`, a code no support target can hold,
	 * with `untargeted` as the reasons its scope config states.
	 */
	const scopeTree = (untargeted: Record<string, string>) => ({
		"release.config.json": { version: "1.0.0", locales: ["en-zz"] },
		"scope.config.json": { untargetedShippingLocales: untargeted },
	})

	it("reports a shipping country the scope config gives no reason for", async () => {
		await using context = await plantFixtureRepository(scopeTree({}))

		const diagnostics = await localeScopeCheck.run(context)

		expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["scope.config.json"])
		expect(diagnostics[0]!.message).toMatch(/^ZZ /u)
	})

	it("accepts the country once the scope config states a reason", async () => {
		await using context = await plantFixtureRepository(scopeTree({ ZZ: "a fixture country with no evidence" }))

		await expect(localeScopeCheck.run(context)).resolves.toEqual([])
	})
})
