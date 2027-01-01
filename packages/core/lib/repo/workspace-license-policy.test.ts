// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	assertValidWorkspaceLicensePolicy,
	CORE_DUAL_LICENSE_EXPRESSION,
	expectedFileLicense,
	expectedWorkspaceLicense,
	isLockedCoreWorkspace,
	isPermissiveLicenseExpression,
	oxlintSPDXOverrides,
	WORKSPACE_LICENSE_OVERRIDES,
} from "#repo/workspace-license-policy"

describe("workspace-license-policy", () => {
	it("validates the live repository policy without errors", () => {
		expect(() => assertValidWorkspaceLicensePolicy(WORKSPACE_LICENSE_OVERRIDES)).not.toThrow()
		expect(expectedWorkspaceLicense("packages/mailwoman")).toBe(CORE_DUAL_LICENSE_EXPRESSION)
		expect(expectedWorkspaceLicense("packages/core")).toBe(CORE_DUAL_LICENSE_EXPRESSION)
		expect(expectedWorkspaceLicense("packages/create-mailwoman")).toBe("MIT")
		expect(expectedWorkspaceLicense("packages/maplibre-geocoder")).toBe("Apache-2.0")
		expect(expectedWorkspaceLicense("packages/sdk")).toBe("MIT")
	})

	it("locks core packages, trainer, and neural weights against permissive reclassification", () => {
		for (const locked of [
			"packages/mailwoman",
			"packages/core",
			"packages/trainer",
			"packages/neural-weights-en-us",
			"packages/neural-weights-cjk",
		]) {
			expect(isLockedCoreWorkspace(locked)).toBe(true)

			expect(() => assertValidWorkspaceLicensePolicy({ [locked]: "Apache-2.0" })).toThrow(/locked core package/i)
			expect(() => assertValidWorkspaceLicensePolicy({ [locked]: "MIT" })).toThrow(/locked core package/i)
		}

		expect(isLockedCoreWorkspace("packages/client-sdk")).toBe(false)
		expect(isLockedCoreWorkspace("packages/ogc-schemas")).toBe(false)
	})

	it("resolves workspace and file licenses for Apache-2.0 and MIT overrides", () => {
		const overrides = {
			"packages/http-client": "Apache-2.0",
			"packages/ogc-types": "MIT",
		} as const

		expect(expectedWorkspaceLicense("packages/http-client", overrides)).toBe("Apache-2.0")
		expect(expectedWorkspaceLicense("packages/ogc-types", overrides)).toBe("MIT")
		expect(expectedWorkspaceLicense("packages/mailwoman", overrides)).toBe(CORE_DUAL_LICENSE_EXPRESSION)

		expect(expectedFileLicense("packages/http-client/lib/index.ts", overrides)).toBe("Apache-2.0")
		expect(expectedFileLicense("packages/ogc-types/lib/schema.ts", overrides)).toBe("MIT")
		expect(expectedFileLicense("packages/http-client-extra/lib/index.ts", overrides)).toBe(CORE_DUAL_LICENSE_EXPRESSION)
		expect(expectedFileLicense("packages/mailwoman/lib/index.ts", overrides)).toBe(CORE_DUAL_LICENSE_EXPRESSION)
	})

	it("generates directory-scoped oxlint spdx-header overrides for permissive workspaces", () => {
		const overrides = {
			"packages/http-client": "Apache-2.0",
			"packages/ogc-types": "MIT",
		} as const

		expect(oxlintSPDXOverrides("Teffen Ellis and Mailwoman contributors", overrides)).toEqual([
			{
				files: ["packages/http-client/**/*.{js,mjs,cjs,ts,mts,cts,tsx,jsx}"],
				rules: {
					"sister-software/spdx-header": [
						"error",
						{
							copyrightText: "Teffen Ellis and Mailwoman contributors",
							spdxLicenseIdentifier: "Apache-2.0",
						},
					],
				},
			},
			{
				files: ["packages/ogc-types/**/*.{js,mjs,cjs,ts,mts,cts,tsx,jsx}"],
				rules: {
					"sister-software/spdx-header": [
						"error",
						{
							copyrightText: "Teffen Ellis and Mailwoman contributors",
							spdxLicenseIdentifier: "MIT",
						},
					],
				},
			},
		])
	})

	it("identifies permissive expressions accurately", () => {
		expect(isPermissiveLicenseExpression("Apache-2.0")).toBe(true)
		expect(isPermissiveLicenseExpression("MIT")).toBe(true)
		expect(isPermissiveLicenseExpression(CORE_DUAL_LICENSE_EXPRESSION)).toBe(false)
		expect(isPermissiveLicenseExpression("EUPL-1.2")).toBe(false)
	})
})
