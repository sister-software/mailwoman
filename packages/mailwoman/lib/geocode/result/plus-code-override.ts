// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The plus-code (Open Location Code) result override — the last step of a geocode,
 *   after every resolve tier.
 *
 *   See {@link applyPlusCodeOverride} for the interface.
 *   The decoder itself lives in `@mailwoman/spatial` (pure arithmetic, officially-vectored),
 *   and the token is found by the `spatial` family of `@mailwoman/recognizer`,
 *   which owns the alphabet, the separator and the digit counts.
 */

import type { AddressNode, AddressTree } from "@mailwoman/core/decoder"
import { collectNodes, firstNodeWhere, slotNodes } from "@mailwoman/core/decoder"
import { GeocodeProfile, type GeocodeResult, GeocodeResultKind, resultKindForTier } from "@mailwoman/core/geocode"
import { QueryIntentCode } from "@mailwoman/core/pipeline"
import type { ResolvedPlace, ResolverBackend } from "@mailwoman/core/resolver"
import { escapeRegExp } from "@mailwoman/core/strings/regexp"
import { createRecognizer } from "@mailwoman/recognizer"
import { SpatialKind, spatial } from "@mailwoman/recognizer/spatial"
import type { Validated } from "@mailwoman/recognizer/types"
import { cellRadiusMeters, decodePlusCode, recoverNearestPlusCode } from "@mailwoman/spatial"
import { isLatLonBounds } from "@mailwoman/spatial/bbox"

import { epistemicStatusFor } from "#geocode/result/epistemic-status"

/**
 * Optional lookups supplied to {@link applyPlusCodeOverride} when recovering short codes.
 */
export interface PlusCodeOverrideOptions {
	/**
	 * Direct gazetteer lookup consulted when a short plus code has no resolved locality node
	 * (for example, when the neural parser merged the short code and city name into one span).
	 */
	readonly findPlace?: ResolverBackend["findPlace"] | undefined
	/**
	 * Response profile (`"functional"` by default).
	 *
	 * Under `"legal"`, the plus code leaves parsed components without overriding
	 * coordinates with a grid-reference cell.
	 * When no resolved address accompanied the code, coordinates stay null with
	 * `kind: "grid_reference"` and a `grid_reference_withheld` intent marker.
	 */
	readonly profile?: GeocodeProfile | undefined
}

/**
 * The recognizer the override reads a geocode input with.
 *
 * It composes the `spatial` family only and doesn't share the pipeline's recognizer
 * (`computeQueryShape`, which composes `structure` and the postcode formats).
 * The override reads only plus codes, and the pipeline's recognizer reads none.
 *
 * A recognizer searches only its own families, so adding `spatial` to the pipeline's
 * would make every parse pay for a search that no parse reads.
 * Both recognizers share the one engine instance, so this one adds the family's
 * artifact and no second engine.
 */
const recognizer = createRecognizer([spatial])

/**
 * A plus-code token is the first plus code the override finds in an input.
 *
 * `code` is the upper-cased token.
 * `decodable` holds the validated payload.
 *
 * It is `null` for a token the validator rejected for an odd count of digits before the separator.
 */
interface PlusCodeToken {
	readonly code: string
	readonly start: number
	readonly end: number
	readonly decodable:
		| { readonly full: true; readonly code: Validated.FullPlusCode }
		| { readonly full: false; readonly code: Validated.ShortPlusCode }
		| null
}

/**
 * The first plus-code token anywhere in the input, in text order.
 *
 * The override reads rejected candidates as well as validated ones, on purpose.
 * A token with 3, 5 or 7 digits before the `+` is rejected with `invalid_prefix_length`.
 *
 * It has no cell to decode.
 * It is still a plus code and not a component, so it leaves the parse.
 *
 * Every other rejection code marks a text that isn't a plus code.
 * The grammar admits two to eight digits before the separator and two or three
 * after it, so the validator can reject only the prefix length.
 *
 * The engine bounds a token by any character other than a letter, a digit or a connector.
 * A token such as `(VFQ6+92P)` is found where white space or a comma was once required.
 */
function findPlusCodeToken(input: string): PlusCodeToken | null {
	for (const recognition of recognizer.recognize(input).recognitions) {
		if (recognition.kind !== SpatialKind.PlusCodeToken) continue

		const { validation } = recognition
		const code = recognition.text.toUpperCase()

		if (validation.status === "validated") {
			const { full_code, short_code } = validation.payload

			if (full_code != null) {
				return {
					code,
					start: recognition.start,
					end: recognition.end,
					decodable: { full: true, code: full_code },
				}
			}

			if (short_code != null) {
				return {
					code,
					start: recognition.start,
					end: recognition.end,
					decodable: { full: false, code: short_code },
				}
			}

			throw new RangeError("a validated plus code holds neither a full code nor a short code")
		}

		if (validation.status === "rejected" && validation.rejection.code === "invalid_prefix_length") {
			return { code, start: recognition.start, end: recognition.end, decodable: null }
		}
	}

	return null
}

/**
 * Removes a standalone occurrence of `code` from a merged span value and trims leftover separators.
 */
function stripCodeFromSpan(value: string, code: string): string {
	const pattern = new RegExp(
		String.raw`(?:^|(?<=[^\p{L}\p{N}+]))` + escapeRegExp(code) + String.raw`(?=$|[^\p{L}\p{N}+])`,
		"giu"
	)

	const stripped = value.replaceAll(pattern, " ").replaceAll(/\s+/gu, " ").trim()

	return stripped.replaceAll(/^[\s,;:\-()]+|[\s,;:\-()]+$/gu, "").trim()
}

function cleanBeforeFragment(raw: string): string {
	return raw
		.replaceAll(/\s+/gu, " ")
		.replaceAll(/^[\s,;:-]+|[\s,;:\-(]+$/gu, "")
		.trim()
}

function cleanAfterFragment(raw: string): string {
	return raw
		.replaceAll(/\s+/gu, " ")
		.replaceAll(/^[\s,;:\-)]+|[\s,;:-]+$/gu, "")
		.trim()
}

/**
 * Removes the portion of a parsed node that overlaps a plus-code token, handling both
 * merged spans (`"QHFJ+X6 San Francisco"`, `"849VCWC8+R9 Apt 4B"`) and tokens the neural
 * parser split across multiple adjacent spans (`"7JVW"` + `"52GR+2V Block A"`).
 */
function stripCodeFromNode(
	node: AddressNode,
	treeRaw: string,
	treeToken: PlusCodeToken | null,
	upperCode: string
): { overlaps: boolean; cleaned: string } {
	if (
		treeToken != null &&
		node.start >= 0 &&
		node.end <= treeRaw.length &&
		node.start < node.end &&
		node.start < treeToken.end &&
		node.end > treeToken.start
	) {
		const before = node.start < treeToken.start ? cleanBeforeFragment(treeRaw.slice(node.start, treeToken.start)) : ""
		const after = node.end > treeToken.end ? cleanAfterFragment(treeRaw.slice(treeToken.end, node.end)) : ""
		const cleaned = before && after ? `${before} ${after}` : before || after

		return { overlaps: true, cleaned }
	}

	const trimmed = node.value.trim()

	if (trimmed.toUpperCase() === upperCode) {
		return { overlaps: true, cleaned: "" }
	}

	if (trimmed.toUpperCase().includes(upperCode)) {
		const cleaned = stripCodeFromSpan(trimmed, upperCode)

		if (cleaned !== trimmed) {
			return { overlaps: true, cleaned }
		}
	}

	return { overlaps: false, cleaned: trimmed }
}

/**
 * Extracts ordered locality/place candidate strings after removing a short plus code from the input.
 *
 * Prefers substrings peeled from merged parser spans (`"GV2G+75 London"` -> `"London"`),
 * followed by comma-delimited segments outside resolved country and region values.
 */
function extractStrippedLocalityCandidates(input: string, token: PlusCodeToken, resolved: AddressTree): string[] {
	const resolvedCountries = new Set(
		collectNodes(resolved.roots, (n) => n.tag === "country" && n.lat != null && n.lon != null).map((n) =>
			n.value.trim().toLowerCase()
		)
	)

	const resolvedRegions = new Set(
		collectNodes(resolved.roots, (n) => n.tag === "region" && n.lat != null && n.lon != null).map((n) =>
			n.value.trim().toLowerCase()
		)
	)

	const primary: string[] = []
	const secondary: string[] = []
	const seen = new Set<string>()

	const push = (raw: string, bucket: string[]): void => {
		const cleaned = raw.replaceAll(/^[\s,;:\-()]+|[\s,;:\-()]+$/gu, "").trim()

		if (!cleaned) return

		const key = cleaned.toLowerCase()

		if (seen.has(key)) return

		seen.add(key)
		bucket.push(cleaned)
	}

	// 1. Substrings peeled from spans where the parser glued the short code or a split half
	// to a locality name.
	const treeRaw = resolved.raw
	const treeToken = treeRaw ? findPlusCodeToken(treeRaw) : null

	for (const node of collectNodes(resolved.roots, () => true)) {
		const { overlaps, cleaned } = stripCodeFromNode(node, treeRaw, treeToken, token.code)

		if (overlaps && cleaned && cleaned !== node.value.trim()) {
			const key = cleaned.toLowerCase()

			if (!resolvedCountries.has(key) && !resolvedRegions.has(key)) {
				push(cleaned, primary)
			} else if (resolvedRegions.has(key)) {
				push(cleaned, secondary)
			}
		}
	}

	// 2. Comma- or semicolon-delimited segments remaining in the raw input after removing the token span.
	const strippedInput = `${input.slice(0, token.start)} ${input.slice(token.end)}`

	for (const segment of strippedInput.split(/[,;\n]+/gu)) {
		const cleaned = segment
			.replaceAll(/\s+/gu, " ")
			.replaceAll(/^[\s,;:\-()]+|[\s,;:\-()]+$/gu, "")
			.trim()

		if (!cleaned) continue

		const key = cleaned.toLowerCase()

		if (resolvedCountries.has(key)) continue

		if (resolvedRegions.has(key)) {
			push(cleaned, secondary)
		} else {
			push(cleaned, primary)
		}
	}

	return [...primary, ...secondary]
}

/**
 * The digits before the separator of a full Open Location Code.
 */
const FULL_PREFIX_LENGTH = 8

/**
 * The prefix grid cell widths, in degrees, for short codes missing 2, 4, or 6 prefix digits.
 *
 * A 4-digit short code (such as `5JR4+7GG`) omits 4 prefix digits and repeats every `1°`.
 */
const SHORT_CODE_PREFIX_RESOLUTIONS = [20, 1, 1 / 20] as const

/**
 * Primary city-level address-tree component tags that short plus codes shorten against.
 */
const PRIMARY_LOCALITY_REFERENCE_TAGS: ReadonlySet<string> = new Set(["locality", "municipality"])

/**
 * Fallback sub-locality component tags used only when no primary locality node resolved.
 */
const FALLBACK_LOCALITY_REFERENCE_TAGS: ReadonlySet<string> = new Set(["dependent_locality", "district"])

/**
 * Returns the prefix grid cell width in degrees for a validated short plus code.
 *
 * Recovery is unambiguous only within half this width (`0.5°` for a 4-digit short code)
 * in both latitude and longitude.
 */
function shortCodePrefixResolutionDeg(shortCode: Validated.ShortPlusCode): number {
	const missing = FULL_PREFIX_LENGTH - shortCode.indexOf("+")

	return SHORT_CODE_PREFIX_RESOLUTIONS[missing / 2 - 1] ?? 1
}

/**
 * Reports whether a stored bounding box fits within `prefixResolutionDeg` in both latitude
 * and longitude, so every point inside the box lies within half a prefix cell of its center.
 */
function bboxFitsRecoveryWindow(bbox: unknown, prefixResolutionDeg: number): boolean {
	if (!isLatLonBounds(bbox)) return false

	const latSpan = bbox.maxLat - bbox.minLat
	const lonSpan = bbox.maxLon - bbox.minLon

	return (
		Number.isFinite(latSpan) &&
		Number.isFinite(lonSpan) &&
		latSpan >= 0 &&
		lonSpan >= 0 &&
		latSpan <= prefixResolutionDeg &&
		lonSpan <= prefixResolutionDeg
	)
}

function isUsableReferencePlace(hit: ResolvedPlace, maxExtentDeg: number | null): boolean {
	if (typeof hit.lat !== "number" || typeof hit.lon !== "number") return false

	if (!Number.isFinite(hit.lat) || !Number.isFinite(hit.lon)) return false

	if (maxExtentDeg != null && hit.bbox != null && !bboxFitsRecoveryWindow(hit.bbox, maxExtentDeg)) {
		return false
	}

	return true
}

function pickBestPlaceCoordinate(
	hits: readonly ResolvedPlace[],
	maxExtentDeg: number | null = null
): { lat: number; lon: number } | null {
	const contained = hits.find((hit) => hit.containedByQualifier === true && isUsableReferencePlace(hit, maxExtentDeg))

	if (contained) {
		return { lat: contained.lat, lon: contained.lon }
	}

	const first = hits.find((hit) => isUsableReferencePlace(hit, maxExtentDeg))

	return first ? { lat: first.lat, lon: first.lon } : null
}

function numericPlaceIDOf(node: { sourceID?: string | null; placeID?: string } | null | undefined): number | null {
	const raw = node?.sourceID ?? node?.placeID ?? null

	if (!raw) return null

	const tail = raw.includes(":") ? raw.slice(raw.lastIndexOf(":") + 1) : raw

	if (!/^\d+$/u.test(tail)) return null

	const parsed = Number(tail)

	return Number.isSafeInteger(parsed) ? parsed : null
}

function metadataCountryOf(node: { metadata?: Record<string, unknown> | null } | null | undefined): string | null {
	const value = node?.metadata?.["resolver_country"] ?? node?.metadata?.["country"]

	return typeof value === "string" && value.length ? value.toUpperCase() : null
}

/**
 * Resolves a locality- or county-grade reference coordinate from the non-code text,
 * scoped by any resolved country or region in `resolved`.
 *
 * Each placetype tier runs across every candidate before widening to the next tier.
 * County matches whose recorded bounding box exceeds `prefixResolutionDeg` are excluded.
 */
async function resolveStrippedLocalityReference(
	input: string,
	token: PlusCodeToken,
	resolved: AddressTree,
	result: GeocodeResult,
	findPlace: ResolverBackend["findPlace"],
	prefixResolutionDeg: number
): Promise<{ lat: number; lon: number } | null> {
	const candidates = extractStrippedLocalityCandidates(input, token, resolved)

	if (!candidates.length) return null

	const countryNode = firstNodeWhere(resolved.roots, (n) => n.tag === "country" && n.lat != null && n.lon != null)
	const regionNode = firstNodeWhere(resolved.roots, (n) => n.tag === "region" && n.lat != null && n.lon != null)

	const country =
		result.countryCode?.toUpperCase() ?? metadataCountryOf(countryNode) ?? metadataCountryOf(regionNode) ?? null

	const regionID = numericPlaceIDOf(regionNode)
	const regionQualifier = regionNode?.value?.trim() || null

	const placetypeTiers: ReadonlyArray<string | string[]> = [
		"locality",
		["localadmin", "borough", "neighbourhood"],
		"county",
	]

	for (const placetype of placetypeTiers) {
		const maxExtentDeg = placetype === "county" ? prefixResolutionDeg : null

		for (const candidate of candidates) {
			if (regionID != null) {
				const scopedHits = await findPlace({
					text: candidate,
					placetype,
					...(country ? { country } : {}),
					parentID: regionID,
					...(regionQualifier ? { regionQualifier } : {}),
					limit: 5,
				}).catch(() => [])

				const scopedPoint = pickBestPlaceCoordinate(scopedHits, maxExtentDeg)

				if (scopedPoint) return scopedPoint
			}

			const hits = await findPlace({
				text: candidate,
				placetype,
				...(country ? { country } : {}),
				...(regionQualifier ? { regionQualifier } : {}),
				limit: 5,
			}).catch(() => [])

			const point = pickBestPlaceCoordinate(hits, maxExtentDeg)

			if (point) return point
		}
	}

	return null
}

/**
 * Selects a recovery reference coordinate for a short plus code.
 *
 * Returns `null` when only coarse administrative centroids wider than the recovery window are available.
 */
async function resolveShortCodeReference(
	input: string,
	token: PlusCodeToken,
	shortCode: Validated.ShortPlusCode,
	resolved: AddressTree,
	result: GeocodeResult,
	findPlace: ResolverBackend["findPlace"] | undefined
): Promise<{ lat: number; lon: number } | null> {
	const prefixResolutionDeg = shortCodePrefixResolutionDeg(shortCode)

	// The reference must lie within half a prefix cell (`0.5°` for a 4-digit short code).
	// A blended result can come from a ZIP-lookalike postcode ('Managua 11001' answered Floral Park NY).
	// A coarse admin centroid (such as Ulaanbaatar ~2 degrees off) can also shift the reference.
	// Both recover into the wrong degree cell with exact fractional coordinates.
	// The resolved primary locality node (`locality` or `municipality`) is the direct reference.
	// This lookup selects it ahead of an earlier sub-locality span so an out-of-lineage district namesake
	// (such as "Sukhbaatar District" matching Sühbaatar aimag 200 km north) cannot shift recovery.
	const localityNode =
		firstNodeWhere(
			resolved.roots,
			(n) => PRIMARY_LOCALITY_REFERENCE_TAGS.has(n.tag) && n.lat != null && n.lon != null
		) ??
		firstNodeWhere(resolved.roots, (n) => FALLBACK_LOCALITY_REFERENCE_TAGS.has(n.tag) && n.lat != null && n.lon != null)

	if (localityNode) {
		return { lat: localityNode.lat!, lon: localityNode.lon! }
	}

	if (findPlace) {
		const stripped = await resolveStrippedLocalityReference(
			input,
			token,
			resolved,
			result,
			findPlace,
			prefixResolutionDeg
		)

		if (stripped) return stripped
	}

	const subregionNode = firstNodeWhere(
		resolved.roots,
		(n) =>
			n.tag === "subregion" &&
			n.lat != null &&
			n.lon != null &&
			(n.metadata?.["resolver_bbox"] == null ||
				bboxFitsRecoveryWindow(n.metadata["resolver_bbox"], prefixResolutionDeg))
	)

	if (subregionNode) {
		return { lat: subregionNode.lat!, lon: subregionNode.lon! }
	}

	if (result.lat != null && result.lon != null && result.resolution_tier !== "admin") {
		return { lat: result.lat, lon: result.lon }
	}

	// A compact region or microstate country (such as Singapore, Isle of Man, or Liechtenstein)
	// stays unambiguous when its stored bounding box fits within the prefix cell width.
	const compactRegionNode = firstNodeWhere(
		resolved.roots,
		(n) =>
			(n.tag === "region" || n.tag === "prefecture") &&
			n.lat != null &&
			n.lon != null &&
			bboxFitsRecoveryWindow(n.metadata?.["resolver_bbox"], prefixResolutionDeg)
	)

	if (compactRegionNode) {
		return { lat: compactRegionNode.lat!, lon: compactRegionNode.lon! }
	}

	const compactCountryNode = firstNodeWhere(
		resolved.roots,
		(n) =>
			n.tag === "country" &&
			n.lat != null &&
			n.lon != null &&
			bboxFitsRecoveryWindow(n.metadata?.["resolver_bbox"], prefixResolutionDeg)
	)

	if (compactCountryNode) {
		return { lat: compactCountryNode.lat!, lon: compactCountryNode.lon! }
	}

	return null
}

/**
 * Plus-code override: when the query contains an Open Location Code,
 * the code is the user's most precise claim.
 *
 * Google prints these on every place card.
 * They serve as addresses in sparse-addressing countries, including the Nicaraguan board rows.
 *
 * A full code decodes directly.
 * A short code recovers against the coordinate the rest of the address resolved to
 * (the locality/admin answer — which is why this runs last, after every resolve tier).
 *
 * When the neural parser merges a short code with its locality name (`"GV2G+75 London"`),
 * the override strips the code and resolves the remaining locality reference via the
 * candidate gazetteer before calling `recoverNearestPlusCode`.
 *
 * The parse typically mislabels the code (`street: "VFQ6+92P"`), which is
 * irrelevant here: the override replaces the coordinate claim, tier `plus_code`,
 * uncertainty priced at the decoded cell's half-diagonal.
 *
 * A short code with no resolved reference stays an abstention.
 * A cell modulo 20° isn't an answer.
 */
export async function applyPlusCodeOverride(
	result: GeocodeResult,
	input: string,
	resolved: AddressTree,
	options: PlusCodeOverrideOptions = {}
): Promise<void> {
	const token = findPlusCodeToken(input)

	if (!token) return

	evictCodeFromComponents(result, resolved, token.code)

	// A token the validator rejected is evicted above and has no cell to decode.
	if (!token.decodable) return

	if (options.profile === GeocodeProfile.Legal) {
		if (result.lat == null || result.lon == null) {
			result.kind = GeocodeResultKind.GridReference

			result.intent_markers = [
				...result.intent_markers,
				{
					kind: "vague",
					code: QueryIntentCode.GridReferenceWithheld,
					mechanism: "profile:legal",
					message: "The legal geocoding profile withholds coordinates for plus_code grid references.",
					evidence: {
						profile: GeocodeProfile.Legal,
						suppressed_tier: "plus_code",
					},
				},
			]
		}

		return
	}

	const { decodable } = token

	let cell: ReturnType<typeof decodePlusCode> | null

	if (decodable.full) {
		cell = decodePlusCode(decodable.code)
	} else {
		const reference = await resolveShortCodeReference(input, token, decodable.code, resolved, result, options.findPlace)

		cell = reference ? recoverNearestPlusCode(decodable.code, reference.lat, reference.lon) : null
	}

	if (!cell) return

	result.lat = cell.lat
	result.lon = cell.lon
	result.resolution_tier = "plus_code"
	result.kind = resultKindForTier("plus_code")
	result.epistemic_status = epistemicStatusFor("plus_code", result.lat)
	result.coordinate_source = null
	delete result.matched_key
	result.admin_choice = null
	result.uncertainty_m = cellRadiusMeters(cell)
}

/**
 * The component slots the parse can use for a plus-code token.
 */
const COMPONENT_SLOTS = new Set([
	"locality",
	"region",
	"postcode",
	"house_number",
	"street",
	"venue",
	"dependent_locality",
	"unit",
] as const)

type ComponentSlot = typeof COMPONENT_SLOTS extends Set<infer T> ? T : never

/**
 * Street-name tags that `assembleStreetName` combines into `GeocodeResult.street`.
 */
const STREET_NAME_TAGS: ReadonlySet<string> = new Set([
	"street",
	"street_prefix",
	"street_prefix_particle",
	"street_suffix",
])

/**
 * Reassembles a `street` node's name-containing subtree after stripping any overlap with the plus code.
 */
function cleanStreetName(
	streetNode: AddressNode,
	treeRaw: string,
	treeToken: PlusCodeToken | null,
	upperCode: string
): string {
	const parts = collectNodes([streetNode], (n) => STREET_NAME_TAGS.has(n.tag) && n.value.trim())

	parts.sort((a, b) => a.start - b.start)

	return parts
		.map((n) => stripCodeFromNode(n, treeRaw, treeToken, upperCode).cleaned)
		.filter((part) => part.length > 0)
		.join(" ")
}

/**
 * A plus code is a coordinate claim and never a component, whatever tag the parse gave it.
 *
 * Evict the token (and any split fragments overlapping its span) from every slot it landed in
 * and let the next clean span of that tag take the slot, in the same `slotNodes` order
 * the projections read: grounded first, then text order for an administrative rung
 * and label confidence for every other tag.
 * `Simpson's Field, 5G8H+8F5, Douglas, Isle of Man IM2 4RE, Isle of Man` parses the code as
 * `postcode`; without this the row's postcode was the code and `IM2 4RE` was the dropped span.
 *
 * When the parser merges the code (or part of it) into a local suffix span such as `Block A`,
 * `House 2B`, or `Apt 4B`, strip only the code overlap and keep the remaining suffix.
 *
 * Runs whether or not the code decodes: a short code with no reference is still not a postcode.
 */
function evictCodeFromComponents(result: GeocodeResult, tree: AddressTree, token: string): void {
	const upper = token.toUpperCase()
	const treeRaw = tree.raw
	const treeToken = treeRaw ? findPlusCodeToken(treeRaw) : null
	const components = result.components as Partial<Record<string, string>>
	const orderedNodes = slotNodes(tree.roots)

	const overlappingNodes = collectNodes(tree.roots, (n) => stripCodeFromNode(n, treeRaw, treeToken, upper).overlaps)

	if (!overlappingNodes.length) return

	const affectedTags = new Set(overlappingNodes.map((n) => n.tag))
	const evictedValuesByTag = new Map<string, Set<string>>()
	const promotedValuesByTag = new Map<string, string>()

	for (const node of overlappingNodes) {
		const { cleaned } = stripCodeFromNode(node, treeRaw, treeToken, upper)
		const tag = node.tag
		const rawTrimmed = node.value.trim()
		const current = components[tag]

		if (!cleaned) {
			let evicted = evictedValuesByTag.get(tag)

			if (!evicted) {
				evicted = new Set()
				evictedValuesByTag.set(tag, evicted)
			}

			evicted.add(rawTrimmed)

			const replacement =
				orderedNodes
					.filter((n) => n.tag === tag)
					.map((n) => stripCodeFromNode(n, treeRaw, treeToken, upper).cleaned)
					.find((value) => value.length > 0) ?? null

			if (current && current.trim() === rawTrimmed) {
				if (replacement) {
					components[tag] = replacement
					promotedValuesByTag.set(tag, replacement)
				} else {
					Reflect.deleteProperty(components, tag)
				}
			}

			if (COMPONENT_SLOTS.has(tag as ComponentSlot) && tag !== "street") {
				const slot = tag as ComponentSlot

				if (result[slot] && result[slot]!.trim() === rawTrimmed) {
					result[slot] = replacement
				}
			}

			continue
		}

		if (cleaned === rawTrimmed) continue

		if (current && current.trim() === rawTrimmed) {
			components[tag] = cleaned
		}

		if (COMPONENT_SLOTS.has(tag as ComponentSlot) && tag !== "street") {
			const slot = tag as ComponentSlot

			if (result[slot] && result[slot]!.trim() === rawTrimmed) {
				result[slot] = cleaned
			}
		}
	}

	if (result.street != null && [...affectedTags].some((tag) => STREET_NAME_TAGS.has(tag))) {
		result.street =
			orderedNodes
				.filter((n) => n.tag === "street")
				.map((n) => cleanStreetName(n, treeRaw, treeToken, upper))
				.find((value) => value.length > 0) ?? null
	}

	if (result.dropped_components?.length) {
		const filtered = result.dropped_components.filter((entry) => {
			if (evictedValuesByTag.get(entry.tag)?.has(entry.value.trim())) return false

			if (promotedValuesByTag.get(entry.tag) === entry.value.trim()) return false

			return true
		})

		for (const entry of filtered) {
			const replacement = components[entry.tag]

			if (replacement && evictedValuesByTag.get(entry.tag)?.has(entry.kept.trim())) {
				entry.kept = replacement
			}
		}

		result.dropped_components = filtered.length ? filtered : null
	}
}
