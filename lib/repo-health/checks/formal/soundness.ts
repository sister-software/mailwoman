// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Verifies that Lean 4 files under `formal/` contain no `sorry`, `admit`, custom `axiom`,
 * or `native_decide` proof escapes.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePath } from "path-ts"
import { TextSpliterator } from "spliterator"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

interface ForbiddenPattern {
	pattern: RegExp
	message: string
}

const FORBIDDEN_PATTERNS: readonly ForbiddenPattern[] = [
	{
		pattern: /\bsorry\b/u,
		message: "Lean proof contains `sorry`. Complete the proof before landing.",
	},
	{
		pattern: /\badmit\b/u,
		message: "Lean proof contains `admit`. Complete the proof before landing.",
	},
	{
		pattern: /^\s*(?:(?:private|protected|noncomputable|unsafe)\s+)*axiom\b/u,
		message: "Lean module declares a custom `axiom`. Derive the property from Lean's standard axioms.",
	},
	{
		pattern: /\bnative_decide\b/u,
		message: "Lean proof uses `native_decide`. Replace it with `decide` or a kernel-checked proof.",
	},
]

/**
 * Replaces Lean line comments (`-- ...`), nested block comments (`/- ... -/`), and string
 * literals with spaces while preserving newline positions so line numbers stay accurate.
 */
function stripLeanCommentsAndStrings(source: string): string {
	const out: string[] = []
	let i = 0
	let blockDepth = 0
	let inLineComment = false
	let inString = false

	while (i < source.length) {
		const ch = source[i]!
		const next = source[i + 1] ?? ""

		if (ch === "\n") {
			inLineComment = false
			out.push("\n")

			i++

			continue
		}

		if (inLineComment) {
			out.push(" ")

			i++

			continue
		}

		if (inString) {
			if (ch === "\\" && i + 1 < source.length) {
				out.push(" ", " ")
				i += 2

				continue
			}

			if (ch === '"') {
				inString = false
			}

			out.push(" ")

			i++

			continue
		}

		if (blockDepth > 0) {
			if (ch === "/" && next === "-") {
				blockDepth++
				out.push(" ", " ")
				i += 2

				continue
			}

			if (ch === "-" && next === "/") {
				blockDepth--
				out.push(" ", " ")
				i += 2

				continue
			}

			out.push(" ")

			i++

			continue
		}

		if (ch === "-" && next === "-") {
			inLineComment = true
			out.push(" ", " ")
			i += 2

			continue
		}

		if (ch === "/" && next === "-") {
			blockDepth = 1
			out.push(" ", " ")
			i += 2

			continue
		}

		if (ch === '"') {
			inString = true
			out.push(" ")

			i++

			continue
		}

		out.push(ch)

		i++
	}

	return out.join("")
}

/**
 * The `formal-soundness` check.
 *
 * It scans every tracked Lean 4 module under `formal/` and refuses `sorry`, `admit`,
 * custom `axiom` declarations, and `native_decide`.
 */
export const formalSoundnessCheck: RepoCheck = {
	id: "formal-soundness",
	description: "No Lean 4 module under formal/ contains sorry, admit, custom axiom declarations, or native_decide.",
	async run(context) {
		const diagnostics: Diagnostic[] = []

		for (const tracked of context.trackedFiles) {
			if (!tracked.startsWith("formal/") || !tracked.endsWith(".lean")) continue

			const raw = await readLocalTextFile(resolvePath(context.repoRoot, tracked))
			const stripped = stripLeanCommentsAndStrings(raw)
			let lineNumber = 0

			for (const line of TextSpliterator.from(stripped, { skipEmpty: false })) {
				lineNumber++

				for (const { pattern, message } of FORBIDDEN_PATTERNS) {
					if (!pattern.test(line)) continue

					diagnostics.push({
						severity: DiagnosticSeverity.Error,
						file: tracked,
						line: lineNumber,
						message,
						details: null,
					})
				}
			}
		}

		return diagnostics
	},
}
