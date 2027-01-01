// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A ceiling on how much of the repo `mailwoman --version` is allowed to load.
 *
 *   `--version` must stay inside the small launcher/router graph.
 *   Command implementations and their UI, model, database and data-pipeline
 *   dependencies are selected only after dispatch.
 *
 *   The counter is `module.registerHooks()`, which sees ESM and CJS alike, injected as a `data:` URL.
 *   Therefore, the guard needs no committed helper.
 *
 *   It runs against the compiled CLI (`out/cli/main.js`) because that's what ships
 *   and what the bin points at.
 *   The suite skips when the tree hasn't been built.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { childEnv } from "@mailwoman/platform-node/scripting/utils"
import { describe, expect, test } from "vitest"

import { mailwomanCLIPath } from "#package/metadata"

const cliBin = await mailwomanCLIPath()

/**
 * Current whole-process module count for `mailwoman --version`.
 *
 * The license notice the launcher prints after every command verifies the configured key offline.
 * The typed env boundary reads `MAILWOMAN_LICENSE_KEY`. zod appears in 94 of these modules.
 *
 * The key payload schema shares it.
 * Two things are not on this path and each once was: `@mailwoman/core/license/publication`
 * includes the http client and sits outside the `license` barrel (321 with it inside),
 * `spliterator` left when the JSON helpers moved to `core/json` (164 with it).
 */
const MEASURED_MODULE_COUNT = 136

/**
 * The ceiling allows launcher changes while rejecting a command or UI graph entering the version path.
 */
const MODULE_COUNT_CEILING = 200

/**
 * `registerHooks` covers ESM and CJS.
 *
 * `node:` builtins are excluded.
 * They're resident before the CLI starts and counting them would make the number
 * depend on the Node version rather than on this repo.
 */
const COUNTING_HOOK =
	"data:text/javascript," +
	encodeURIComponent(
		[
			'const { registerHooks } = process.getBuiltinModule("node:module")',
			"let loaded = 0",
			"registerHooks({",
			"	load(url, context, nextLoad) {",
			'		if (!url.startsWith("node:")) loaded++',
			"		return nextLoad(url, context)",
			"	},",
			"})",
			'process.on("exit", () => process.stderr.write(`MW_MODULE_COUNT=${loaded}\\n`))',
		].join("\n")
	)

describe.skipIf(!(await pathExists(cliBin)))("mailwoman --version module graph", () => {
	test(`loads fewer than ${MODULE_COUNT_CEILING} modules`, async () => {
		const { stdout, stderr } = await runFile(process.execPath, ["--import", COUNTING_HOOK, cliBin, "--version"], {
			cwd: repoRootPath(),
			env: childEnv(),
		})

		expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/u)

		const reported = /MW_MODULE_COUNT=(\d+)/u.exec(stderr)

		expect(reported, `counter never reported; stderr was:\n${stderr}`).not.toBeNull()

		const loaded = Number(reported![1])

		expect(
			loaded,
			`\`mailwoman --version\` now loads ${loaded} modules (baseline ${MEASURED_MODULE_COUNT}). ` +
				"Keep command and UI implementations behind the selected route's dynamic import."
		).toBeLessThan(MODULE_COUNT_CEILING)
	}, 60_000)
})
