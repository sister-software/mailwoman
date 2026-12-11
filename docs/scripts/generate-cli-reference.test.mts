// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Checks representative command snapshots and the committed generated page.
 *
 * It also checks deterministic rendering and omission of host paths and timestamps.
 */

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import {
	collectCLISurface,
	compiledCommandsWithoutSource,
	COMMANDS_DIRECTORY,
	escapeCell,
	OUTPUT_PATH,
	renderRebuildCLIReference,
	renderDefault,
	renderTable,
	type CLISurface,
} from "@mailwoman/docs/scripts/generate-cli-reference"
import { beforeAll, describe, expect, it } from "vitest"

function sectionFor(page: string, commandPath: string): string {
	const heading = `### \`mailwoman ${commandPath}\``
	const start = page.indexOf(heading)

	expect(start, `no section for \`${commandPath}\` in the rendered page`).toBeGreaterThan(-1)
	const next = page.indexOf("\n#", start + heading.length)

	return page.slice(start, next === -1 ? undefined : next).trimEnd()
}

describe("generate-cli-reference", () => {
	let surface: CLISurface
	let page: string

	beforeAll(async () => {
		if (!(await pathExists(COMMANDS_DIRECTORY))) {
			throw new Error(`${COMMANDS_DIRECTORY} is missing — run \`yarn compile\` before the test suite`)
		}

		surface = await collectCLISurface()
		page = renderRebuildCLIReference(surface)
	}, 60_000)

	it("renders `mailwoman doctor` exactly", () => {
		expect(sectionFor(page, "doctor")).toMatchInlineSnapshot(`
			"### \`mailwoman doctor\`

			Check whether this machine can run mailwoman, and what each missing component costs you. The checks cover the runtime first (node, ONNX), then the model weights, then the optional data layers that geocoding needs. A missing data layer is reported without failing the command. Each missing component and each failing core check prints a fix line. The report ends with the license that applies: the branch of mailwoman's license for this installation, and the obligations that each attached layer's recorded license imposes (attribution, share-alike, source offer).

			\`\`\`
			mailwoman doctor [options]
			\`\`\`

			| Flag        | Type    | Default | Description                                                                                                                                                                                                                                                                                                                                         |
			| ----------- | ------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
			| \`--json\`    | boolean | \`false\` | Emit the report as JSON instead of a checklist: &#123; checks: [&#123; id, label, status, detail, consequence?, fix?, core &#125;], exitCode &#125; — a superset of &#123; id, status, detail, fix? &#125; (label + core + consequence aid machine consumers). With --verbose, an \`environment\` array of &#123; key, value, source &#125; is added. |
			| \`--verbose\` | boolean | \`false\` | Also print every path and environment variable the checks resolved (data root, candidate.db, WOF databases, weights) so a surprising verdict can be traced to the setting that caused it. No -v short form: the root program owns -v for --version.                                                                                                 |"
		`)
	})

	it("renders `mailwoman data pull` exactly", () => {
		expect(sectionFor(page, "data pull")).toMatchInlineSnapshot(`
			"### \`mailwoman data pull\`

			Install published data bundles

			\`\`\`
			mailwoman data pull [options] <bundle...>
			\`\`\`

			| Argument      | Required | Description                                    |
			| ------------- | -------- | ---------------------------------------------- |
			| \`<bundle...>\` | Yes      | Bundle name(s) to pull: candidate, poi, fr, us |

			| Flag                      | Type                                                                                                                                      | Default | Description                                                                                                                                                                                                                                       |
			| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
			| \`--dry-run\`               | boolean                                                                                                                                   | \`false\` | Print the installation plan without network access or data writes                                                                                                                                                                                 |
			| \`--only [only]\`           | string                                                                                                                                    | —       | Only pull artifacts whose remote/local path or state slug contains this substring (e.g. --only nh)                                                                                                                                                |
			| \`--force\`                 | boolean                                                                                                                                   | \`false\` | Re-download even when a local copy already appears present                                                                                                                                                                                        |
			| \`--data-root [data-root]\` | string                                                                                                                                    | —       | Override the data root for this pull (default: $MAILWOMAN_DATA_ROOT or the built-in default)                                                                                                                                                      |
			| \`--host [host]\`           | string                                                                                                                                    | —       | Mirror or private-registry base URL serving the same object keys as the public bucket (e.g. https://mirror.example/mailwoman/). Default: the public bucket.                                                                                       |
			| \`--refuse [refuse...]\`    | \`share-alike\` \\| \`data-residency\` \\| \`confidentiality\` \\| \`deletion-on-termination\` \\| \`third-party-software-restriction\` \\| \`unresolved\` | —       | Decline a bundle whose recorded expression has this class of obligation (share-alike, data-residency, confidentiality, deletion-on-termination, third-party-software-restriction, unresolved). Repeatable. Default: $MAILWOMAN_REFUSE_OBLIGATIONS |
			| \`--terms\`                 | boolean                                                                                                                                   | \`false\` | Print each bundle's full license terms, conditions and open rights questions instead of the summary                                                                                                                                               |
			| \`--json\`                  | boolean                                                                                                                                   | \`false\` | Emit the plan, its problems by kind and each artifact's outcome as JSON                                                                                                                                                                           |"
		`)
	})

	it("matches the committed page", async () => {
		const committed = await readLocalTextFile(OUTPUT_PATH)

		expect(
			committed,
			"docs/articles/reference/cli.mdx is stale — run `node docs/scripts/generate-cli-reference.mts`"
		).toBe(page)
	})

	it("keeps published checks separate from checkout flags", () => {
		expect(page).toContain("## Published command examples")
		expect(page).toContain("current checkout's compiled command specifications")
	})

	it("renders deterministically and leaks no host path or timestamp", () => {
		expect(renderRebuildCLIReference(surface)).toBe(page)

		expect(page).not.toContain("/mnt/")
		expect(page).not.toContain("/home/")
		expect(page).toContain("environment-dependent")
		expect(page).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
	})

	it("names every command group, documented or not", () => {
		const groups = new Set([
			...surface.documented.map((group) => group.name),
			...surface.undocumented.map((group) => group.name),
		])

		const documentedCount = surface.documented.reduce((total, group) => total + group.commands.length, 0)
		const undocumentedCount = surface.undocumented.reduce((total, group) => total + group.commandCount, 0)

		expect(documentedCount + undocumentedCount).toBe(surface.totalCommands)
		expect(groups.has("")).toBe(true)
		expect(surface.documented.map((group) => group.name)).toEqual(["", "data", "skill", "clients", "registry"])
	})
})

describe("renderDefault", () => {
	it("suppresses an absolute path", () => {
		expect(renderDefault("/srv/mailwoman-data")).toBe("environment-dependent")
	})

	it("renders scalars and arrays as inline code, and no default as an em dash", () => {
		expect(renderDefault(undefined)).toBe("—")
		expect(renderDefault(false)).toBe("`false`")
		expect(renderDefault(0.9)).toBe("`0.9`")
		expect(renderDefault("en-US")).toBe("`en-US`")
		expect(renderDefault([])).toBe("`[]`")
	})
})

describe("escapeCell", () => {
	it("neutralizes every character MDX or the table would read as syntax", () => {
		expect(escapeCell("<component>=<mode>")).toBe("&lt;component&gt;=&lt;mode&gt;")
		expect(escapeCell("{ id, status }")).toBe("&#123; id, status &#125;")
		expect(escapeCell("a | b")).toBe("a \\| b")
		expect(escapeCell("R*Tree")).toBe("R\\*Tree")
		expect(escapeCell("line\nbreak")).toBe("line break")
	})
})

describe("renderTable", () => {
	it("pads every cell to its column width, the shape oxfmt normalizes to", () => {
		expect(renderTable(["A", "Long header"], [["x", "y"]])).toBe(
			["| A   | Long header |", "| --- | ----------- |", "| x   | y           |"].join("\n")
		)
	})

	it("names a compiled command whose source was moved or deleted", async () => {
		await using scratch = await temporaryDirectory("cli-orphans-")

		await writeLocalTextFile("", scratch.path("out", "corpus", "recipe.js"))
		await writeLocalTextFile("", scratch.path("out", "corpus", "slice", "index.js"))
		await writeLocalTextFile("", scratch.path("out", "corpus", "recipe.d.js"))
		await writeLocalTextFile("", scratch.path("src", "corpus", "recipe.tsx"))

		expect(await compiledCommandsWithoutSource(scratch.path("out"), scratch.path("src"))).toEqual([
			"corpus/slice/index",
		])
	})
})
