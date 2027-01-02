// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Regenerates `codex/country/writing-systems.ts`: `COUNTRY_SCRIPTS` for each territory's
 *   national official languages and `COUNTRY_WRITTEN_SCRIPTS` for its national
 *   and regional official languages (plus documented territorial additions),
 *   from Unicode CLDR supplemental `territoryInfo` and `likelySubtags`.
 *
 *   A `territoryInfo` key with a script subtag (`sr_Latn`, `zh_Hant`) takes that script.
 *   A bare language key takes the script of `likelySubtags` for the language in that
 *   territory (`sr-ME` → Latn), then for the bare language (`sr` → Cyrl).
 *
 *   The ISO 15924 codes for a combination of scripts expand to the Unicode Script
 *   property values a text is written in, so `Jpan` gives Hani, Hira and Kana.
 *   `COUNTRY_SCRIPTS` counts only `official` and `de_facto_official` languages,
 *   as in `OFFICIAL_LANGUAGES`, and the tool refuses a territory the two tables disagree on.
 *
 *   `COUNTRY_WRITTEN_SCRIPTS` adds `official_regional` languages and {@linkcode WRITTEN_SCRIPT_ADDITIONS}.
 *
 *   Run: node packages/mailwoman/tools/dev-tools/codex/country/writing-systems.run.ts
 *   [--cldr-dir <dir>] [--out <file>]
 */

import { isAlpha2CodeShape } from "@mailwoman/codex/country"
import { OFFICIAL_LANGUAGES } from "@mailwoman/codex/country/official-languages"
import { countInto } from "@mailwoman/core/math/stats"
import { SourceHeaderSyntax, spdxHeaderText } from "@mailwoman/license/workspace-policy"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackagePath } from "@mailwoman/platform-node/module/resolvers"
import { runIfScript } from "@mailwoman/platform-node/scripting"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { APIClient, pluckResponseData } from "@mailwoman/transport"
import { PathBuilder, type PathBuilderLike } from "path-ts"

/**
 * Resolves the committed table from the `@mailwoman/codex` package root.
 */
const DEFAULT_OUT = resolvePackagePath("@mailwoman/codex", "lib", "country", "writing-systems.ts")

const DEFAULT_CLDR_VERSION = "47.0.0"

/**
 * The ISO 15924 codes that name a combination of scripts, and the Unicode
 * Script property values each covers.
 *
 * ISO 15924 defines `Jpan` as Han with Hiragana and Katakana, `Kore` as Hangul with Han
 * and `Hanb` as Han with Bopomofo.
 * `Hans` and `Hant` are variants of Han.
 * The Unicode Script property writes Han as `Hani`.
 */
const SCRIPT_COMBINATIONS: Readonly<Record<string, readonly string[]>> = {
	Jpan: ["Hani", "Hira", "Kana"],
	Kore: ["Hang", "Hani"],
	Hanb: ["Hani", "Bopo"],
	Hans: ["Hani"],
	Hant: ["Hani"],
}

const OFFICIAL_STATUSES = new Set(["official", "de_facto_official"])

const WRITTEN_STATUSES = new Set(["official", "de_facto_official", "official_regional"])

/**
 * Scripts written locally in a territory that CLDR `territoryInfo` omits from its
 * official-language entries, applied to `COUNTRY_WRITTEN_SCRIPTS` only.
 *
 * - `PS` (`Hebr`): CLDR lists only Arabic as official in `PS`, but West Bank places
 *   (such as Bethlehem, WOF 101922341) store Hebrew names (`בית לחם`) alongside Arabic.
 *   This entry keeps those local Hebrew names out of `name_role = 'foreign-script'`,
 *   so Bethlehem in `PS` outranks foreign-script namesakes in the US and South Africa.
 */
const WRITTEN_SCRIPT_ADDITIONS: Readonly<Record<string, readonly string[]>> = {
	PS: ["Hebr"],
}

interface LanguagePopulation {
	_officialStatus?: string
}

type TerritoryInfo = Record<string, { languagePopulation?: Record<string, LanguagePopulation> }>

/**
 * Configures {@linkcode generateCountryScripts}.
 */
export interface GenerateCountryScriptsOptions {
	/**
	 * Reads `cldr-territoryInfo.json` and `cldr-likelySubtags.json` from this directory
	 * instead of fetching them.
	 */
	cldrDir?: PathBuilderLike
	/**
	 * Sets the cldr-core release to fetch from jsdelivr when `cldrDir` is absent.
	 */
	cldrVersion?: string
	/**
	 * Overrides the output path.
	 */
	out?: PathBuilderLike
}

/**
 * Summarizes a {@linkcode generateCountryScripts} run.
 */
export interface GenerateCountryScriptsSummary {
	outPath: string
	cldrVersion: string
	/**
	 * The national-official script codes of each territory.
	 */
	table: Readonly<Record<string, readonly string[]>>
	/**
	 * The national and regional-official written script codes of each territory.
	 */
	writtenTable: Readonly<Record<string, readonly string[]>>
	/**
	 * Territories by script count in `COUNTRY_SCRIPTS`: `{ 1: 201, 2: 30, … }`.
	 */
	distribution: ReadonlyMap<number, number>
}

const cldrClient = new APIClient({ displayName: "cldr", retry: true })

async function loadCLDR(file: string, cldrDir: PathBuilderLike | null, cldrVersion: string): Promise<unknown> {
	if (cldrDir) {
		return readLocalJSONFile(PathBuilder.from(cldrDir)(`cldr-${file}.json`))
	}

	const url = `https://cdn.jsdelivr.net/npm/cldr-core@${cldrVersion}/supplemental/${file}.json`

	return cldrClient.fetch<unknown>({ url }).then(pluckResponseData)
}

/**
 * Returns the script subtag of a `likelySubtags` value such as `sr-Cyrl-RS`.
 */
function subtagScript(tag: string | undefined): string | null {
	return tag?.split("-").find((part) => /^[A-Z][a-z]{3}$/u.test(part)) ?? null
}

/**
 * Collects the expanded Unicode Script property values for one territory's languages matching `statuses`.
 */
function scriptsForTerritory(
	territory: string,
	languages: Readonly<Record<string, LanguagePopulation>> | undefined,
	likelySubtags: Readonly<Record<string, string>>,
	statuses: ReadonlySet<string>
): Set<string> {
	const scripts = new Set<string>()

	for (const [key, data] of Object.entries(languages ?? {})) {
		if (!data._officialStatus || !statuses.has(data._officialStatus)) continue

		const [language, subtag] = key.split("_")

		const script =
			subtag && /^[A-Z][a-z]{3}$/u.test(subtag)
				? subtag
				: (subtagScript(likelySubtags[`${language}-${territory}`]) ?? subtagScript(likelySubtags[language!]))

		if (!script) {
			throw new Error(`CLDR likelySubtags gives no script for official language ${key} of ${territory}`)
		}

		for (const value of SCRIPT_COMBINATIONS[script] ?? [script]) {
			scripts.add(value)
		}
	}

	return scripts
}

/**
 * Returns the script codes of each territory's official languages.
 *
 * @throws When an official language resolves to no script, or a territory's
 * official-language presence disagrees with `OFFICIAL_LANGUAGES`.
 */
export function countryScriptTable(
	territoryInfo: TerritoryInfo,
	likelySubtags: Readonly<Record<string, string>>
): Record<string, string[]> {
	const table: Record<string, string[]> = {}

	for (const territory of Object.keys(territoryInfo).toSorted()) {
		if (!isAlpha2CodeShape(territory)) continue

		const scripts = scriptsForTerritory(
			territory,
			territoryInfo[territory]!.languagePopulation,
			likelySubtags,
			OFFICIAL_STATUSES
		)

		const hasOfficial = (OFFICIAL_LANGUAGES[territory]?.official.length ?? 0) > 0

		if (hasOfficial !== scripts.size > 0) {
			throw new Error(
				`${territory}: OFFICIAL_LANGUAGES ${hasOfficial ? "lists" : "lacks"} an official language, ` +
					`but this CLDR release ${scripts.size ? "lists" : "lacks"} one. Regenerate official-languages first.`
			)
		}

		if (scripts.size) {
			table[territory] = [...scripts].toSorted()
		}
	}

	return table
}

/**
 * Returns the script codes of each territory's national and regional official languages,
 * plus {@linkcode WRITTEN_SCRIPT_ADDITIONS}.
 */
export function countryWrittenScriptTable(
	territoryInfo: TerritoryInfo,
	likelySubtags: Readonly<Record<string, string>>
): Record<string, string[]> {
	const table: Record<string, string[]> = {}

	for (const territory of Object.keys(territoryInfo).toSorted()) {
		if (!isAlpha2CodeShape(territory)) continue

		const scripts = scriptsForTerritory(
			territory,
			territoryInfo[territory]!.languagePopulation,
			likelySubtags,
			WRITTEN_STATUSES
		)

		for (const extra of WRITTEN_SCRIPT_ADDITIONS[territory] ?? []) {
			scripts.add(extra)
		}

		if (scripts.size) {
			table[territory] = [...scripts].toSorted()
		}
	}

	return table
}

/**
 * Renders the committed module from the national and written script tables.
 */
function renderModule(
	table: Readonly<Record<string, readonly string[]>>,
	writtenTable: Readonly<Record<string, readonly string[]>>,
	cldrVersion: string
): string {
	const distribution = scriptCountDistribution(table)
	const scripts = [...new Set(Object.values(table).flat())].toSorted()
	const writtenScripts = [...new Set(Object.values(writtenTable).flat())].toSorted()
	const multi = Object.entries(table).filter(([, values]) => values.length > 1)

	const expanded = Object.entries(writtenTable)
		.map(([cc, values]) => [cc, values.filter((s) => !(table[cc] ?? []).includes(s))] as const)
		.filter(([, added]) => added.length > 0)

	const distributionLines = [...distribution]
		.map(([count, territories]) => ` *   - ${count} script${count === 1 ? "" : "s"}: ${territories} territories`)
		.join("\n")

	const multiLines = multi.map(([cc, values]) => ` *   - ${cc}: ${values.join(", ")}`).join("\n")

	const expandedLines = expanded.map(([cc, added]) => ` *   - ${cc}: +${added.join(", ")}`).join("\n")

	const rows = Object.entries(table)
		.map(([cc, values]) => `\t${cc}: [${values.map((s) => `"${s}"`).join(", ")}],`)
		.join("\n")

	const writtenOverrides = Object.entries(writtenTable)
		.filter(([cc, values]) => {
			const base = table[cc]

			return !base || base.length !== values.length || values.some((s, i) => base[i] !== s)
		})
		.map(([cc, values]) => `\t${cc}: [${values.map((s) => `"${s}"`).join(", ")}],`)
		.join("\n")

	return `${spdxHeaderText(SourceHeaderSyntax.Slash, "packages/codex/lib/country/writing-systems.ts")}/**
 *   Generated, so do not edit by hand.
 *
 *   The written scripts of each ISO 3166-1 territory's official languages, derived from
 *   Unicode CLDR ${cldrVersion} supplemental territoryInfo and likelySubtags.
 *   A combined ISO 15924 code expands to the Unicode Script property values it covers,
 *   so Japanese gives Hani, Hira and Kana.
 *
 *   Regenerate with: node packages/mailwoman/tools/dev-tools/codex/country/writing-systems.run.ts
 *
 *   ${Object.keys(table).length} territories by script count in COUNTRY_SCRIPTS:
 *
${distributionLines}
 *
 *   Territories with more than one script in COUNTRY_SCRIPTS:
 *
${multiLines}
 *
 *   Territories where COUNTRY_WRITTEN_SCRIPTS adds regional-official or territorial scripts:
 *
${expandedLines}
 */

/**
 * A Unicode Script property value that some territory's official language is written in.
 */
export type ScriptCode =
${scripts.map((s) => `\t| "${s}"`).join("\n")}

/**
 * Every {@linkcode ScriptCode}, sorted.
 */
export const SCRIPT_CODES: readonly ScriptCode[] = [
${scripts.map((s) => `\t"${s}",`).join("\n")}
]

/**
 * A Unicode Script property value written in some territory's national or regional official languages.
 */
export type WrittenScriptCode =
${writtenScripts.map((s) => `\t| "${s}"`).join("\n")}

/**
 * ISO 3166-1 alpha-2 → the scripts its official languages are written in, sorted.
 *
 * A territory without an official language in CLDR has no row.
 */
export const COUNTRY_SCRIPTS: Readonly<Record<string, readonly ScriptCode[]>> = {
${rows}
}

/**
 * ISO 3166-1 alpha-2 → the scripts written in its national and regional official languages,
 * plus documented territorial additions (such as \`Hebr\` for \`PS\`), sorted.
 *
 * A territory without an official or regional-official language in CLDR has no row.
 */
export const COUNTRY_WRITTEN_SCRIPTS: Readonly<Record<string, readonly WrittenScriptCode[]>> = {
	...COUNTRY_SCRIPTS,
${writtenOverrides}
}
`
}

/**
 * Counts territories by their number of scripts.
 */
export function scriptCountDistribution(table: Readonly<Record<string, readonly string[]>>): Map<number, number> {
	const counts = new Map<number, number>()

	for (const values of Object.values(table)) {
		countInto(counts, values.length)
	}

	return new Map([...counts].toSorted(([a], [b]) => a - b))
}

/**
 * Regenerates the committed `COUNTRY_SCRIPTS` table.
 */
export async function generateCountryScripts(
	options: GenerateCountryScriptsOptions = {},
	report?: (line: string) => void
): Promise<GenerateCountryScriptsSummary> {
	const cldrVersion = options.cldrVersion ?? DEFAULT_CLDR_VERSION
	const cldrDir = options.cldrDir ?? null
	const outPath = PathBuilder.from(options.out ?? DEFAULT_OUT).toString()

	const territoryInfo = (
		(await loadCLDR("territoryInfo", cldrDir, cldrVersion)) as { supplemental: { territoryInfo: TerritoryInfo } }
	).supplemental.territoryInfo

	const likelySubtags = (
		(await loadCLDR("likelySubtags", cldrDir, cldrVersion)) as {
			supplemental: { likelySubtags: Record<string, string> }
		}
	).supplemental.likelySubtags

	const table = countryScriptTable(territoryInfo, likelySubtags)
	const writtenTable = countryWrittenScriptTable(territoryInfo, likelySubtags)
	const distribution = scriptCountDistribution(table)

	await writeLocalTextFile(renderModule(table, writtenTable, cldrVersion), outPath)

	report?.(`Wrote ${outPath}: ${Object.keys(table).length} territories (CLDR ${cldrVersion})`)

	for (const [count, territories] of distribution) {
		report?.(`  ${count} script${count === 1 ? "" : "s"}: ${territories} territories`)
	}

	return { outPath, cldrVersion, table, writtenTable, distribution }
}

runIfScript(import.meta, async () => {
	const { values } = parseArguments({
		options: {
			"cldr-dir": { type: "string" },
			"cldr-version": { type: "string" },
			out: { type: "string" },
		},
	})

	await generateCountryScripts(
		{ cldrDir: values["cldr-dir"], cldrVersion: values["cldr-version"], out: values.out },
		console.log
	)
})
