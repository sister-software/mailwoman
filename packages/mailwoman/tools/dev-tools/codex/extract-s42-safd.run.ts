// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic extractor for archived UPU S42 SAFD PDFs or pre-extracted text files.
 *
 * Reads `<iso3>En.pdf` (or `<iso3>En.txt` with `--txt`) in `--dir`, defaulting
 * to `internal/knowledge/address-sources/upu-s42`.
 * Extracts metadata, element mappings, line structures, postcode placement,
 * and SHA-256 digests, and writes deterministic JSON to stdout or `--out`.
 *
 * Run: node packages/mailwoman/tools/dev-tools/codex/extract-s42-safd.run.ts
 *   [--dir <dir>] [--out <file>] [--txt]
 */

import { COUNTRY_LOOKUP } from "@mailwoman/codex/country"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { readLocalTextFile, sortedGlob } from "@mailwoman/platform-node/fs/readers"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { runIfScript } from "@mailwoman/platform-node/scripting"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { parseSAFDText, type ExtractedSAFD } from "#tools/dev-tools/codex/s42-safd"

const DEFAULT_SAFD_DIR = repoRootPath("internal", "knowledge", "address-sources", "upu-s42")
const SAFD_FILENAME_RE = /^([a-z]{3})En\.(pdf|txt)$/u
const PDFTOTEXT_MAX_BUFFER = 16 * 1024 * 1024

/**
 * Options for {@linkcode extractSAFDDirectory}.
 */
export interface ExtractSAFDDirectoryOptions {
	/**
	 * Directory holding `<iso3>En.pdf` or `<iso3>En.txt` SAFD files.
	 */
	readonly dir?: PathBuilderLike
	/**
	 * Read pre-extracted `<iso3>En.txt` files instead of running `pdftotext -layout` on PDFs.
	 */
	readonly fromText?: boolean
	/**
	 * Optional output file path.
	 *
	 * When omitted, callers receive the records without writing a file.
	 */
	readonly out?: PathBuilderLike
}

async function readSAFDText(filePath: string, fromText: boolean): Promise<string> {
	if (fromText) {
		return readLocalTextFile(filePath)
	}

	const { stdout } = await runFile("pdftotext", ["-layout", filePath, "-"], {
		maxBuffer: PDFTOTEXT_MAX_BUFFER,
	})

	return stdout
}

/**
 * Extracts every SAFD file in `options.dir` deterministically, sorted by ISO-2 code (then ISO-3).
 */
export async function extractSAFDDirectory(options: ExtractSAFDDirectoryOptions = {}): Promise<ExtractedSAFD[]> {
	const directory = PathBuilder.from(options.dir ?? DEFAULT_SAFD_DIR)
	const fromText = options.fromText ?? false
	const pattern = fromText ? "*En.txt" : "*En.pdf"
	const files = await sortedGlob(directory, pattern)
	const extracted: ExtractedSAFD[] = []

	for (const filePath of files) {
		const filename = PathBuilder.from(filePath).basename()
		const match = SAFD_FILENAME_RE.exec(filename)

		if (!match) continue

		const iso3 = match[1]!
		const iso2 = COUNTRY_LOOKUP.get(iso3) ?? null
		const [sha256, text] = await Promise.all([sha256File(filePath), readSAFDText(filePath, fromText)])

		extracted.push(parseSAFDText(text, { iso2, iso3, filename, sha256 }))
	}

	const sorted = extracted.toSorted(
		(a, b) => (a.iso2 ?? a.iso3).localeCompare(b.iso2 ?? b.iso3) || a.iso3.localeCompare(b.iso3)
	)

	if (options.out) {
		await writeLocalTextFile(`${prettyJSON(sorted)}\n`, options.out)
	}

	return sorted
}

runIfScript(import.meta, async () => {
	const { values } = parseArguments({
		options: {
			dir: { type: "string" },
			out: { type: "string" },
			txt: { type: "boolean" },
		},
	})

	const records = await extractSAFDDirectory({
		dir: values.dir,
		fromText: values.txt,
		out: values.out,
	})

	if (!values.out) {
		console.log(prettyJSON(records))
	}
})
