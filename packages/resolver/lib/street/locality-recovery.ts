// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isStreetDirectionalToken } from "@mailwoman/codex/us"
import { walkNodes } from "@mailwoman/core/decoder"
import {
	type AddressPointHit,
	type AddressPointLookup,
	type AddressPositionPreference,
	sprIDFromPlaceID,
	type StreetCentroidHit,
	type WorkBudgetTracker,
} from "@mailwoman/core/resolver"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

import { foldName } from "#fold-name"

function firstNodeOfTag(roots: readonly AddressNode[], tag: AddressNode["tag"]): AddressNode | null {
	for (const node of walkNodes(roots)) {
		if (node.tag === tag && node.value.trim()) return node
	}

	return null
}

/**
 * Splits a bilingual slash-joined place name into its whole form and each distinct branch.
 */
export function slashSplitPlaceForms(value: string): string[] {
	const trimmed = value.trim()

	if (!trimmed) return []

	if (!trimmed.includes("/")) return [trimmed]

	return [trimmed, ...trimmed.split("/").map((part) => part.trim())].filter(
		(part, index, all) => part.length > 0 && all.indexOf(part) === index
	)
}

interface StreetNumberSplit {
	street: string
	number: string
	streetStartOffset: number
	numberStartOffset: number
}

/**
 * Extracts candidate `(street, house_number)` splits from an unresolved `locality` span.
 */
function splitStreetAndHouseNumber(rawValue: string): StreetNumberSplit[] {
	const trimmed = rawValue.trim()

	if (!trimmed) return []

	const leadTrim = rawValue.indexOf(trimmed)
	const results: StreetNumberSplit[] = []

	// A trailing house number sits after the street name (`Via Fratelli Rosselli 14/b`, `Via Parco Rimembranze 19`).
	const trailing = /^(.+?)\s+(\d+[a-zA-Z]?(?:[/-][0-9a-zA-Z]+)?)$/.exec(trimmed)

	if (trailing && /\p{L}/u.test(trailing[1]!)) {
		const street = trailing[1]!.trimEnd()
		const number = trailing[2]!
		const numberStartOffset = leadTrim + trimmed.lastIndexOf(number)

		results.push({ street, number, streetStartOffset: leadTrim, numberStartOffset })
	}

	// A leading house number sits before the street name (`123 Main St`, `14/b Via Roma`).
	const leading = /^(\d+[a-zA-Z]?(?:[/-][0-9a-zA-Z]+)?)\s+(.+)$/.exec(trimmed)

	if (leading && /\p{L}/u.test(leading[2]!)) {
		const number = leading[1]!
		const street = leading[2]!.trimStart()
		const streetStartOffset = leadTrim + trimmed.indexOf(street, number.length)

		results.push({ street, number, streetStartOffset, numberStartOffset: leadTrim })
	}

	return results
}

function isUnresolvedLocality(node: AddressNode): boolean {
	return node.tag === "locality" && !node.placeID && node.lat == null && node.lon == null && Boolean(node.value.trim())
}

/**
 * Collects scoping locality names from other place nodes in the tree, ordered by proximity.
 *
 * The node closest to `excludeNode` runs first so a finer municipality precedes a province.
 */
function scopingLocalitiesExcluding(roots: readonly AddressNode[], excludeNode: AddressNode): string[] {
	const fineNodes: AddressNode[] = []
	const regionNodes: AddressNode[] = []

	for (const node of walkNodes(roots)) {
		if (node === excludeNode || !node.value.trim()) continue

		if (node.tag === "dependent_locality" || node.tag === "locality" || node.tag === "subregion") {
			fineNodes.push(node)
		} else if (node.tag === "region") {
			regionNodes.push(node)
		}
	}

	const gapTo = (node: AddressNode): number =>
		node.start >= excludeNode.end
			? node.start - excludeNode.end
			: excludeNode.start >= node.end
				? excludeNode.start - node.end
				: Math.abs(node.start - excludeNode.start)

	const orderedFineNodes = fineNodes.toSorted((a, b) => gapTo(a) - gapTo(b))
	const orderedNodes = orderedFineNodes.length ? orderedFineNodes : regionNodes
	const result: string[] = []
	const seen = new Set<string>()

	for (const node of orderedNodes) {
		const value = node.value.trim()

		if (!value || seen.has(value)) continue

		seen.add(value)
		result.push(value)
	}

	return result
}

/**
 * Selects the primary locality string for an address-point probe.
 *
 * When `applyRegionCity` promoted a region into `locality` (`region_city: true`)
 * beside a finer parsed place, the finer place probes first.
 * The promoted city stays in `localities` as fallback.
 */
export function primaryLocalityForAddressPoint(
	roots: readonly AddressNode[],
	localityNode: AddressNode | null,
	subregion: string | undefined
): string | null {
	const locality = localityNode?.value.trim() ?? null

	if (localityNode?.metadata?.["region_city"] !== true) return locality

	const finerPlace =
		[...walkNodes(roots)]
			.find((node) => node.tag === "locality" && node !== localityNode && node.value.trim())
			?.value.trim() ??
		firstNodeOfTag(roots, "dependent_locality")?.value.trim() ??
		subregion ??
		null

	return finerPlace && finerPlace !== locality ? finerPlace : locality
}

/**
 * Recovers an exact address point from an unresolved `locality` node beside another place scope.
 *
 * The probe runs with `bbox: null` so only an exact register match within the other place
 * or postcode scope promotes the node to `street`.
 */
export async function recoverAddressPointFromUnresolvedLocality(
	roots: AddressNode[],
	lookup: AddressPointLookup,
	scope: {
		unit?: string
		postcode?: string
		region?: string
		positionPreference?: AddressPositionPreference
		includePositions?: boolean
		includeRecord?: boolean
		budget?: WorkBudgetTracker
		formatMetadata: (hit: AddressPointHit) => Record<string, unknown>
	}
): Promise<void> {
	for (const node of walkNodes(roots)) {
		if (node.metadata?.["resolution_tier"] === "address_point") return
	}

	const unresolvedLocalities = [...walkNodes(roots)].filter(isUnresolvedLocality)

	if (!unresolvedLocalities.length) return

	const existingHouseNumber = firstNodeOfTag(roots, "house_number")
	let fallbackAdmitted = false

	const admitPass = (): boolean => {
		if (fallbackAdmitted) return true

		if (scope.budget && !scope.budget.allowFallbackPass()) return false

		fallbackAdmitted = true

		return true
	}

	for (const candidate of unresolvedLocalities) {
		const scopeLocalities = scopingLocalitiesExcluding(roots, candidate)

		if (!scope.postcode && !scopeLocalities.length) continue

		if (existingHouseNumber) {
			if (scope.budget?.isSpent() || !admitPass()) return

			const hit = await lookup.find({
				street: candidate.value.trim(),
				number: existingHouseNumber.value.trim(),
				...(scope.unit ? { unit: scope.unit } : {}),
				postcode: scope.postcode ?? null,
				locality: scopeLocalities[0] ?? null,
				...(scopeLocalities.length > 1 ? { localities: scopeLocalities } : {}),
				region: scope.region ?? null,
				subregion: null,
				bbox: null,
				...(scope.positionPreference ? { positionPreference: scope.positionPreference } : {}),
				...(scope.includePositions ? { includePositions: true } : {}),
				...(scope.includeRecord ? { includeRecord: true } : {}),
				...(scope.budget ? { budget: scope.budget, fallbackPassOwned: true } : {}),
			})

			if (!hit) continue

			candidate.tag = "street"
			existingHouseNumber.metadata = { ...existingHouseNumber.metadata, resolution_tier: "address_point" }

			candidate.metadata = {
				...candidate.metadata,
				address_point: scope.formatMetadata(hit),
				resolution_tier: "address_point",
			}

			return
		}

		for (const split of splitStreetAndHouseNumber(candidate.value)) {
			if (scope.budget?.isSpent() || !admitPass()) return

			const hit = await lookup.find({
				street: split.street,
				number: split.number,
				...(scope.unit ? { unit: scope.unit } : {}),
				postcode: scope.postcode ?? null,
				locality: scopeLocalities[0] ?? null,
				...(scopeLocalities.length > 1 ? { localities: scopeLocalities } : {}),
				region: scope.region ?? null,
				subregion: null,
				bbox: null,
				...(scope.positionPreference ? { positionPreference: scope.positionPreference } : {}),
				...(scope.includePositions ? { includePositions: true } : {}),
				...(scope.includeRecord ? { includeRecord: true } : {}),
				...(scope.budget ? { budget: scope.budget, fallbackPassOwned: true } : {}),
			})

			if (!hit) continue

			const baseStart = candidate.start
			const streetStart = baseStart + split.streetStartOffset
			const numberStart = baseStart + split.numberStartOffset

			candidate.tag = "street"
			candidate.value = split.street
			candidate.start = streetStart
			candidate.end = streetStart + split.street.length

			const houseNumberNode: AddressNode = {
				tag: "house_number",
				value: split.number,
				start: numberStart,
				end: numberStart + split.number.length,
				confidence: candidate.confidence,
				children: [],
				metadata: { resolution_tier: "address_point" },
			}

			candidate.children = [...(candidate.children ?? []), houseNumberNode]

			candidate.metadata = {
				...candidate.metadata,
				address_point: scope.formatMetadata(hit),
				resolution_tier: "address_point",
			}

			return
		}
	}
}

/**
 * Recovers a street centroid when the parser tagged a multi-word street as an unresolved `locality`.
 */
export async function recoverStreetCentroidFromUnresolvedLocality(
	roots: AddressNode[],
	lookup: AddressPointLookup,
	postcode: string | undefined
): Promise<void> {
	if (!lookup.findStreetCentroid) return

	const unresolvedLocalities = [...walkNodes(roots)].filter(isUnresolvedLocality)

	for (const candidate of unresolvedLocalities) {
		const streetText = candidate.value.trim()

		// A single-word unknown town stays a locality rather than matching a street centroid.
		if (!/\s/.test(streetText)) continue

		const scopeLocalities = scopingLocalitiesExcluding(roots, candidate).flatMap(slashSplitPlaceForms)

		if (!postcode && !scopeLocalities.length) continue

		let recovered: StreetCentroidHit | null = null

		if (scopeLocalities.length) {
			for (const scopeLocality of scopeLocalities) {
				recovered = await lookup.findStreetCentroid({
					street: streetText,
					...(postcode ? { postcode } : {}),
					locality: scopeLocality,
				})

				if (recovered) break
			}
		} else if (postcode) {
			recovered = await lookup.findStreetCentroid({ street: streetText, postcode })
		}

		if (!recovered) continue

		candidate.tag = "street"

		candidate.metadata = {
			...candidate.metadata,
			street_centroid: {
				lat: recovered.lat,
				lon: recovered.lon,
				source: recovered.source,
				release: recovered.release,
				...(recovered.sourceSnapshotDate ? { source_snapshot_date: recovered.sourceSnapshotDate } : {}),
				...(recovered.matchedStreet != null ? { matched_street: recovered.matchedStreet } : {}),
				...(recovered.streetMatch != null ? { street_match: recovered.streetMatch } : {}),
			},
			resolution_tier: "street",
			street_centroid_from_address_points: true,
			uncertainty_m: recovered.uncertaintyM,
		}

		return
	}
}

/**
 * Collects ordered locality candidates and resolved WOF place IDs for `applyAddressPointStreetCentroid`.
 */
export function collectStreetCentroidLocalities(roots: readonly AddressNode[]): {
	candidateLocalities: string[]
	placeIDs: number[]
} {
	const localityNode = firstNodeOfTag(roots, "locality")
	const locality = localityNode?.value.trim()
	const subregion = firstNodeOfTag(roots, "subregion")?.value.trim()
	const placeIDs: number[] = []
	const seenPlaceIDs = new Set<number>()
	const candidateLocalities: string[] = []
	const seenLocalityNames = new Set<string>()

	const pushLocality = (value: string | null | undefined) => {
		if (!value) return

		for (const form of slashSplitPlaceForms(value)) {
			const key = form.toLowerCase()

			if (!key || seenLocalityNames.has(key)) continue

			seenLocalityNames.add(key)
			candidateLocalities.push(form)
		}
	}

	if (localityNode?.metadata?.["region_city"] === true) {
		for (const node of walkNodes(roots)) {
			if (node.tag === "locality" && node !== localityNode) {
				pushLocality(node.value)
			}
		}

		pushLocality(firstNodeOfTag(roots, "dependent_locality")?.value)
		pushLocality(subregion)
	}

	pushLocality(locality)

	for (const tag of ["dependent_locality", "locality"] as const) {
		for (const node of walkNodes(roots)) {
			if (node.tag !== tag) continue

			pushLocality(node.value)

			const placeID = sprIDFromPlaceID(node.placeID ?? null)

			if (placeID != null && !seenPlaceIDs.has(placeID)) {
				seenPlaceIDs.add(placeID)
				placeIDs.push(placeID)
			}
		}
	}

	pushLocality(subregion)

	return { candidateLocalities, placeIDs }
}

const ADJACENT_STREET_TAIL_GAP = 3
const STREET_SPAN_TAGS = new Set(["street", "street_prefix", "street_prefix_particle", "street_suffix"])

function streetSpanEnd(streetNode: AddressNode): number {
	let end = streetNode.end

	for (const node of walkNodes([streetNode])) {
		if (STREET_SPAN_TAGS.has(node.tag) && node.end > end) {
			end = node.end
		}
	}

	return end
}

/**
 * Finds a `dependent_locality` or non-directional `unit` node within three characters after `streetNode`.
 */
function adjacentStreetTailNode(
	roots: readonly AddressNode[],
	streetNode: AddressNode,
	directionalUnit: AddressNode | undefined
): AddressNode | null {
	const end = streetSpanEnd(streetNode)
	let best: AddressNode | null = null

	for (const node of walkNodes(roots)) {
		if (node === directionalUnit) continue

		if (node.tag !== "dependent_locality" && node.tag !== "unit") continue

		if (!node.value.trim()) continue

		const gap = node.start - end

		if (gap < 0 || gap > ADJACENT_STREET_TAIL_GAP) continue

		if (!best || node.start < best.start) {
			best = node
		}
	}

	return best
}

/**
 * Retries a missed address-point lookup with an immediately trailing `dependent_locality` or `unit`
 * appended to the street name, strictly inside the remaining outer postcode, locality, or place scope.
 */
export async function probeAdjacentStreetTail(
	roots: readonly AddressNode[],
	lookup: AddressPointLookup,
	pair: { target: AddressNode; surface: string; numberSurface: string },
	scope: {
		directionalUnit: AddressNode | undefined
		unit: string | undefined
		postcode: string | undefined
		locality: string | undefined
		localities: readonly string[]
		placeIDs: readonly number[]
		near: { lat: number; lon: number } | null
		region: string | null
		subregion: string | undefined
		positionPreference?: AddressPositionPreference
		includePositions?: boolean
		includeRecord?: boolean
		budget?: WorkBudgetTracker
		fallbackPassOwned?: boolean
		admitFallbackPass?: () => boolean
	}
): Promise<AddressPointHit | null> {
	const tailNode = adjacentStreetTailNode(roots, pair.target, scope.directionalUnit)

	if (!tailNode) return null

	const tailValue = tailNode.value.trim()

	const outerLocalities =
		tailNode.tag === "dependent_locality"
			? scope.localities.filter((value) => value !== tailValue && !value.startsWith(`${tailValue} `))
			: scope.localities

	const tailPlaceID = tailNode.tag === "dependent_locality" ? sprIDFromPlaceID(tailNode.placeID ?? null) : null
	const outerPlaceIDs = tailPlaceID != null ? scope.placeIDs.filter((id) => id !== tailPlaceID) : scope.placeIDs

	if (!scope.postcode && !outerLocalities.length && !outerPlaceIDs.length) return null

	if (scope.admitFallbackPass && !scope.admitFallbackPass()) return null

	const outerLocality = outerLocalities[0] ?? scope.locality ?? null
	const candidateUnit = tailNode.tag === "unit" ? undefined : scope.unit

	return lookup.find({
		street: `${pair.surface} ${tailValue}`,
		number: pair.numberSurface,
		...(candidateUnit ? { unit: candidateUnit } : {}),
		postcode: scope.postcode ?? null,
		locality: outerLocality,
		...(outerLocalities.length ? { localities: outerLocalities } : {}),
		...(outerPlaceIDs.length ? { placeIDs: outerPlaceIDs } : {}),
		...(scope.near ? { near: scope.near } : {}),
		region: scope.region,
		subregion: scope.subregion ?? null,
		bbox: null,
		...(scope.positionPreference ? { positionPreference: scope.positionPreference } : {}),
		...(scope.includePositions ? { includePositions: true } : {}),
		...(scope.includeRecord ? { includeRecord: true } : {}),
		...(scope.budget ? { budget: scope.budget } : {}),
		...(scope.fallbackPassOwned ? { fallbackPassOwned: true } : {}),
	})
}

const MAX_TRAILING_LOCALITY_TOKENS = 3
const MIN_STREET_HEAD_TOKENS = 2
const MIN_LOCALITY_NORM_MATCH_LENGTH = 3

const DIRECTIONAL_WORDS: ReadonlySet<string> = new Set(["nord", "sud", "est", "ouest", "norte", "sur", "este", "oeste"])

function isDirectionalOrNumericToken(token: string): boolean {
	const cleaned = token.replaceAll(/[.,]/g, "")

	if (!cleaned || /^\d+$/u.test(cleaned)) return true

	return isStreetDirectionalToken(cleaned) || DIRECTIONAL_WORDS.has(cleaned.toLowerCase())
}

/**
 * Splits a street span that may have absorbed a trailing city name into `(street, locality)`
 * candidates, preferring an explicit comma boundary before trimming 1–3 trailing tokens.
 */
function splitTrailingLocalityCandidates(surface: string): Array<{ street: string; locality: string }> {
	const trimmed = surface.trim()

	if (!trimmed) return []

	const out: Array<{ street: string; locality: string }> = []
	const seen = new Set<string>()

	const push = (street: string, locality: string) => {
		const cleanStreet = street.replace(/[,;\s]+$/u, "").trim()
		const cleanLocality = locality.replaceAll(/^[,;\s]+|[,;\s]+$/gu, "").trim()

		if (!cleanStreet || cleanLocality.length < 2 || !/\p{L}/u.test(cleanLocality)) return

		const tailWords = cleanLocality.split(/\s+/u)

		if (tailWords.every(isDirectionalOrNumericToken)) return

		const key = `${cleanStreet.toLowerCase()}\0${cleanLocality.toLowerCase()}`

		if (seen.has(key)) return

		seen.add(key)
		out.push({ street: cleanStreet, locality: cleanLocality })
	}

	const comma = trimmed.lastIndexOf(",")

	if (comma > 0) {
		const head = trimmed.slice(0, comma).trim()
		const tail = trimmed.slice(comma + 1).trim()

		if (head.split(/\s+/u).length >= MIN_STREET_HEAD_TOKENS) {
			push(head, tail)
		}
	}

	const tokens = trimmed.split(/\s+/u)

	if (tokens.length >= MIN_STREET_HEAD_TOKENS + 1) {
		const maxTrim = Math.min(MAX_TRAILING_LOCALITY_TOKENS, tokens.length - MIN_STREET_HEAD_TOKENS)

		for (let trimCount = 1; trimCount <= maxTrim; trimCount++) {
			push(tokens.slice(0, -trimCount).join(" "), tokens.slice(-trimCount).join(" "))
		}
	}

	return out
}

function localityTailMatchesNorm(tail: string, localityNorm: string | null | undefined): boolean {
	const foldedTail = foldName(tail)
	const foldedNorm = localityNorm ? foldName(localityNorm) : ""

	if (foldedTail.length < MIN_LOCALITY_NORM_MATCH_LENGTH || !foldedNorm) return false

	return foldedNorm === foldedTail || foldedNorm.startsWith(`${foldedTail} `) || foldedNorm.endsWith(` ${foldedTail}`)
}

/**
 * Retries a missed address-point lookup under an explicit postcode when no resolved locality
 * exists in the tree, testing whether 1–3 trailing tokens of the street name are the glued city.
 *
 * Accepts a hit only when the register's own `(postcode, locality, street, number)` matches,
 * or when a postcode-scoped hit's stored `localityNorm` corroborates the trimmed tail
 * (such as `Machecoul` inside merged commune `machecoul saint meme`).
 */
export async function probeTrimmedStreetTailLocality(
	lookup: AddressPointLookup,
	pair: { surface: string; numberSurface: string },
	scope: {
		unit: string | undefined
		postcode: string | undefined
		region: string | null
		subregion: string | undefined
		positionPreference?: AddressPositionPreference
		includePositions?: boolean
		includeRecord?: boolean
		budget?: WorkBudgetTracker
		fallbackPassOwned?: boolean
		admitFallbackPass?: () => boolean
	}
): Promise<AddressPointHit | null> {
	if (!scope.postcode) return null

	const candidates = splitTrailingLocalityCandidates(pair.surface)

	if (!candidates.length) return null

	if (scope.admitFallbackPass && !scope.admitFallbackPass()) return null

	const positionOpts = {
		...(scope.positionPreference ? { positionPreference: scope.positionPreference } : {}),
		...(scope.includePositions ? { includePositions: true } : {}),
		...(scope.includeRecord ? { includeRecord: true } : {}),
		...(scope.budget ? { budget: scope.budget } : {}),
		...(scope.fallbackPassOwned ? { fallbackPassOwned: true } : {}),
	}

	for (const { street, locality } of candidates) {
		if (scope.budget?.isSpent()) {
			scope.budget.markTruncated()

			return null
		}

		const hit = await lookup.find({
			street,
			number: pair.numberSurface,
			...(scope.unit ? { unit: scope.unit } : {}),
			postcode: scope.postcode,
			locality,
			region: scope.region,
			subregion: scope.subregion ?? null,
			bbox: null,
			...positionOpts,
		})

		if (hit) return hit
	}

	for (const { street, locality } of candidates) {
		if (scope.budget?.isSpent()) {
			scope.budget.markTruncated()

			return null
		}

		const hit = await lookup.find({
			street,
			number: pair.numberSurface,
			...(scope.unit ? { unit: scope.unit } : {}),
			postcode: scope.postcode,
			locality: null,
			region: scope.region,
			subregion: scope.subregion ?? null,
			bbox: null,
			...positionOpts,
		})

		if (hit && localityTailMatchesNorm(locality, hit.localityNorm)) return hit
	}

	return null
}

/**
 * Retries a missed street-centroid lookup under an explicit postcode when no locality node
 * exists in the tree, requiring an exact `(postcode, locality, street)` match in the register.
 */
export async function probeTrimmedStreetCentroidTail(
	lookup: AddressPointLookup,
	street: string,
	postcode: string
): Promise<StreetCentroidHit | null> {
	if (!lookup.findStreetCentroid) return null

	for (const candidate of splitTrailingLocalityCandidates(street)) {
		const hit = await lookup.findStreetCentroid({
			street: candidate.street,
			postcode,
			locality: candidate.locality,
		})

		if (hit) return hit
	}

	return null
}
