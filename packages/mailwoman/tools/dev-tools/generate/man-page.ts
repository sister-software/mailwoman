// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Generate `man/mailwoman.1` from the CLI's own help tree.
 *
 *   The command descriptions already live once, in each command module — a hand-written man page
 *   would be a second copy of every sentence, stale by the first help edit, so this derives
 *   the page instead: root help supplies name/synopsis/commands, each user-facing command's
 *   `--help` supplies its own section. npm links `package.json#man` on a global install.
 *   That link makes `man mailwoman` answer.
 *
 *   Committed-artifact discipline: the page is generated into the tree and committed
 *   (the freshness test `man-page.integration.test.ts` re-renders and fails on drift), matching
 *   the committed sentencepiece-wasm build — consumers get the artifact, CI proves it fresh.
 *
 *   Run: `mailwoman dev generate man-page` (after `yarn compile` — it spawns the
 *   compiled CLI, the same binary consumers run).
 */

import { makeDirectories, toLinesText, writeLocalFile } from "@mailwoman/core/fs/writers"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { runFile } from "@mailwoman/core/scripting/process"
import { dirname } from "path-ts"

/**
 * The committed artifact this generator maintains — also read by the freshness test.
 */
export const MAN_PAGE_PATH = resolvePackagePath("mailwoman", "man", "mailwoman.1")

/**
 * The compiled CLI the page derives from — the same binary consumers run.
 */
export const CLI_PATH = resolvePackagePath("mailwoman", "out", "cli", "main.js")

/**
 * The user-facing commands a man reader cares about.
 *
 * `dev`, `clients`, and the model-work groups (`corpus`, `eval`, `gazetteer`,
 * `release`, `coverage`, `tiles`) are maintainer surfaces.
 * Their help stays available via `--help`; putting every internal group in the
 * manual buries the six commands an installer runs.
 */
const USER_COMMANDS: readonly (readonly string[])[] = [
	["parse"],
	["geocode"],
	["autocomplete"],
	["doctor"],
	["data"],
	["data", "pull"],
	["serve"],
]

async function help(cliPath: string, args: string[]): Promise<string> {
	return (await runFile("node", [cliPath, ...args, "--help"])).stdout
}

/**
 * Escape the characters troff treats as control syntax.
 *
 * Dots or quotes at the start control troff.
 * Hyphens in option names must be literal `\-` so `man` renders ascii hyphens (grep-able flags).
 */
function troffEscape(line: string): string {
	const escaped = line.replaceAll("\\", "\\\\").replaceAll("-", "\\-")

	return /^[.']/.test(escaped) ? `\\&${escaped}` : escaped
}

/**
 * A help screen as preformatted man content.
 *
 * The CLI's own layout is already column-aligned, so the manual preserves it verbatim
 * inside a no-fill block rather than re-flowing it.
 */
function preformatted(text: string): string {
	// oxlint-disable-next-line mailwoman/prefer-spliterator -- a help screen is a few dozen bounded lines
	const lines = text
		.replace(/\s+$/, "")
		.split("\n")
		.map((line) => troffEscape(line.trimEnd()))

	return [".nf", ...lines, ".fi"].join("\n")
}

/**
 * Render the whole page from a CLI binary's help tree.
 *
 * Pure with respect to the filesystem.
 * The write happens only in {@link generateManPage}, so the freshness test can render
 * and compare without touching the tree.
 */
export async function renderManPage(cliPath: string = CLI_PATH): Promise<string> {
	const version = (await runFile("node", [cliPath, "--version"])).stdout.trim()

	const sections: string[] = [
		// Omit the date field because the page regenerates from the help tree.
		// A wall-clock stamp would make the freshness test fail on every calendar day
		// rather than on real drift.
		`.TH MAILWOMAN 1 "" "mailwoman ${version}" "User Commands"`,
		".SH NAME",
		"mailwoman \\- calibrated, retrieval\\-augmented postal\\-address parser and geocoder",
		".SH SYNOPSIS",
		".B mailwoman",
		"[command] [options]",
		".br",
		".B mw",
		"[command] [options]",
		".SH DESCRIPTION",
		"Parse postal addresses into labeled components, geocode them against local sealed",
		"data artifacts, and manage the reference databases those lookups read. The",
		".B mw",
		"binary is an alias for",
		".BR mailwoman .",
		"Every command answers",
		".B \\-\\-help",
		"with more detail than this page; the sections below cover the commands an installer",
		"runs directly. Maintainer surfaces (corpus, eval, gazetteer, release) are documented",
		"in the repository.",
		".SH COMMANDS",
		preformatted(await help(cliPath, [])),
	]

	for (const command of USER_COMMANDS) {
		try {
			sections.push(`.SH ${command.join(" ").toUpperCase()}`, preformatted(await help(cliPath, [...command])))
		} catch {
			// A command absent from this build gets no section.
		}
	}

	sections.push(
		".SH ENVIRONMENT",
		".TP",
		".B MAILWOMAN_DATA_ROOT",
		"Root directory for the reference data artifacts (places gazetteer, POI layer,",
		"street extracts). Defaults to a platform data directory; `mailwoman doctor \\-\\-verbose`",
		"prints every resolved path.",
		".SH SEE ALSO",
		"Project documentation: https://mailwoman.post",
		".br",
		"Issues: https://github.com/sister-software/mailwoman"
	)

	return toLinesText(sections)
}

/**
 * Summary returned by {@link generateManPage}.
 */
export interface GenerateManPageSummary {
	outPath: string
	bytes: number
}

/**
 * Render the page from the compiled CLI and write the committed artifact.
 */
export async function generateManPage(report?: (line: string) => void): Promise<GenerateManPageSummary> {
	report?.(`rendering from ${CLI_PATH}`)

	const page = await renderManPage()

	await makeDirectories(dirname(MAN_PAGE_PATH))
	await writeLocalFile(page, MAN_PAGE_PATH)

	return { outPath: MAN_PAGE_PATH, bytes: Buffer.byteLength(page) }
}
