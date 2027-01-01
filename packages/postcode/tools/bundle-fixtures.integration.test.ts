// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Bundles tiny consumers with esbuild and checks which artifacts each bundle retains.
 *
 *   A consumer of `@mailwoman/postcode/recognizer/postal` retains the `postal` artifact
 *   and doesn't pull in unrelated `@mailwoman/recognizer` family artifacts.
 *
 *   The check reads the emitted bundle for the full hexadecimal text of the artifact.
 *   The test reads `out/`, so compile first.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { build } from "esbuild"
import { describe, expect, it } from "vitest"

const postcode = workspacePath("postcode").toString()

interface Bundled {
	text: string
	inputs: string[]
}

async function bundle(source: string): Promise<Bundled> {
	const result = await build({
		stdin: { contents: source, resolveDir: postcode, loader: "ts" },
		bundle: true,
		write: false,
		metafile: true,
		format: "esm",
		platform: "browser",
		conditions: ["browser", "default"],
		treeShaking: true,
		minify: false,
		logLevel: "silent",
		outdir: "out-bundle",
		loader: { ".wasm": "file" },
	})

	return {
		text: result.outputFiles.map((file) => file.text).join("\n"),
		inputs: Object.keys(result.metafile.inputs),
	}
}

/**
 * The hexadecimal text of a generated artifact module.
 */
async function payload(family: string): Promise<string> {
	const module = await readLocalTextFile(
		workspacePath("postcode", "lib", "recognizer", "artifacts", `${family}.generated.ts`)
	)

	const match = /"([0-9a-f]{200,})"/u.exec(module)

	if (!match) throw new Error(`${family}: no hexadecimal text`)

	return match[1]!
}

describe("bundle fixtures of the postal family", () => {
	it("a consumer of the postal family retains its artifact", async () => {
		const { text, inputs } = await bundle(
			`import { postal, acceptingCountries } from "./out/recognizer/postal.js"; console.log(postal.id, acceptingCountries)`
		)

		const postal = await payload("postal")

		expect(text).toContain(postal)
		expect(inputs.filter((input) => input.includes("legacy"))).toEqual([])
	})
})
