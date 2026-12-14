// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Mailwoman's SPDX header policy constants and header text helper for code generators.
 *
 * `sister-software/spdx-header` in `@sister.software/oxlint-config` enforces JavaScript and TypeScript headers,
 * and the `spdx-header` repository check and sweep tool call `@sister.software/oxlint-config`'s multi-syntax
 * helpers with the options and exemptions declared here.
 */

/**
 * The copyright holders a header names.
 *
 * Contributors keep the copyright in their own contributions, because `CONTRIBUTING.md` asks for a license grant.
 */
export const SPDX_FILE_COPYRIGHT_TEXT = "Teffen Ellis and Mailwoman contributors"

/**
 * The license expression every `package.json`, `Cargo.toml` and `LICENSE.md` declares.
 */
export const SPDX_LICENSE_EXPRESSION = "AGPL-3.0-only OR LicenseRef-Commercial"

/**
 * Mailwoman's SPDX header values in the shape `@sister.software/oxlint-config` expects.
 */
export const SPDX_HEADER_OPTIONS = {
	copyrightText: SPDX_FILE_COPYRIGHT_TEXT,
	spdxLicenseIdentifier: SPDX_LICENSE_EXPRESSION,
} as const

/**
 * Repository paths whose content is generated or vendored, or whose exact lines a test or docs page reads.
 *
 * A directory entry ends with `/`; regular expressions test the full repository-relative path.
 */
export const SPDX_HEADER_EXEMPT_PATHS: readonly (string | RegExp)[] = [
	// Yarn's own release bundle.
	".yarn/",
	// The Vale fixtures assert alerts by line.
	"config/vale/fixtures/",
	// Emscripten writes this loader; `build.sh` regenerates it.
	"packages/sentencepiece-wasm/sentencepiece.mjs",
	// A docs page prints the whole text of a snippet file to its reader.
	/^docs\/.+\.snippet\.(?:ts|mts|tsx)$/,
]

/**
 * The comment syntax a header is written in.
 */
export const SourceHeaderSyntax = {
	/**
	 * `//` line comments: JavaScript, TypeScript, Rust, Java and C++.
	 */
	Slash: "slash",
	/**
	 * `#` line comments: shell.
	 */
	Hash: "hash",
	/**
	 * One `/* … *\/` comment per line: CSS.
	 */
	CSS: "css",
} as const

/**
 * A comment syntax from {@linkcode SourceHeaderSyntax}.
 */
export type SourceHeaderSyntax = (typeof SourceHeaderSyntax)[keyof typeof SourceHeaderSyntax]

function spdxHeaderLines(syntax: SourceHeaderSyntax): readonly [string, string] {
	const tags = [
		`SPDX-FileCopyrightText: ${SPDX_FILE_COPYRIGHT_TEXT}`,
		`SPDX-License-Identifier: ${SPDX_LICENSE_EXPRESSION}`,
	]

	switch (syntax) {
		case SourceHeaderSyntax.Slash:
			return [`// ${tags[0]}`, `// ${tags[1]}`]
		case SourceHeaderSyntax.Hash:
			return [`# ${tags[0]}`, `# ${tags[1]}`]
		case SourceHeaderSyntax.CSS:
			return [`/* ${tags[0]} */`, `/* ${tags[1]} */`]
	}
}

/**
 * The header text a generator writes before a module's own content: both SPDX lines and the blank line.
 */
export function spdxHeaderText(syntax: SourceHeaderSyntax): string {
	return `${spdxHeaderLines(syntax).join("\n")}\n\n`
}
