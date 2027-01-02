// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	assertValidWorkspaceLicensePolicy,
	CORE_DUAL_LICENSE_EXPRESSION,
	expectedFileLicense,
	expectedWorkspaceLicense,
	expectedWorkspaceTier,
	isLockedCoreWorkspace,
	isPermissiveLicenseExpression,
	mayTierDependOn,
	oxlintSPDXOverrides,
	PermissivenessTier,
	SourceHeaderSyntax,
	SPDX_FILE_COPYRIGHT_TEXT,
	SPDX_HEADER_EXEMPT_PATHS,
	SPDX_HEADER_OPTIONS,
	spdxHeaderText,
	TIER_CAPABILITIES,
	tierForLicenseExpression,
	WORKSPACE_LICENSE_OVERRIDES,
	workspaceRequiresNoticeFile,
} from "#workspace-policy"

describe("workspace-policy", () => {
	it("validates the live repository policy without errors", () => {
		expect(() => assertValidWorkspaceLicensePolicy(WORKSPACE_LICENSE_OVERRIDES)).not.toThrow()
		expect(expectedWorkspaceLicense("packages/mailwoman")).toBe(CORE_DUAL_LICENSE_EXPRESSION)
		expect(expectedWorkspaceLicense("packages/core")).toBe(CORE_DUAL_LICENSE_EXPRESSION)
		expect(expectedWorkspaceLicense("packages/license")).toBe(CORE_DUAL_LICENSE_EXPRESSION)
		expect(expectedWorkspaceLicense("packages/codex")).toBe("Apache-2.0")
		expect(expectedWorkspaceLicense("packages/create-mailwoman")).toBe("MIT")
		expect(expectedWorkspaceLicense("packages/logger")).toBe("MIT")
		expect(expectedWorkspaceLicense("packages/maplibre-geocoder")).toBe("Apache-2.0")
		expect(expectedWorkspaceLicense("packages/platform-node")).toBe("MIT")
		expect(expectedWorkspaceLicense("packages/registry")).toBe("Apache-2.0")
		expect(expectedWorkspaceLicense("packages/sdk")).toBe("MIT")
		expect(expectedWorkspaceLicense("packages/transport")).toBe("MIT")
		expect(expectedWorkspaceTier("packages/logger")).toBe(PermissivenessTier.PermissiveMinimal)
		expect(expectedWorkspaceTier("packages/platform-node")).toBe(PermissivenessTier.PermissiveMinimal)
		expect(expectedWorkspaceTier("packages/transport")).toBe(PermissivenessTier.PermissiveMinimal)
		expect(expectedWorkspaceTier("packages/sdk")).toBe(PermissivenessTier.PermissiveMinimal)
		expect(expectedWorkspaceTier("packages/codex")).toBe(PermissivenessTier.PermissivePatent)
		expect(expectedWorkspaceTier("packages/registry")).toBe(PermissivenessTier.PermissivePatent)
		expect(workspaceRequiresNoticeFile("packages/codex")).toBe(true)
		expect(workspaceRequiresNoticeFile("packages/registry")).toBe(true)
		expect(workspaceRequiresNoticeFile("packages/sdk")).toBe(false)
	})

	it("enforces the monotonic PermissivenessTier dependency lattice", () => {
		expect(mayTierDependOn(PermissivenessTier.PermissiveMinimal, PermissivenessTier.PermissiveMinimal)).toBe(true)
		expect(mayTierDependOn(PermissivenessTier.PermissiveMinimal, PermissivenessTier.PermissivePatent)).toBe(false)
		expect(mayTierDependOn(PermissivenessTier.PermissiveMinimal, PermissivenessTier.DualCore)).toBe(false)
		expect(mayTierDependOn(PermissivenessTier.PermissivePatent, PermissivenessTier.PermissiveMinimal)).toBe(true)
		expect(mayTierDependOn(PermissivenessTier.PermissivePatent, PermissivenessTier.PermissivePatent)).toBe(true)
		expect(mayTierDependOn(PermissivenessTier.PermissivePatent, PermissivenessTier.DualCore)).toBe(false)
		expect(mayTierDependOn(PermissivenessTier.DualCore, PermissivenessTier.PermissivePatent)).toBe(true)
		expect(mayTierDependOn(PermissivenessTier.DualCore, PermissivenessTier.EcosystemCopyleft)).toBe(false)
		expect(mayTierDependOn(PermissivenessTier.EcosystemCopyleft, PermissivenessTier.DualCore)).toBe(true)

		expect(tierForLicenseExpression(TIER_CAPABILITIES[PermissivenessTier.PermissivePatent].spdx)).toBe(
			PermissivenessTier.PermissivePatent
		)
	})

	it("locks core packages, license, trainer, and neural weights against permissive reclassification", () => {
		for (const locked of [
			"packages/mailwoman",
			"packages/core",
			"packages/license",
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

	it("formats slash, hash, CSS, and path-aware SPDX headers", () => {
		expect(spdxHeaderText(SourceHeaderSyntax.Slash)).toBe(
			`// SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT}\n// SPDX-License-Identifier: ${CORE_DUAL_LICENSE_EXPRESSION}\n\n`
		)

		expect(spdxHeaderText(SourceHeaderSyntax.Slash, "packages/registry/lib/index.ts")).toBe(
			`// SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT}\n// SPDX-License-Identifier: Apache-2.0\n\n`
		)

		expect(spdxHeaderText(SourceHeaderSyntax.Hash)).toBe(
			`# SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT}\n# SPDX-License-Identifier: ${CORE_DUAL_LICENSE_EXPRESSION}\n\n`
		)

		expect(spdxHeaderText(SourceHeaderSyntax.CSS)).toBe(
			`/* SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT} */\n/* SPDX-License-Identifier: ${CORE_DUAL_LICENSE_EXPRESSION} */\n\n`
		)

		expect(SPDX_HEADER_OPTIONS).toEqual({
			copyrightText: SPDX_FILE_COPYRIGHT_TEXT,
			spdxLicenseIdentifier: CORE_DUAL_LICENSE_EXPRESSION,
		})

		expect(SPDX_HEADER_EXEMPT_PATHS).toContain("config/vale/fixtures/")
	})
})
