// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Postal standardization profiles for address components and formatted envelopes.
 *
 * Separates token-rewriting postal standardization (`national`, `usps-pub28`,
 * `afnor-nf-z-10-011`, `din-5008`, `upu-s42`) from purely stylistic formatting
 * (`formatAddress(..., { postal: true })`), returning structured change records,
 * explicit constraint issues, rendered lines, and optional UPU S42 element maps.
 */

import { toS42Elements, type S42ElementMap } from "#address/crosswalk"
import { defaultScriptForCountry, layoutForCountry, lineJoinForCountry, type AddressScript } from "#address/layouts"
import { applyCasing, dropAddressPunctuation, postalStyleForCountry, type PostalStyle } from "#address/postal-style"
import { joinRendering, renderAddress, type AddressRendering, type ComponentDict } from "#address/render"
import { standardizeAFNOR } from "#address/standardize/afnor"
import { standardizeDIN5008 } from "#address/standardize/din"
import { standardizeUPUS42 } from "#address/standardize/s42"
import { standardizeUSPSPub28 } from "#address/standardize/usps"
import { normalizeCaPostalCode } from "#ca/postal-code"
import { lookupCanadianProvince } from "#ca/province"
import type { ComponentTag } from "#component"
import { normalizeUkPostcode } from "#gb/postcode"

/**
 * Supported postal standardization profiles.
 *
 * @public
 */
export const POSTAL_STANDARDS = ["national", "usps-pub28", "afnor-nf-z-10-011", "din-5008", "upu-s42"] as const

/**
 * Constants for each supported postal standardization profile.
 *
 * @public
 */
export const PostalStandard = {
	National: "national",
	USPSPub28: "usps-pub28",
	AFNOR: "afnor-nf-z-10-011",
	DIN5008: "din-5008",
	UPUS42: "upu-s42",
} as const

/**
 * One of the supported postal standardization profile identifiers.
 *
 * @public
 */
export type PostalStandard = (typeof POSTAL_STANDARDS)[number]

const POSTAL_STANDARD_SET: ReadonlySet<string> = new Set(POSTAL_STANDARDS)

/**
 * Type predicate for a recognized {@linkcode PostalStandard} identifier.
 *
 * @public
 */
export function isPostalStandard(input: unknown): input is PostalStandard {
	return typeof input === "string" && POSTAL_STANDARD_SET.has(input)
}

/**
 * Diagnostic codes reported when an address violates authority constraints
 * or contains an unrecognized postal value.
 *
 * @public
 */
export const STANDARDIZATION_ISSUE_CODES = [
	"line_length_exceeded",
	"line_count_exceeded",
	"unsupported_s42_jurisdiction",
	"unrecognized_postcode",
	"unrecognized_state",
	"missing_secondary_range",
] as const

/**
 * Constants for {@linkcode STANDARDIZATION_ISSUE_CODES}.
 *
 * @public
 */
export const StandardizationIssueCode = {
	LineLengthExceeded: "line_length_exceeded",
	LineCountExceeded: "line_count_exceeded",
	UnsupportedS42Jurisdiction: "unsupported_s42_jurisdiction",
	UnrecognizedPostcode: "unrecognized_postcode",
	UnrecognizedState: "unrecognized_state",
	MissingSecondaryRange: "missing_secondary_range",
} as const

/**
 * One diagnostic code emitted by {@linkcode standardizeComponents}.
 *
 * @public
 */
export type StandardizationIssueCode = (typeof STANDARDIZATION_ISSUE_CODES)[number]

/**
 * One constraint violation or non-blocking diagnostic recorded during standardization.
 *
 * @public
 */
export interface StandardizationIssue {
	readonly code: StandardizationIssueCode
	readonly message: string
	readonly field?: ComponentTag
	readonly line?: number
	readonly maxLength?: number
	readonly actualLength?: number
	readonly maxLines?: number
	readonly actualLines?: number
}

/**
 * One field rewrite applied during standardization.
 *
 * @public
 */
export interface StandardizationChange {
	readonly field: ComponentTag
	readonly before: string
	readonly after: string
	readonly reason: string
}

/**
 * Options accepted by {@linkcode standardizeComponents}.
 *
 * @public
 */
export interface StandardizeComponentsOptions {
	/**
	 * Postal standardization profile to apply.
	 *
	 * Defaults to `"national"`, which selects the country's registered authority profile
	 * (`usps-pub28` for US/territories, `afnor-nf-z-10-011` for France/overseas territories,
	 * `din-5008` for Germany, or country-specific national formatting elsewhere).
	 */
	readonly standard?: PostalStandard
	/**
	 * Script order for two-script jurisdictions (such as `CN`, `HK`, `JP`, `KR`, `TW`).
	 */
	readonly script?: AddressScript | null
	/**
	 * Join the rendered lines onto one line instead of separating them with `"\n"`.
	 */
	readonly singleLine?: boolean
	/**
	 * Explicit line separator overriding `"\n"` and `singleLine`.
	 */
	readonly separator?: string
	/**
	 * Whether to attach `s42Elements` (`U40.*` crosswalk projection).
	 *
	 * Defaults to `true` when `standard` is `"upu-s42"` and `false` otherwise.
	 */
	readonly includeS42Elements?: boolean
}

/**
 * Result returned by {@linkcode standardizeComponents}.
 *
 * @public
 */
export interface StandardizedAddress {
	/**
	 * The profile requested by the caller (or `"national"` when omitted).
	 */
	readonly standard: PostalStandard
	/**
	 * The effective profile applied after resolving `"national"` for the country.
	 */
	readonly resolvedStandard: PostalStandard
	/**
	 * Normalized uppercase ISO 3166-1 alpha-2 country code.
	 */
	readonly country: string
	/**
	 * Standardized component dictionary after applying the profile's token rewrites.
	 */
	readonly components: ComponentDict
	/**
	 * Rendered envelope lines in print order.
	 */
	readonly lines: readonly string[]
	/**
	 * Rendered address string joined with `separator`, `singleLine` join, or `"\n"`.
	 */
	readonly formatted: string
	/**
	 * Placed tags rendered into `formatted`.
	 */
	readonly placed: readonly ComponentTag[]
	/**
	 * Non-empty component tags absent from the selected layout.
	 */
	readonly unplaced: readonly ComponentTag[]
	/**
	 * Address script order used for rendering.
	 */
	readonly script: AddressScript
	/**
	 * Structured list of component rewrites performed by the standard.
	 */
	readonly changes: readonly StandardizationChange[]
	/**
	 * Explicit constraint violations and diagnostics (never silently truncated).
	 */
	readonly issues: readonly StandardizationIssue[]
	/**
	 * Optional ISO 19160-4 / UPU S42 `U40.*` element projection.
	 */
	readonly s42Elements?: S42ElementMap
}

/**
 * Countries whose `"national"` profile maps to a dedicated standardization profile.
 */
const NATIONAL_STANDARD_BY_COUNTRY: Readonly<Partial<Record<string, PostalStandard>>> = {
	US: PostalStandard.USPSPub28,
	PR: PostalStandard.USPSPub28,
	AS: PostalStandard.USPSPub28,
	GU: PostalStandard.USPSPub28,
	MP: PostalStandard.USPSPub28,
	VI: PostalStandard.USPSPub28,
	FR: PostalStandard.AFNOR,
	GP: PostalStandard.AFNOR,
	MQ: PostalStandard.AFNOR,
	GF: PostalStandard.AFNOR,
	RE: PostalStandard.AFNOR,
	YT: PostalStandard.AFNOR,
	BL: PostalStandard.AFNOR,
	MF: PostalStandard.AFNOR,
	PM: PostalStandard.AFNOR,
	NC: PostalStandard.AFNOR,
	PF: PostalStandard.AFNOR,
	WF: PostalStandard.AFNOR,
	DE: PostalStandard.DIN5008,
}

/**
 * Resolves `"national"` to a country's dedicated postal standard when one is implemented,
 * or returns an explicit profile unchanged.
 *
 * @public
 */
export function resolvePostalStandard(
	country: string,
	standard: PostalStandard = PostalStandard.National
): PostalStandard {
	if (standard !== PostalStandard.National) return standard

	const code = country.trim().toUpperCase()

	return NATIONAL_STANDARD_BY_COUNTRY[code] ?? PostalStandard.National
}

/**
 * Splits a rendering into trimmed non-empty envelope lines.
 */
function linesFromRendering(rendering: AddressRendering): string[] {
	const rawLines: string[] = []
	let current: string[] = []

	for (const piece of rendering.pieces) {
		if (piece.tag === null && piece.text === "\n") {
			rawLines.push(current.join("").trim())
			current = []

			continue
		}

		current.push(piece.text)
	}

	if (current.length) {
		rawLines.push(current.join("").trim())
	}

	return rawLines.filter((line) => line.length > 0)
}

/**
 * Applies a country's purely stylistic {@linkcode PostalStyle} to a rendering's envelope lines.
 */
function styleLinesForCountry(
	rendering: AddressRendering,
	style: PostalStyle | null,
	postcodeValue: string | undefined
): string[] {
	if (!style) return linesFromRendering(rendering)

	const uppercaseTags = style.uppercaseTags ? new Set<ComponentTag>(style.uppercaseTags) : null
	const rawLines: string[] = []
	let current: string[] = []

	for (const piece of rendering.pieces) {
		if (piece.tag === null && piece.text === "\n") {
			rawLines.push(current.join(""))
			current = []

			continue
		}

		const cased =
			piece.tag !== null && uppercaseTags?.has(piece.tag)
				? piece.text.toUpperCase()
				: applyCasing(piece.text, style.casing)

		current.push(cased)
	}

	if (current.length) {
		rawLines.push(current.join(""))
	}

	const styledPostcode = postcodeValue
		? style.dropPunctuation
			? dropAddressPunctuation(
					uppercaseTags?.has("postcode") ? postcodeValue.toUpperCase() : applyCasing(postcodeValue, style.casing)
				)
			: uppercaseTags?.has("postcode")
				? postcodeValue.toUpperCase()
				: applyCasing(postcodeValue, style.casing)
		: undefined

	return rawLines
		.map((line) => {
			let text = style.dropPunctuation ? dropAddressPunctuation(line) : line.trim()

			if (styledPostcode) {
				const at = text.lastIndexOf(styledPostcode)
				const before = text.slice(0, at)
				const spaces = /[ \t]+$/u.exec(before)

				if (at > 0 && spaces) {
					text = `${before.slice(0, spaces.index)}${style.postcodeGap}${text.slice(at)}`
				}
			}

			return text
		})
		.filter((line) => line.length > 0)
}

/**
 * Applies country-specific national field normalizations for jurisdictions whose
 * `"national"` profile doesn't dispatch to USPS Pub 28, AFNOR NF Z 10-011, or DIN 5008.
 */
function standardizeGenericNational(
	components: ComponentDict,
	countryCode: string
): {
	readonly components: ComponentDict
	readonly changes: StandardizationChange[]
	readonly issues: StandardizationIssue[]
} {
	const out: ComponentDict = {}
	const changes: StandardizationChange[] = []
	const issues: StandardizationIssue[] = []

	const record = (field: ComponentTag, before: string, after: string, reason: string): void => {
		if (after) {
			out[field] = after
		}

		if (before.trim() !== after) {
			changes.push({ field, before: before.trim(), after, reason })
		}
	}

	for (const [key, rawValue] of Object.entries(components)) {
		if (!rawValue?.trim()) continue

		const tag = key as ComponentTag
		const trimmed = rawValue.trim().replaceAll(/\s+/gu, " ")

		if (countryCode === "GB" && tag === "postcode") {
			const normalized = normalizeUkPostcode(trimmed)

			if (normalized) {
				record(tag, rawValue, normalized, "gb-postcode")
			} else {
				record(tag, rawValue, trimmed.toUpperCase(), "gb-postcode-casing")

				issues.push({
					code: StandardizationIssueCode.UnrecognizedPostcode,
					field: "postcode",
					message: `Unrecognized UK postcode format: "${trimmed}"`,
				})
			}

			continue
		}

		if (countryCode === "CA" && tag === "postcode") {
			const normalized = normalizeCaPostalCode(trimmed)

			if (normalized) {
				record(tag, rawValue, normalized, "ca-postal-code")
			} else {
				record(tag, rawValue, trimmed.toUpperCase(), "ca-postal-code-casing")

				issues.push({
					code: StandardizationIssueCode.UnrecognizedPostcode,
					field: "postcode",
					message: `Unrecognized Canadian postal code format: "${trimmed}"`,
				})
			}

			continue
		}

		if (countryCode === "CA" && tag === "region") {
			const province = lookupCanadianProvince(trimmed)

			if (province) {
				record(tag, rawValue, province, "ca-province")
			} else {
				record(tag, rawValue, trimmed.toUpperCase(), "ca-province-casing")
			}

			continue
		}

		record(tag, rawValue, trimmed, "national-whitespace")
	}

	return { components: out, changes, issues }
}

/**
 * Joins envelope lines using `separator`, `singleLine` rules, or newline.
 */
function joinStandardLines(
	lines: readonly string[],
	countryCode: string,
	script: AddressScript,
	opts: StandardizeComponentsOptions,
	spaceSingleLine: boolean
): string {
	if (!lines.length) return ""

	if (opts.separator) return lines.join(opts.separator)

	if (!opts.singleLine) return lines.join("\n")

	if (spaceSingleLine) return lines.join(" ")

	return lines.join(lineJoinForCountry(countryCode, script))
}

/**
 * Standardizes `components` under a postal profile (`national`, `usps-pub28`,
 * `afnor-nf-z-10-011`, `din-5008`, or `upu-s42`) and renders the envelope.
 *
 * Unlike `formatAddress(..., { postal: true })`, this function rewrites tokens per standard.
 * It returns structured `changes`, `issues`, `lines`, and optional UPU S42 `s42Elements`.
 *
 * @public
 */
export function standardizeComponents(
	components: ComponentDict,
	country: string,
	opts: StandardizeComponentsOptions = {}
): StandardizedAddress {
	const code = country.trim().toUpperCase()
	const requested = opts.standard ?? PostalStandard.National
	const resolved = resolvePostalStandard(code, requested)
	const script = opts.script ?? defaultScriptForCountry(code)
	const wantS42 = opts.includeS42Elements ?? resolved === PostalStandard.UPUS42

	if (resolved === PostalStandard.USPSPub28) {
		const usps = standardizeUSPSPub28(components, code)
		const rendering = renderAddress(usps.layout, usps.components)
		const lines = linesFromRendering(rendering)
		const formatted = joinStandardLines(lines, code, script, opts, true)

		return {
			standard: requested,
			resolvedStandard: resolved,
			country: code,
			components: usps.components,
			lines,
			formatted,
			placed: rendering.placed,
			unplaced: rendering.unplaced,
			script,
			changes: usps.changes,
			issues: usps.issues,
			...(wantS42 ? { s42Elements: toS42Elements(usps.components, { country: code }) } : {}),
		}
	}

	if (resolved === PostalStandard.AFNOR) {
		const afnor = standardizeAFNOR(components, code)
		const layout = layoutForCountry(code) ?? layoutForCountry("FR")!
		const rendering = renderAddress(layout, afnor.components)
		const formatted = joinStandardLines(afnor.lines, code, script, opts, true)

		return {
			standard: requested,
			resolvedStandard: resolved,
			country: code,
			components: afnor.components,
			lines: afnor.lines,
			formatted,
			placed: rendering.placed,
			unplaced: rendering.unplaced,
			script,
			changes: afnor.changes,
			issues: afnor.issues,
			...(wantS42 ? { s42Elements: toS42Elements(afnor.components, { country: code }) } : {}),
		}
	}

	if (resolved === PostalStandard.DIN5008) {
		const din = standardizeDIN5008(components)
		const rendering = renderAddress(din.layout, din.components)
		const lines = linesFromRendering(rendering)
		const formatted = joinStandardLines(lines, code, script, opts, false)

		return {
			standard: requested,
			resolvedStandard: resolved,
			country: code,
			components: din.components,
			lines,
			formatted,
			placed: rendering.placed,
			unplaced: rendering.unplaced,
			script,
			changes: din.changes,
			issues: din.issues,
			...(wantS42 ? { s42Elements: toS42Elements(din.components, { country: code }) } : {}),
		}
	}

	if (resolved === PostalStandard.UPUS42) {
		const s42 = standardizeUPUS42(components, code, opts.script)
		const rendering = s42.layout ? renderAddress(s42.layout, s42.components) : null
		const lines = rendering ? linesFromRendering(rendering) : []

		const formatted =
			rendering && !opts.separator && opts.singleLine
				? joinRendering(rendering, lineJoinForCountry(code, script), " ")
				: joinStandardLines(lines, code, script, opts, false)

		return {
			standard: requested,
			resolvedStandard: resolved,
			country: code,
			components: s42.components,
			lines,
			formatted,
			placed: rendering?.placed ?? [],
			unplaced: rendering?.unplaced ?? (Object.keys(s42.components) as ComponentTag[]),
			script,
			changes: [],
			issues: s42.issues,
			...(wantS42 ? { s42Elements: s42.s42Elements } : {}),
		}
	}

	// Generic `"national"` fallback for countries without a dedicated profile above (e.g. GB, CA, JP).
	const national = standardizeGenericNational(components, code)
	const layout = layoutForCountry(code, script)

	if (!layout) {
		return {
			standard: requested,
			resolvedStandard: resolved,
			country: code,
			components: national.components,
			lines: [],
			formatted: "",
			placed: [],
			unplaced: Object.keys(national.components) as ComponentTag[],
			script,
			changes: national.changes,
			issues: national.issues,
			...(wantS42 ? { s42Elements: toS42Elements(national.components, { country: code }) } : {}),
		}
	}

	const rendering = renderAddress(layout, national.components)
	const style = postalStyleForCountry(code)
	const lines = styleLinesForCountry(rendering, style, national.components.postcode)
	const formatted = joinStandardLines(lines, code, script, opts, Boolean(style?.dropPunctuation))

	return {
		standard: requested,
		resolvedStandard: resolved,
		country: code,
		components: national.components,
		lines,
		formatted,
		placed: rendering.placed,
		unplaced: rendering.unplaced,
		script,
		changes: national.changes,
		issues: national.issues,
		...(wantS42 ? { s42Elements: toS42Elements(national.components, { country: code }) } : {}),
	}
}
