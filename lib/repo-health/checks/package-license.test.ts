// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { checkPackageLicenses, packageLicenseCheck } from "#repo-health/checks/package-license"
import { plantFixtureRepository } from "#repo-health/test/fixture-repository"

const EXPRESSION = "AGPL-3.0-only OR LicenseRef-Commercial"
const APACHE_TEXT = "Apache License\nVersion 2.0, January 2004\n"
const MIT_TEXT = "MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy...\n"
const AGPL_TEXT = "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007\n"

/**
 * A root declaring {@link EXPRESSION} with three workspaces, the third declaring `license`.
 */
function licensedTree(license: string | null) {
	return {
		"package.json": { name: "fixture", license: EXPRESSION, workspaces: ["packages/*"] },
		"packages/a/package.json": { name: "@fixture/a", license: EXPRESSION },
		"packages/b/package.json": { name: "@fixture/b", license: EXPRESSION },
		"packages/c/package.json": license === null ? { name: "@fixture/c" } : { name: "@fixture/c", license },
	}
}

describe("packageLicenseCheck", () => {
	it.each([
		["omits the commercial branch", "AGPL-3.0-only"],
		["declares a deprecated identifier", "AGPL-3.0 OR LicenseRef-Commercial"],
		["declares no license", null],
	])("reports the workspace that %s", async (_title, license) => {
		await using context = await plantFixtureRepository(licensedTree(license))

		const diagnostics = await packageLicenseCheck.run(context)

		expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["packages/c/package.json"])
	})

	it("accepts a tree whose workspaces all declare the root's expression", async () => {
		await using context = await plantFixtureRepository(licensedTree(EXPRESSION))

		await expect(packageLicenseCheck.run(context)).resolves.toEqual([])
	})

	it("accepts allowlisted Apache-2.0 and MIT workspaces that ship matching local LICENSE files", async () => {
		await using context = await plantFixtureRepository({
			"package.json": { name: "fixture", license: EXPRESSION, workspaces: ["packages/*"] },
			"packages/core/package.json": { name: "@fixture/core", license: EXPRESSION },
			"packages/sdk/package.json": { name: "@fixture/sdk", license: "Apache-2.0", files: ["out/", "LICENSE"] },
			"packages/sdk/LICENSE": APACHE_TEXT,
			"packages/types/package.json": { name: "@fixture/types", license: "MIT", files: ["out/", "LICENSE.md"] },
			"packages/types/LICENSE.md": MIT_TEXT,
		})

		const diagnostics = await checkPackageLicenses(context, {
			"packages/sdk": "Apache-2.0",
			"packages/types": "MIT",
		})

		expect(diagnostics).toEqual([])
	})

	it("refuses a published permissive workspace missing its local LICENSE file or files entry", async () => {
		await using context = await plantFixtureRepository({
			"package.json": { name: "fixture", license: EXPRESSION, workspaces: ["packages/*"] },
			"packages/sdk/package.json": { name: "@fixture/sdk", license: "Apache-2.0", files: ["out/"] },
			"packages/types/package.json": { name: "@fixture/types", license: "MIT", files: ["out/"] },
			"packages/types/LICENSE": MIT_TEXT,
		})

		const diagnostics = await checkPackageLicenses(context, {
			"packages/sdk": "Apache-2.0",
			"packages/types": "MIT",
		})

		expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual([
			"packages/sdk/package.json",
			"packages/types/package.json",
		])
	})

	it("refuses a permissive workspace whose local LICENSE file contains AGPL text", async () => {
		await using context = await plantFixtureRepository({
			"package.json": { name: "fixture", license: EXPRESSION, workspaces: ["packages/*"] },
			"packages/sdk/package.json": { name: "@fixture/sdk", license: "Apache-2.0", files: ["out/", "LICENSE.md"] },
			"packages/sdk/LICENSE.md": AGPL_TEXT,
		})

		const diagnostics = await checkPackageLicenses(context, { "packages/sdk": "Apache-2.0" })

		expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual(["packages/sdk/LICENSE.md"])
	})

	it("refuses policy overrides that reclassify a locked core workspace", async () => {
		await using context = await plantFixtureRepository(licensedTree(EXPRESSION))

		const diagnostics = await checkPackageLicenses(context, { "packages/mailwoman": "Apache-2.0" })

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]?.message).toMatch(/locked core package/i)
	})
})
