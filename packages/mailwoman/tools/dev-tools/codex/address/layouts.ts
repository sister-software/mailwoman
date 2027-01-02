// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Generate `@mailwoman/codex`'s per-country layout table from libaddressinput's `fmt`
 *   skeleton and `street-orders.ts`, which supplies the street order `%A` leaves opaque,
 *   so the table is derived rather than transcribed.
 *
 *   Usage: `node packages/mailwoman/tools/dev-tools/codex/address/layouts.ts`
 */

import { ADDRESS_LAYOUTS } from "@mailwoman/codex/address/layouts"
import { UNADDRESSED_JURISDICTIONS } from "@mailwoman/codex/address/layouts/unaddressed"
import { POSTCODE_PREFIX_RECORDS } from "@mailwoman/codex/labels/postcode/documented-forms"
import { sslAddressSpecsPath } from "@mailwoman/dictionaries/paths"
import { SourceHeaderSyntax, spdxHeaderText } from "@mailwoman/license/workspace-policy"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePackageDirectory } from "@mailwoman/platform-node/module/resolvers"
import { printedPostcodePrefix } from "@mailwoman/postcode/country-formats"
import { Globerator } from "spliterator/node/fs"

import { LATIN_DISTRICT_BEFORE_LOCALITY_COUNTRIES } from "#tools/dev-tools/codex/latin-district"
import {
	COMMA_JOINED_STREET_COUNTRIES,
	LOCAL_STREET_NODES,
	STREET_ORDERS,
	type StreetOrder,
} from "#tools/dev-tools/codex/street-orders"
import { NO_SUB_LOCALITY_LINE_COUNTRIES } from "#tools/dev-tools/codex/sub-locality-line"

interface AddressMetadata {
	readonly fmt?: string
	/**
	 * The latin-script print order, where the country writes one differently from its own script.
	 */
	readonly lfmt?: string
}

/**
 * Libaddressinput placeholder → the slot a layout names, where `%A` maps to a
 * marker the emitter replaces with a street node.
 */
const FIELD: Readonly<Record<string, string>> = {
	N: "attention",
	O: "venue",
	A: "STREET",
	D: "dependent_locality",
	C: "locality",
	S: "region",
	Z: "postcode",
	X: "cedex",
	R: "country",
}

/**
 * The countries whose hand-authored layout a generated skeleton never overwrites,
 * read from `ADDRESS_LAYOUTS` itself so the membership isn't stated twice.
 */
const HAND_AUTHORED = new Set(Object.keys(ADDRESS_LAYOUTS))

/**
 * Whether the rendered lines print the largest unit first, read off the skeleton
 * because the generator runs before the layouts it would otherwise consult.
 */
function printsLargestFirst(lines: readonly string[]): boolean {
	const region = lines.findIndex((line) => line.includes("${region}"))
	const street = lines.findIndex((line) => line.includes("Street}") || line.includes("${house_number}"))

	return region !== -1 && street !== -1 && region < street
}

/**
 * Whether a generated layout writes a region code as a slot with fixed text,
 * so the emitted file imports `fixedSlot`.
 */
let usesFixedSlot = false

/**
 * Rewrites a skeleton's literal country code between two fields as a region
 * slot with that code as its fixed text.
 *
 * Puerto Rico's skeleton is `%C PR %Z`: the postal form writes `PR` after the town as the region.
 * Copied as literal text, it renders with no region component, so a corpus row labels it `O`.
 *
 * A code the country's postcode syntax declares as its prefix, such as Azerbaijan's `AZ`,
 * is postcode text and stays literal.
 */
function regionCodeAsSlot(line: string, code: string): string {
	const literal = new RegExp(`\\} ${code} \\$\\{`)

	if (!literal.test(line)) return line

	if (printedPostcodePrefix(code)?.trim() === code) return line

	usesFixedSlot = true

	return line.replace(literal, `} \${fixedSlot("region", "${code}")} \${`)
}

/**
 * Whether a generated layout prints a postcode prefix, so the emitted file imports `prefixedSlot`.
 */
let usesPrefixedSlot = false

/**
 * Whether a generated layout prints a country's documented postcode forms,
 * so the emitted file imports `documentedPostcodeSlot`.
 */
let usesDocumentedPostcodeSlot = false

/**
 * The fixed text written against the postcode at the start of a line or after white space,
 * such as `HR-` in `HR-%Z %C` or `〒` in `〒%Z`.
 *
 * Text joined to a field on its left, as in `%C-%Z`, is a separator.
 */
const POSTCODE_PREFIX = /(^|\s)([^\s$}]*)\$\{postcode\}/u

/**
 * Rewrites the text printed against the postcode as a prefixed slot, so the prefix renders
 * inside the postcode's piece and is left out when the value already starts with it.
 *
 * A country in {@linkcode POSTCODE_PREFIX_RECORDS} prints the forms its operator's
 * description states in place of the prefix `fmt` writes, through `documentedPostcodeSlot`.
 */
function postcodePrefixAsSlot(line: string, code: string): string {
	const match = POSTCODE_PREFIX.exec(line)

	if (!match) return line

	// A recorded country's slot is read from the record at runtime, so the forms have one home.
	if (POSTCODE_PREFIX_RECORDS[code]) {
		usesDocumentedPostcodeSlot = true

		return line.replace(POSTCODE_PREFIX, `$1\${documentedPostcodeSlot("${code}")}`)
	}

	const prefix = match[2]!

	// Text holding no letter or symbol, such as a parenthesis, separates rather than prefixes.
	if (!/[\p{L}\p{So}]/u.test(prefix)) {
		return prefix === match[2] ? line : line.replace(POSTCODE_PREFIX, `$1${prefix}\${postcode}`)
	}

	usesPrefixedSlot = true

	return line.replace(POSTCODE_PREFIX, `$1\${prefixedSlot("postcode", "${prefix}")}`)
}

/**
 * Render one `fmt` into template source, adding every slot it names to `slots`
 * so the emitted file destructures exactly what it uses.
 */
function layoutSource(
	fmt: string,
	code: string,
	order: StreetOrder,
	slots: Set<string>,
	localScript = false
): string | null {
	const comma = COMMA_JOINED_STREET_COUNTRIES.has(code) ? "Comma" : ""

	const streetNode =
		localScript && LOCAL_STREET_NODES[code] === "han"
			? "hanStreet"
			: order === "number-first"
				? `numberFirst${comma}Street`
				: `numberLast${comma}Street`

	streetNodes.add(streetNode)
	const lines: string[] = []
	const named = new Set<string>()

	for (const rawLine of fmt.split("%n")) {
		let line = ""
		let sawField = false

		for (let index = 0; index < rawLine.length; index++) {
			if (rawLine[index] === "%") {
				const field = FIELD[rawLine[++index]!]

				if (!field) continue

				sawField = true

				if (field === "STREET") {
					line += `\${${streetNode}}`
				} else {
					named.add(field)
					line += `\${${field}}`
				}

				continue
			}

			line += rawLine[index]
		}

		if (sawField) {
			lines.push(postcodePrefixAsSlot(regionCodeAsSlot(line.trim(), code), code))
		}
	}

	if (!lines.length) return null

	// The sub-locality line is authored wherever `%D` is absent, placed directly
	// above the locality in the skeleton's own direction.
	if (!NO_SUB_LOCALITY_LINE_COUNTRIES.has(code) && !named.has("dependent_locality")) {
		const street = `\${${streetNode}}`
		const localityLine = lines.findIndex((line) => line.includes("${locality}"))
		const streetLine = lines.findIndex((line) => line.includes(street))

		if (localityLine !== -1) {
			named.add("dependent_locality")

			if (streetLine === localityLine) {
				const line = lines[localityLine]!
				const streetLeads = line.indexOf(street) < line.indexOf("${locality}")

				lines[localityLine] = line.replace(
					"${locality}",
					streetLeads ? "${dependent_locality} ${locality}" : "${locality} ${dependent_locality}"
				)
			} else {
				lines.splice(streetLine > localityLine ? localityLine + 1 : localityLine, 0, "${dependent_locality}")
			}
		}
	}

	// The country line is authored rather than transcribed, because libaddressinput leaves `%R`
	// out of nearly every `fmt`; it opens a largest-first address and closes a smallest-first one.
	if (!named.has("country")) {
		named.add("country")

		if (printsLargestFirst(lines)) {
			lines.unshift("${country}")
		} else {
			lines.push("${country}")
		}
	}

	for (const slot of named) {
		slots.add(slot)
	}

	return lines.join("\n")
}

const specsDirectory = sslAddressSpecsPath()
const entries: string[] = []
const latinEntries: string[] = []
const localEntries: string[] = []
const handAuthoredEntries: string[] = []
const usedSlots = new Set<string>()
const streetNodes = new Set<string>()
let withoutFormat = 0

for (const file of await Globerator.files("json", {
	cwd: specsDirectory,
	absolute: false,
	recursive: false,
}).toSorted()) {
	const code = file.replace(/\.json$/, "")

	// A jurisdiction whose description states no permanent population gets no layout to print.
	if (UNADDRESSED_JURISDICTIONS[code]) continue

	const metadata = await readLocalJSONFile<AddressMetadata>(specsDirectory(file))
	const order = STREET_ORDERS[code] ?? "number-first"

	// The Latin skeleton is emitted for a hand-authored country too, because the
	// hand-authored table states one order per country and a country whose two scripts
	// disagree has no way to represent the second there.
	if (metadata.lfmt && metadata.fmt && metadata.lfmt !== metadata.fmt) {
		let latin = layoutSource(metadata.lfmt, code, order, usedSlots)

		if (latin && LATIN_DISTRICT_BEFORE_LOCALITY_COUNTRIES.has(code)) {
			usedSlots.add("subregion")
			latin = latin.replace("${locality}", "${subregion}, ${locality}")
		}

		const local = layoutSource(metadata.fmt, code, order, usedSlots, true)

		if (latin) {
			latinEntries.push(`\t// ${metadata.lfmt.replaceAll("\n", "\\n")}\n\t${code}: addr\`${latin}\`,`)
		}

		if (local) {
			localEntries.push(`\t// ${metadata.fmt.replaceAll("\n", "\\n")}\n\t${code}: addr\`${local}\`,`)
		}
	}

	if (!metadata.fmt) {
		withoutFormat++

		continue
	}

	const source = layoutSource(metadata.fmt, code, order, usedSlots)

	if (!source) {
		withoutFormat++

		continue
	}

	// A hand-authored country's skeleton is emitted to its own table rather than to the one below.
	// The rendering tables stay disjoint, so exactly one of them owns each country's printed order,
	// and the skeleton is still readable as what the dataset states about a country the board settled.
	if (HAND_AUTHORED.has(code)) {
		handAuthoredEntries.push(`\t// ${metadata.fmt.replaceAll("\n", "\\n")}\n\t${code}: addr\`${source}\`,`)

		continue
	}

	const prefixRecord = POSTCODE_PREFIX_RECORDS[code]

	const prefixNote = prefixRecord
		? // The URL sits on its own comment line, the form comment-reflow sets a line too long to hold it.
			` The postcode prints ${prefixRecord.forms.map((form) => `${form.prefix ? `as \`${form.prefix}\`` : "bare"}${form.writtenBy === "publishers" ? " (its publishers' form)" : ""}`).join(" or ")}:\n\t// ${prefixRecord.url} (${prefixRecord.documentDate}).`
		: ""

	entries.push(`\t// ${metadata.fmt.replaceAll("\n", "\\n")}${prefixNote}\n\t${code}: addr\`${source}\`,`)
}

const emitted = `${spdxHeaderText(SourceHeaderSyntax.Slash, "packages/codex/lib/address/layouts/generated.ts")}/**
 * @generated
 *
 *   generated — run \`node packages/mailwoman/tools/dev-tools/codex/address/layouts.ts\` to refresh. Do not edit by hand.
 *
 *   One layout per country, derived from libaddressinput's \`fmt\` skeleton (which fields print, in what order) and the
 *   street order read once from the OpenCage templates (which slot leads). The \`fmt\` each was derived from is quoted
 *   above it, so a reader can compare the two without opening the dataset.
 *
 *   A locale this project publishes weights for isn't here. Its layout is hand-authored in the sibling \`index.ts\` and
 *   checked against real addresses on a board, because a generated skeleton is a starting point rather than a verdict.
 *
 *   The Latin table below is the exception to that split. A hand-authored entry states one order per country, so a
 *   country whose two scripts disagree cannot store its second order there. Hong Kong's hand-authored layout is the
 *   Latin one, so the table has no place for its Chinese order. The Latin skeletons are therefore generated for
 *   every country that has one, hand-authored or not.
 */

// oxlint-disable max-lines -- one entry per country, each a template that reads in the order it prints

import { addr, ${usesFixedSlot ? "fixedSlot, " : ""}${[...streetNodes].toSorted().join(", ")}, ${usesPrefixedSlot ? "prefixedSlot, " : ""}SLOTS, type AddressLayout } from "#address/layout"
${usesDocumentedPostcodeSlot ? 'import { documentedPostcodeSlot } from "#labels/postcode/documented-forms"\n' : ""}

const { ${[...usedSlots].toSorted().join(", ")} } = SLOTS

/**
 * Generated layouts, keyed by ISO 3166-1 alpha-2.
 */
export const GENERATED_ADDRESS_LAYOUTS: Readonly<Record<string, AddressLayout>> = {
${entries.join("\n\n")}
}

/**
 * latin-script layouts, for the countries whose Latin print order differs from the one in their own script.
 *
 * Keyed by ISO 3166-1 alpha-2, and sparse on purpose: a country absent here writes
 * one order in both scripts, so its country-keyed layout serves both.
 * The \`lfmt\` each was derived from is quoted above it.
 */
export const GENERATED_LATIN_ADDRESS_LAYOUTS: Readonly<Record<string, AddressLayout>> = {
${latinEntries.join("\n\n")}
}

/**
 * local-script layouts for the same countries — the \`fmt\` skeleton, emitted even
 * where the country is hand-authored.
 *
 * A hand-authored entry states one order, and for Hong Kong that order is the Latin one,
 * so its own script's order has nowhere else to live.
 * Sparse for the same reason as the Latin table: a country absent here writes one order in both.
 */
export const GENERATED_LOCAL_ADDRESS_LAYOUTS: Readonly<Record<string, AddressLayout>> = {
${localEntries.join("\n\n")}
}

/**
 * The \`fmt\` skeleton for the countries whose printed layout is hand-authored,
 * for comparison rather than for rendering.
 *
 * \`layoutForCountry\` never reads this table.
 * It exists so that libaddressinput's statement about a board locale can be set against the board's own.
 *
 * The other tables cannot supply that statement, because the rendering tables stay disjoint
 * and a hand-authored country therefore appears in none of them.
 */
export const HAND_AUTHORED_FORMAT_SKELETONS: Readonly<Record<string, AddressLayout>> = {
${handAuthoredEntries.join("\n\n")}
}
`

const outPath = resolvePackageDirectory("@mailwoman/codex")("lib", "address", "layouts", "generated.ts")

await writeLocalTextFile(emitted, outPath)

console.log(
	`wrote ${entries.length} layouts, ${latinEntries.length} Latin variants and ` +
		`${handAuthoredEntries.length} hand-authored skeletons to ${outPath}. ` +
		`${withoutFormat} countries carry no usable fmt`
)
