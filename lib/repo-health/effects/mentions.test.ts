// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, it } from "vitest"

import { extractPathMentions } from "#repo-health/effects/mentions"
import { parseTypeScriptSource } from "#repo-health/ts-ast"

const FILE = "packages/postcode/lib/shapes.test.ts"

it("lists the outermost path each expression builds, and the literal prefix of a path it builds from a variable", () => {
	const text = `
		import { repoRootPath } from "@mailwoman/platform-node/paths"
		import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
		import { relative, resolvePath } from "path-ts"

		const fixture = resolvePath(import.meta.dirname, "fixtures", "rows.json")
		check(repoRootPath())
		load(repoRootPath("packages", name, "data"))
		table(resolvePackagePath("@mailwoman/codex", "data", "tables.json"))
		ignore("/etc/hosts")
		label(relative(repoRootPath(), fixture))
	`

	const mentions = extractPathMentions(parseTypeScriptSource(FILE, text), FILE)

	expect(mentions).toEqual([
		{ root: "repo", path: "packages/postcode/lib/fixtures/rows.json" },
		{ root: "repo", path: "" },
		{ root: "repo", path: "packages" },
		{ root: "package", path: "@mailwoman/codex/data/tables.json" },
	])
})
