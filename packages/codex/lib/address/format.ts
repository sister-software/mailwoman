// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: Apache-2.0

/**
 *   Render a `ComponentTag`-keyed dict into a country-localized string — the inverse of the parser.
 *
 *   The order lives in `@mailwoman/codex/address/layouts`, as data.
 *   This module is the public surface over {@linkcode renderAddress}.
 */

import type { AddressLayout } from "#address/layout"
import {
	defaultScriptForCountry,
	layoutForCountry,
	layoutWithRegionAfterLocality,
	lineJoinForCountry,
	namePairScriptForCountry,
	regionLayoutForCountry,
	type AddressScript,
} from "#address/layouts"
import {
	applyCasing,
	dropAddressPunctuation,
	postalStyleForCountry,
	type AddressCasing,
	type PostalStyle,
} from "#address/postal-style"
import { joinRendering, renderAddress, type AddressRendering, type ComponentDict } from "#address/render"
import { standardizeComponents, type PostalStandard } from "#address/standardize"
import { COMPONENT_TAGS, type ComponentTag } from "#component"

/**
 * Options accepted by {@linkcode formatAddress} and {@linkcode formatAddressRow}.
 */
export interface FormatAddressOptions {
	/**
	 * Replace the layout's line breaks with this separator.
	 *
	 * @defaultValue `"\n"`: the envelope form.
	 */
	separator?: string

	/**
	 * Join the lines the way the country does, for the single-line form a query or a corpus row takes.
	 *
	 * The layout chooses a country-specific join character.
	 * A literal comma fails in some systems.
	 *
	 * When both options are present, `separator` takes precedence.
	 */
	singleLine?: boolean

	/**
	 * Which of the country's two orders to render in, or unset to read it off the components themselves.
	 *
	 * Eight countries have two address orders.
	 * Component values show which order a dictionary needs.
	 *
	 * A caller with the parse tree should pass the order explicitly.
	 */
	script?: AddressScript | null

	/**
	 * Print the region where the country writes it, even when the postal layout omits it.
	 *
	 * See {@linkcode regionLayoutForCountry}.
	 * A country with no region position renders with its ordinary layout and reports the region unplaced.
	 */
	withRegion?: boolean

	/**
	 * Print the region on its own line after the locality when the selected layout leaves it out.
	 *
	 * See {@linkcode layoutWithRegionAfterLocality}.
	 * A corpus writer sets it on a share of rows, so the training rows of a country whose
	 * postal layout omits the region still hold the region in the place writers put it.
	 */
	regionAfterLocality?: boolean

	/**
	 * Render through this layout in place of the one the country and script select,
	 * such as a written order from `writtenLayoutForCountry`.
	 *
	 * The country still decides the line join and the postal style.
	 */
	layout?: AddressLayout

	/**
	 * Print the country's postal-authority form: its recorded casing and punctuation,
	 * and the gap it leaves before the postcode.
	 *
	 * See {@linkcode postalStyleForCountry}.
	 * A country with no recorded style renders in its ordinary form, with `casing` still applied.
	 *
	 * Component tokens aren't rewritten when `standard` is omitted.
	 */
	postal?: boolean

	/**
	 * Apply a token-rewriting postal standardization profile
	 * (`national`, `usps-pub28`, `afnor-nf-z-10-011`, `din-5008`, or `upu-s42`) before rendering.
	 *
	 * See {@linkcode standardizeComponents} for structured changes, constraint issues,
	 * envelope lines, and UPU S42 element projection.
	 */
	standard?: PostalStandard

	/**
	 * The case to print in: `"upper"`, `"lower"`, or `null` to keep the case the components were given in.
	 *
	 * Unset, the postal form takes the country's recorded casing, and the ordinary form keeps the given case.
	 */
	casing?: AddressCasing

	/**
	 * A number in [0, 1) that picks which of a slot's documented forms prints, such as
	 * Croatia's bare domestic `10000 ZAGREB` beside `HR-10000 ZAGREB`.
	 *
	 * Each form takes its share of the interval, so a corpus writer that derives the draw
	 * from the row's identity renders one form per row and each form in its share of rows.
	 * Unset, a postcode that already holds a prefix prints as given, and the layout's
	 * own prefix is added only to a value that lacks it.
	 */
	formDraw?: number | null
}

function separatorFor(country: string, script: AddressScript, opts: FormatAddressOptions): string {
	if (opts.separator) return opts.separator

	return opts.singleLine ? lineJoinForCountry(country, script) : "\n"
}

/**
 * What replaces a break the layout marked soft.
 *
 * In multi-line output, a soft break becomes an ordinary line break.
 * Great Britain prints the post town and postcode on separate lines.
 *
 * Single-line output uses a space at a soft break.
 * For example, it produces `London EC3N 1DE` instead of `London, EC3N 1DE`.
 *
 * An explicit `separator` overrides both.
 * A caller-supplied separator applies between every pair of lines.
 * Two separators would ignore the requested value.
 */
function softSeparatorFor(opts: FormatAddressOptions): string {
	if (opts.separator) return opts.separator

	return opts.singleLine ? " " : "\n"
}

/**
 * The components consulted to decide the script, in the order they're asked, with the postcode
 * never asked because it is digits in both registers and would abstain on every input.
 */
const SCRIPT_WITNESSES: readonly ComponentTag[] = [
	"street",
	"intersection_a",
	"intersection_b",
	"locality",
	"municipality",
	"dependent_locality",
	"district",
	"prefecture",
	"region",
	"subregion",
	"building_name",
	"locality_unit",
	"venue",
]

/**
 * Whether a string contains a letter written in something other than the Latin alphabet.
 *
 * Every record carrying two orders pairs a Latin register with a non-Latin one,
 * so this binary answer is the whole question a layout choice asks.
 */
function carriesNonLatinLetter(value: string): boolean {
	return /\p{Letter}/u.test(value) && !/^[^\p{Letter}]*(?:\p{Script=Latin}[^\p{Letter}]*)+$/u.test(value)
}

/**
 * Whether `value` is written in Latin script: it holds a letter, and every letter it holds is Latin.
 *
 * The trainer's `address_systems.is_latin_text` applies the same rule, so a row
 * and a parse pick the same script's address system.
 */
export function isLatinScriptText(value: string): boolean {
	return /\p{Letter}/u.test(value) && !carriesNonLatinLetter(value)
}

/**
 * The script `components` are written in for `country`, read from the first witness that contains a letter.
 *
 * A witness without letters doesn't identify a script.
 * All-digit or absent witnesses return `null`.
 * The country default then determines the address order.
 *
 * A witness holding both Latin and non-Latin letters (`明安街 Ming On Street`)
 * pairs a name with its Latin name.
 * It reads as the country's name-pair order, {@linkcode namePairScriptForCountry}, when the country has one.
 */
// repo-health-ignore export-name-affix -- core's `scriptOf` takes a codepoint
// and answers its ISO 15924 script.
// This takes a dict and answers which of a country's two orders it is written for.
// This package cannot import it because it has no runtime dependencies.
// The core package adds 11 MB of shipped data.
export function scriptOfComponents(components: ComponentDict, country: string): AddressScript | null {
	for (const tag of SCRIPT_WITNESSES) {
		const value = components[tag]?.trim()

		if (!value || !/\p{Letter}/u.test(value)) continue

		if (!carriesNonLatinLetter(value)) return "latin"

		return (/\p{Script=Latin}/u.test(value) ? namePairScriptForCountry(country) : null) ?? "local"
	}

	return null
}

/**
 * A dict naming every tag once, used to enumerate the slots a layout has.
 *
 * The enumeration is a render rather than a walk of the layout structure,
 * because only the renderer resolves which slots are reachable.
 */
const EVERY_TAG: ComponentDict = Object.fromEntries(COMPONENT_TAGS.map((tag) => [tag, tag]))

/**
 * Per country: whether its Latin order places everything its local order does.
 */
const slotParity = new Map<string, boolean>()

/**
 * Whether reading the script off the components can cost `country` a component.
 *
 * Japan's Latin skeleton has no slot below the prefecture, so a dict tagging `locality`
 * and `dependent_locality` separately would lose both.
 */
function scriptIsFreeToDerive(country: string): boolean {
	const code = country.trim().toUpperCase()
	const known = slotParity.get(code)

	if (known !== undefined) return known

	const latin = layoutForCountry(code, "latin")
	const local = layoutForCountry(code, "local")

	const parity =
		!latin || !local || latin === local
			? true
			: renderAddress(local, EVERY_TAG).placed.every((tag) => renderAddress(latin, EVERY_TAG).placed.includes(tag))

	slotParity.set(code, parity)

	return parity
}

/**
 * Render a component dict into an idiomatic per-country address string.
 *
 * @returns An empty string when the dict is empty, when no layout defines `country`
 * (55 of the 252 shipped records have no usable skeleton), or when the layout prints no field.
 * A partial dict degrades to the parts the layout can print.
 */
export function formatAddress(components: ComponentDict, country: string, opts: FormatAddressOptions = {}): string {
	return formatAddressRow(components, country, opts)?.raw ?? ""
}

/**
 * A rendered address and the components that survived the render.
 */
export interface AddressRow {
	readonly raw: string
	/**
	 * The subset of the input dict the layout printed, with the caller's original values.
	 *
	 * This is the half a corpus row needs: a label whose text isn't in `raw` cannot be aligned against it.
	 */
	readonly components: ComponentDict
	/**
	 * Tags with values absent from the layout's slots, reported rather than silently dropped.
	 *
	 * France absorbing a region into its postcode line is the common case.
	 */
	readonly unplaced: readonly ComponentTag[]
	/**
	 * Which of the country's orders this row was rendered in.
	 *
	 * The caller's `script`, else the one read off the components, else the country's own default.
	 *
	 * Reported so callers can identify the chosen order.
	 * In a country with two orders, the rendered text by itself may not reveal it.
	 *
	 * A dictionary with no street and one administrative tier prints the same string either way.
	 * A corpus row needs its register to be graded against that order.
	 */
	readonly script: AddressScript
}

/**
 * Render `components` for `country` and report what the layout printed, in one pass.
 *
 * Returns null when no slot rendered — an empty dict, a country with no layout,
 * or a dict whose every value falls in a slot this country omits.
 *
 * The render knows which component each piece came from, so a search of the output
 * string cannot mistake `Paris` inside `Rue de Paris` for a placed component.
 */
export function formatAddressRow(
	components: ComponentDict,
	country: string,
	opts: FormatAddressOptions = {}
): AddressRow | null {
	if (opts.standard) {
		const standardized = standardizeComponents(components, country, {
			standard: opts.standard,
			script: opts.script,
			singleLine: opts.singleLine,
			separator: opts.separator,
		})

		if (!standardized.formatted) return null

		const placed: ComponentDict = {}

		for (const tag of standardized.placed) {
			const value = standardized.components[tag]

			if (value) {
				placed[tag] = value
			}
		}

		return {
			raw: standardized.formatted,
			components: placed,
			unplaced: standardized.unplaced,
			script: standardized.script,
		}
	}

	// An explicit `script` overrides both derived checks.
	// A dictionary with no letters identifies no register.
	// The function also avoids an order that would drop a component in this country.
	const derived = scriptIsFreeToDerive(country) ? scriptOfComponents(components, country) : null
	const script = opts.script ?? derived ?? defaultScriptForCountry(country)

	const selected =
		opts.layout ??
		(opts.withRegion ? regionLayoutForCountry(country, script) : null) ??
		layoutForCountry(country, script)

	if (!selected) return null

	const layout = opts.regionAfterLocality ? layoutWithRegionAfterLocality(selected) : selected

	const rendering = renderAddress(layout, components, { formDraw: opts.formDraw })

	if (!rendering.placed.length) return null

	const style = opts.postal ? postalStyleForCountry(country) : null

	const effectiveRendering =
		style?.uppercaseTags?.length && opts.casing === undefined
			? uppercaseTaggedPieces(rendering, style.uppercaseTags)
			: rendering

	const raw = joinRendering(effectiveRendering, separatorFor(country, script, opts), softSeparatorFor(opts))

	if (!raw) return null

	const placed: ComponentDict = {}

	for (const tag of effectiveRendering.placed) {
		// A slot with a fallback renders text the components lack, so its value is the text it printed.
		const value = components[tag] || effectiveRendering.pieces.find((piece) => piece.tag === tag)?.text

		if (value) {
			placed[tag] = style?.uppercaseTags?.includes(tag) && opts.casing === undefined ? value.toUpperCase() : value
		}
	}

	// A postcode printed with its layout's prefix (`FO-600`, `HR-10000`), or with a repeated
	// code written once (`LT-LT-06321` as `LT-06321`), is labeled as written.
	const writtenPostcode = effectiveRendering.pieces.find((piece) => piece.tag === "postcode")?.text

	if (writtenPostcode && placed.postcode && writtenPostcode !== placed.postcode.trim()) {
		placed.postcode = writtenPostcode
	}

	const casing = opts.casing !== undefined ? opts.casing : (style?.casing ?? null)

	if (!style && !casing) return { raw, components: placed, unplaced: effectiveRendering.unplaced, script }

	return { ...restyle(raw, placed, style, casing), unplaced: effectiveRendering.unplaced, script }
}

/**
 * Returns a rendering whose pieces tagged with any member of `tags` are uppercased,
 * leaving other pieces and connectors unchanged.
 */
function uppercaseTaggedPieces(rendering: AddressRendering, tags: readonly ComponentTag[]): AddressRendering {
	const target = new Set<ComponentTag>(tags)

	return {
		...rendering,
		pieces: rendering.pieces.map((piece) =>
			piece.tag !== null && target.has(piece.tag) ? { ...piece, text: piece.text.toUpperCase() } : piece
		),
	}
}

/**
 * Applies a postal style and a casing to a rendered address and to its placed components
 * alike, so each component's text still occurs in the rendered text.
 */
function restyle(
	raw: string,
	placed: ComponentDict,
	style: PostalStyle | null,
	casing: AddressCasing
): { raw: string; components: ComponentDict } {
	const transform = (value: string) => {
		const cased = applyCasing(value, casing)

		return style?.dropPunctuation ? dropAddressPunctuation(cased) : cased
	}

	const components: ComponentDict = {}

	for (const [tag, value] of Object.entries(placed)) {
		if (value) {
			components[tag as ComponentTag] = transform(value)
		}
	}

	let text = transform(raw)
	const postcode = components.postcode

	if (style && postcode) {
		const at = text.lastIndexOf(postcode)
		const before = text.slice(0, at)
		const spaces = /[ \t]+$/.exec(before)

		// A postcode starting its own line keeps that line break.
		if (at > 0 && spaces) {
			text = `${before.slice(0, spaces.index)}${style.postcodeGap}${text.slice(at)}`
		}
	}

	return { raw: text, components }
}

/**
 * Which of `components` occur verbatim in `raw`, case- and whitespace-insensitively.
 *
 * A substring test cannot tell a component the renderer dropped from one whose value
 * happens to sit inside another, so anything rendered through a layout should read
 * {@linkcode formatAddressRow}'s `components` instead.
 */
export function componentsPresentIn(components: ComponentDict, raw: string): ComponentDict {
	const haystack = raw.toLowerCase().replaceAll(/\s+/g, " ")
	const out: ComponentDict = {}

	for (const [tag, value] of Object.entries(components)) {
		if (!value) continue

		if (haystack.includes(value.toLowerCase().replaceAll(/\s+/g, " "))) {
			out[tag as ComponentTag] = value
		}
	}

	return out
}
