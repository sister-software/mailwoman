// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isFrenchStreetWord } from "@mailwoman/codex/fr"
import { usesStreetHouseNumberDesignator } from "@mailwoman/codex/labels/house-number/designator"
import { isStreetDirectionalToken } from "@mailwoman/codex/us"
import { walkNodes, type AddressNode } from "@mailwoman/core/decoder"
import {
	type AddressPointLookup,
	type AddressPositionPreference,
	type Ancestor,
	type InterpolationLookup,
	sprIDFromPlaceID,
	type StreetCentroidLookup,
} from "@mailwoman/core/resolver"
import type { TranscriptionCandidate } from "@mailwoman/evidence"
import { WOFPrefix } from "@mailwoman/gazetteer/whosonfirst/placetypes/definition"
import { SETTLEMENT_PLACETYPES } from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import type { LatLonBounds } from "@mailwoman/spatial"
import { latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { TextSpliterator } from "spliterator"

import { resolvedUnitPostcodeNode } from "#admin/winner"
import { foldName } from "#fold-name"
import {
	addressPointMetadataOf,
	blockAddressCentroidTarget,
	blockAddressNumberPairs,
	collectAddressPointScope,
	firstNonEmptyOfTag,
	resolvedExtent,
} from "#street/block"
import {
	collectStreetCentroidLocalities,
	primaryLocalityForAddressPoint,
	probeAdjacentStreetTail,
	recoverAddressPointFromUnresolvedLocality,
	recoverStreetCentroidFromUnresolvedLocality,
} from "#street/locality-recovery"
import {
	assembleStreetValue,
	commitMatchedPairSurfaces,
	extractStreetNumberPairs,
	hasStreetDesignatorCountry,
	pairHouseNumberSurface,
	pairStreetSurface,
	type StreetNumberPair,
	stripStreetDesignatorTail,
} from "#street/pairs"
import { hasKatakana, proposeNarrowedTranscriptions } from "#transcription"

const isDirectionalUnit = (value: string): boolean => isStreetDirectionalToken(value.replaceAll(".", ""))

/**
 * Returns the names of the resolved locality's settlement ancestors, nearest first.
 *
 * A register keyed to a city stores an address in one of its boroughs or neighborhoods
 * under the city's name, so a register could store any of these as the address's locality.
 */
function ancestorLocalityNames(
	node: AddressNode | null,
	ancestorsOf: ((id: number | string) => Ancestor[]) | undefined
): string[] {
	if (!node || !ancestorsOf || typeof node.placeID !== "string" || !node.placeID.startsWith(WOFPrefix)) return []

	const seen = new Set([foldName(node.value)])
	const names: string[] = []

	for (const ancestor of ancestorsOf(node.placeID.slice(WOFPrefix.length))) {
		const key = foldName(ancestor.name)

		if (!SETTLEMENT_PLACETYPES.has(ancestor.placetype) || !key || seen.has(key)) continue

		seen.add(key)
		names.push(ancestor.name.trim())
	}

	return names
}

/**
 * Returns every `(street, house_number)` pair in the tree, ordered nearest-first.
 *
 * A venue-led address can contain several house numbers.
 * The tiers take the first pair that hits the register.
 */
export function streetNumberPairs(roots: readonly AddressNode[]): StreetNumberPair[] {
	return extractStreetNumberPairs(roots)
}

function nonDirectionalUnitValue(
	roots: readonly AddressNode[],
	directionalUnit: AddressNode | undefined
): string | undefined {
	for (const node of walkNodes(roots)) {
		if (node.tag === "unit" && node !== directionalUnit) {
			const trimmed = node.value.trim()

			if (trimmed) return trimmed
		}
	}

	return undefined
}

/**
 * Optional placement-ranking and multi-position output controls for {@linkcode applyAddressPoint}.
 */
export interface ApplyAddressPointOptions {
	positionPreference?: AddressPositionPreference | null
	includePositions?: boolean
}

/**
 * Stamps the street with an exact address-point coordinate from the first street
 * and number pair the lookup finds.
 *
 * The lookup is also bounded to a box around the resolved locality's coordinate when available.
 *
 * With `ancestorsOf`, a miss is retried with the names of the resolved locality's WOF ancestors,
 * nearest first, for a register that keys a borough or neighborhood to its city.
 * An ancestor-keyed row answers only when it lies inside the resolved locality's own bounding box,
 * because the ancestor key also matches the same street and number in the ancestor's other parts.
 * A locality without a bounding box gets no retry.
 */
export async function applyAddressPoint(
	roots: AddressNode[],
	lookup: AddressPointLookup,
	ancestorsOf?: (id: number | string) => Ancestor[],
	options?: ApplyAddressPointOptions
): Promise<void> {
	const includePositions = Boolean(options?.includePositions)
	const positionPreference = options?.positionPreference ?? null

	const queryPositionOpts = {
		...(positionPreference ? { positionPreference } : {}),
		...(includePositions ? { includePositions: true } : {}),
	}

	const streetPairs = streetNumberPairs(roots)
	const blockPairs = streetPairs.length ? [] : blockAddressNumberPairs(roots)
	const isBlockAddress = !streetPairs.length && blockPairs.length > 0
	const directionalUnit = [...walkNodes(roots)].find((n) => n.tag === "unit" && isDirectionalUnit(n.value))
	const unit = nonDirectionalUnitValue(roots, directionalUnit)

	const lookupPairs = isBlockAddress
		? blockPairs.map((pair) => ({
				target: pair.anchor,
				surface: pair.surface,
				numberSurface: pair.houseNumber.value,
				houseNumber: pair.houseNumber,
				streetPair: null as StreetNumberPair | null,
			}))
		: streetPairs.map((pair) => ({
				target: pair.street,
				surface: pairStreetSurface(pair, directionalUnit),
				numberSurface: pairHouseNumberSurface(pair),
				houseNumber: pair.houseNumber,
				streetPair: pair,
			}))

	if (!lookupPairs.length) {
		const { postcode, region } = collectAddressPointScope(roots, false)

		await recoverAddressPointFromUnresolvedLocality(roots, lookup, {
			...(unit ? { unit } : {}),
			...(postcode ? { postcode } : {}),
			...(region ? { region } : {}),
			...queryPositionOpts,
			formatMetadata: (hit) => addressPointMetadataOf(hit, false, includePositions),
		})

		return
	}

	if (lookupPairs.some((pair) => pair.target.metadata?.["resolution_tier"] === "address_point")) return

	const { localityNode, locality, postcode, region, subregion, localities, placeIDs, near, extent, bbox } =
		collectAddressPointScope(roots, isBlockAddress)

	const primaryLocality = isBlockAddress
		? (locality ?? null)
		: primaryLocalityForAddressPoint(roots, localityNode, subregion)

	// Keep the promoted region available in `region` when `region_city` yields to a finer place,
	// so `localityFromRegionAndSubregion` locales can still compose `region + subregion`.
	const effectiveRegion = region ?? (primaryLocality !== locality ? locality : null) ?? null

	let matchedPair: StreetNumberPair | null = null
	let street: AddressNode | null = null
	let houseNumber: AddressNode | null = null
	let hit: Awaited<ReturnType<AddressPointLookup["find"]>> = null
	let streetTranscription: TranscriptionCandidate | null = null

	for (const pair of lookupPairs) {
		hit = await lookup.find({
			street: pair.surface,
			number: pair.numberSurface,
			...(unit ? { unit } : {}),
			postcode: postcode ?? null,
			locality: primaryLocality,
			...(localities.length ? { localities } : {}),
			...(placeIDs.length ? { placeIDs } : {}),
			...(near ? { near } : {}),
			region: effectiveRegion,
			subregion: subregion ?? null,
			bbox,
			...(extent ? { extent } : {}),
			...queryPositionOpts,
		})

		if (hit) {
			matchedPair = pair.streetPair
			street = pair.target
			houseNumber = pair.houseNumber

			break
		}
	}

	if (!hit && !isBlockAddress) {
		for (const pair of lookupPairs) {
			hit = await probeAdjacentStreetTail(roots, lookup, pair, {
				directionalUnit,
				unit,
				postcode,
				locality,
				localities,
				placeIDs,
				near,
				region: effectiveRegion,
				subregion,
				...queryPositionOpts,
			})

			if (hit) {
				matchedPair = pair.streetPair
				street = pair.target
				houseNumber = pair.houseNumber

				break
			}
		}
	}

	// Narrowed query-time transcription: runs only after postcode or locality narrowing
	// when a Katakana street misses exact lookup and the reader exposes narrowed area streets.
	if (!hit && !isBlockAddress && (postcode || locality) && lookup.listStreets) {
		const searchedWithin = postcode
			? `postcode:${postcode}`
			: localityNode?.placeID
				? `locality:${localityNode.placeID}`
				: `locality:${locality}`

		const areaNames = await lookup.listStreets({
			...(postcode ? { postcode } : {}),
			...(locality ? { locality } : {}),
		})

		if (areaNames.length) {
			transcribed: for (const pair of lookupPairs) {
				const rawStreet = pair.surface

				if (!hasKatakana(rawStreet)) continue

				const proposals = proposeNarrowedTranscriptions({
					original: rawStreet,
					script: "Kana",
					targetScript: "Latn",
					searchedWithin,
					areaNames,
				})

				for (const proposed of proposals) {
					const candidate = await lookup.find({
						street: proposed.candidate,
						number: pair.numberSurface,
						...(unit ? { unit } : {}),
						postcode: postcode ?? null,
						locality: locality ?? null,
						...(localities.length ? { localities } : {}),
						...(placeIDs.length ? { placeIDs } : {}),
						...(near ? { near } : {}),
						region: effectiveRegion,
						subregion: subregion ?? null,
						bbox,
						...(extent ? { extent } : {}),
						...queryPositionOpts,
					})

					if (candidate) {
						hit = candidate
						matchedPair = pair.streetPair
						street = pair.target
						houseNumber = pair.houseNumber
						streetTranscription = proposed

						break transcribed
					}
				}
			}
		}
	}

	let ancestorLocality: string | null = null

	if (!hit && locality && extent) {
		retry: for (const name of ancestorLocalityNames(localityNode, ancestorsOf)) {
			for (const pair of lookupPairs) {
				const candidate = await lookup.find({
					street: pair.surface,
					number: pair.numberSurface,
					...(unit ? { unit } : {}),
					postcode: postcode ?? null,
					locality: name,
					...(near ? { near } : {}),
					region: effectiveRegion,
					subregion: subregion ?? null,
					bbox,
					extent,
					...queryPositionOpts,
				})

				if (candidate && latLonBoundsContain(extent, candidate.lat, candidate.lon)) {
					hit = candidate
					matchedPair = pair.streetPair
					street = pair.target
					houseNumber = pair.houseNumber
					ancestorLocality = name

					break retry
				}
			}
		}
	}

	if (!hit || !street || !houseNumber) return

	if (matchedPair) {
		commitMatchedPairSurfaces(matchedPair)
	}

	houseNumber.metadata = { ...houseNumber.metadata, resolution_tier: "address_point" }

	street.metadata = {
		...street.metadata,
		address_point: addressPointMetadataOf(hit, isBlockAddress, includePositions),
		resolution_tier: "address_point",
		...(ancestorLocality ? { address_point_ancestor_locality: ancestorLocality } : {}),
		...(streetTranscription ? { street_transcription: streetTranscription } : {}),
	}
}

/**
 * Stamps the street with an interpolated house-number coordinate when the
 * address-point tier didn't already place it.
 *
 * It writes `interpolated_point` rather than `address_point`, so an estimate
 * never overwrites a real situs point.
 *
 * A query without a postcode is scoped only by its locality, so its estimate must lie inside the resolved
 * locality's bounding box, and an estimate outside it is refused as a namesake street elsewhere.
 * A postcode-scoped estimate isn't checked, because a mailing city's postcode
 * can reach past the WOF place's extent.
 */
export function applyInterpolation(
	roots: AddressNode[],
	lookup: InterpolationLookup,
	radiusCalibration?: number
): void {
	const pairs = streetNumberPairs(roots)
	const directionalUnit = [...walkNodes(roots)].find((n) => n.tag === "unit" && isDirectionalUnit(n.value))
	const postcode = firstNonEmptyOfTag(roots, "postcode")?.value.trim()

	const resolvedLocality = [...walkNodes(roots)].find((n) => n.tag === "locality" && n.lat != null && n.lon != null)

	const localityCoord = resolvedLocality ? { lat: resolvedLocality.lat!, lon: resolvedLocality.lon! } : null

	if (!pairs.length) return

	if (pairs.some((pair) => pair.street.metadata?.["resolution_tier"] === "address_point")) return

	const near = postcode ? undefined : localityCoord
	const extent = postcode ? null : resolvedExtent(resolvedLocality)

	let street: AddressNode | null = null
	let houseNumber: AddressNode | null = null
	let hit: ReturnType<InterpolationLookup["find"]> | null = null

	for (const pair of pairs) {
		hit = lookup.find({
			street: pairStreetSurface(pair, directionalUnit),
			number: pairHouseNumberSurface(pair),
			postcode,
			...(near ? { near } : {}),
		})

		if (hit && extent && !latLonBoundsContain(extent, hit.lat, hit.lon)) {
			hit = null
		}

		if (hit) {
			street = pair.street
			houseNumber = pair.houseNumber

			break
		}
	}

	if (!hit || !street || !houseNumber) return

	houseNumber.metadata = { ...houseNumber.metadata, resolution_tier: "interpolated" }

	const factor = radiusCalibration ?? lookup.radiusCalibration
	const calibrated = factor ? Math.round(hit.uncertaintyM * factor) : hit.uncertaintyM

	street.metadata = {
		...street.metadata,
		interpolated_point: {
			lat: hit.lat,
			lon: hit.lon,
			source: hit.source,
			release: hit.release,
			...(hit.sourceSnapshotDate ? { source_snapshot_date: hit.sourceSnapshotDate } : {}),
			...(hit.matchedStreet != null ? { matched_street: hit.matchedStreet } : {}),
			...(hit.streetMatch != null ? { street_match: hit.streetMatch } : {}),
		},
		resolution_tier: "interpolated",
		uncertainty_m: calibrated,
		...(factor ? { uncertainty_raw_m: hit.uncertaintyM, uncertainty_calibration: factor } : {}),
		interpolation_method: hit.method,
		...(hit.parityMatched != null ? { parity_matched: hit.parityMatched } : {}),
		...(hit.bracket ? { interpolation_bracket: hit.bracket } : {}),
	}
}

const FR_GENEROUS_VOIE_TOKENS: ReadonlySet<string> = new Set([
	"quartier",

	"rond",
])

function foldVoieTokens(s: string): string[] {
	return s
		.normalize("NFKD")
		.replaceAll(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replaceAll(/[.,'’]/g, "")
		.replaceAll("-", " ")
		.split(/\s+/)
		.filter((token) => token.length)
}

function isVoieShaped(s: string): boolean {
	const first = foldVoieTokens(s)[0]

	if (!first) return false

	return isFrenchStreetWord(first) || FR_GENEROUS_VOIE_TOKENS.has(first)
}

function pushCandidate(list: string[], v: string | null, cap: number): void {
	const t = v?.trim()

	if (t && list.length < cap && !list.includes(t)) {
		list.push(t)
	}
}

function lookupTranscribedStreetCentroid(
	lookup: StreetCentroidLookup,
	street: string,
	postcode: string | null,
	communes: readonly string[],
	spatialScope: { places?: readonly number[]; near?: { lat: number; lon: number } }
): {
	hit: NonNullable<ReturnType<StreetCentroidLookup["find"]>>
	transcription: TranscriptionCandidate
	matchedCommune: string | null
} | null {
	if ((!postcode && !communes.length) || !hasKatakana(street) || !lookup.listStreets) return null

	const searchedWithin = postcode ? `postcode:${postcode}` : `locality:${communes[0]!}`

	const areaNames = lookup.listStreets({
		...(postcode ? { postcode } : {}),
		...(communes[0] ? { locality: communes[0] } : {}),
	})

	const proposals = proposeNarrowedTranscriptions({
		original: street,
		script: "Kana",
		targetScript: "Latn",
		searchedWithin,
		areaNames,
	})

	for (const proposed of proposals) {
		const candidate = postcode
			? lookup.find({ street: proposed.candidate, postcode, ...spatialScope })
			: communes[0]
				? lookup.find({ street: proposed.candidate, locality: communes[0], ...spatialScope })
				: null

		if (candidate) {
			return {
				hit: candidate,
				transcription: proposed,
				matchedCommune: !postcode && communes[0] ? communes[0] : null,
			}
		}
	}

	return null
}

interface StreetCentroidTreeScope {
	alreadyResolved: boolean
	streetNode: AddressNode | null
	postcode: string | null
	adminValues: string[]
	resolvedCountries: string[]
	scopedCountries: string[]
	resolvedPlaceIDs: number[]
	anchorNear: { lat: number; lon: number } | undefined
	anchorExtent: LatLonBounds | null
}

function collectUnresolvedSubregions(roots: readonly AddressNode[], thoroughfares: string[], cap: number): void {
	for (const n of walkNodes(roots)) {
		if (n.tag === "subregion" && n.lat == null && n.value.trim()) {
			pushCandidate(thoroughfares, n.value.trim(), cap)
		}
	}
}

function collectStreetCentroidScope(roots: readonly AddressNode[]): StreetCentroidTreeScope {
	let streetNode: AddressNode | null = null
	let postcode: string | null = null
	const adminValues: string[] = []
	const resolvedCountries: string[] = []
	const scopedCountries: string[] = []
	const finePlaceIDs: number[] = []
	const regionPlaceIDs: number[] = []
	let postcodeAnchor: AddressNode | null = null
	let dependentLocalityAnchor: AddressNode | null = null
	let localityAnchor: AddressNode | null = null
	let regionAnchor: AddressNode | null = null

	for (const n of walkNodes(roots)) {
		if (n.tag === "street" && !streetNode) {
			streetNode = n
		}

		const tier = n.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "intersection" || tier === "street") {
			return {
				alreadyResolved: true,
				streetNode,
				postcode,
				adminValues,
				resolvedCountries,
				scopedCountries,
				resolvedPlaceIDs: [],
				anchorNear: undefined,
				anchorExtent: null,
			}
		}

		if (!postcode && n.tag === "postcode" && n.value.trim()) {
			postcode = n.value.trim()
		}

		if ((n.tag === "region" || n.tag === "locality" || n.tag === "dependent_locality") && n.value.trim()) {
			adminValues.push(n.value.trim())
		}

		if (n.tag === "dependent_locality" || n.tag === "locality" || n.tag === "region" || n.tag === "postcode") {
			const sprID = sprIDFromPlaceID(n.placeID ?? null)

			if (sprID != null) {
				const targetIDs = n.tag === "region" ? regionPlaceIDs : finePlaceIDs

				if (!targetIDs.includes(sprID)) {
					targetIDs.push(sprID)
				}
			}

			if (n.lat != null && n.lon != null) {
				if (n.tag === "postcode" && !postcodeAnchor) {
					postcodeAnchor = n
				} else if (n.tag === "dependent_locality" && !dependentLocalityAnchor) {
					dependentLocalityAnchor = n
				} else if (n.tag === "locality" && !localityAnchor) {
					localityAnchor = n
				} else if (n.tag === "region" && !regionAnchor) {
					regionAnchor = n
				}
			}
		}

		const rc = (n.metadata?.["resolver_country"] as string | undefined)?.trim().toLowerCase()

		if (rc && !resolvedCountries.includes(rc)) {
			resolvedCountries.push(rc)
		}

		const scope = (
			(n.metadata?.["postcode_country_scope"] ?? n.metadata?.["explicit_country_scope"]) as string | undefined
		)
			?.trim()
			.toLowerCase()

		if (scope && !scopedCountries.includes(scope)) {
			scopedCountries.push(scope)
		}
	}

	// Exclude state/region IDs when a finer settlement or postcode resolved.
	// A missing street in a small town then cannot match a namesake elsewhere in the state.
	const resolvedPlaceIDs = finePlaceIDs.length ? finePlaceIDs : regionPlaceIDs

	// Center disambiguation and polyline snapping on the finest resolved anchor coordinate.
	const finestAnchor = postcodeAnchor ?? dependentLocalityAnchor ?? localityAnchor ?? regionAnchor
	const anchorNear = finestAnchor ? { lat: finestAnchor.lat!, lon: finestAnchor.lon! } : undefined

	// Scope near-fallback searches to the postcode bounding box when a postcode resolved,
	// or to the locality bounding box when no postcode was stated.
	// A point-only postcode leaves `extent` unset so rural postcodes aren't
	// over-constrained to their mailing town's polygon.
	const anchorExtent = postcodeAnchor
		? resolvedExtent(postcodeAnchor)
		: (resolvedExtent(dependentLocalityAnchor) ?? resolvedExtent(localityAnchor))

	return {
		alreadyResolved: false,
		streetNode,
		postcode,
		adminValues,
		resolvedCountries,
		scopedCountries,
		resolvedPlaceIDs,
		anchorNear,
		anchorExtent,
	}
}

/**
 * Adds a street centroid when no address-point, interpolated, or exact
 * unit-grade postcode coordinate exists.
 *
 * A numbered address whose number every address tier missed takes the street centroid
 * unless a unit-grade postcode already locates the building or walk.
 *
 * An un-interpolated street midpoint is coarser than an exact unit postcode
 * and would move the coordinate away from the target building.
 */
export function applyStreetCentroid(
	roots: AddressNode[],
	raw: string,
	provider: (country: string) => StreetCentroidLookup | null | undefined,
	hints: readonly string[],
	options?: { fromFallback?: boolean }
): void {
	if (resolvedUnitPostcodeNode(roots)) return

	const scope = collectStreetCentroidScope(roots)

	if (scope.alreadyResolved) return

	const {
		streetNode,
		postcode,
		adminValues,
		resolvedCountries,
		scopedCountries,
		resolvedPlaceIDs,
		anchorNear,
		anchorExtent,
	} = scope

	const countries: string[] = []

	// Resolved countries outrank pre-resolve hints so the street tier reads them on the first pass.
	for (const c of [...resolvedCountries, ...scopedCountries, ...hints]) {
		const cc = c?.trim().toLowerCase()

		if (cc && !countries.includes(cc)) {
			countries.push(cc)
		}
	}

	const lookups = countries.map((c) => provider(c)).filter((l): l is StreetCentroidLookup => l != null)

	if (!lookups.length) return

	const rawSegments = TextSpliterator.from(raw, { delimiter: "," }).toArray()

	const CAP = 5

	const thoroughfares: string[] = []

	const usesDesignator = countries.some(usesStreetHouseNumberDesignator)

	if (streetNode) {
		const assembled = assembleStreetValue(streetNode)
		const cleaned = usesDesignator ? stripStreetDesignatorTail(assembled) : assembled

		pushCandidate(thoroughfares, cleaned, CAP)

		if (cleaned !== assembled) {
			pushCandidate(thoroughfares, assembled, CAP)
		}
	} else {
		// An unresolved subregion beside a resolved locality can hold a street name.
		collectUnresolvedSubregions(roots, thoroughfares, CAP)
	}

	for (const v of adminValues) {
		if (isVoieShaped(v)) {
			pushCandidate(thoroughfares, v, CAP)
		}
	}

	for (const s of rawSegments) {
		if (isVoieShaped(s)) {
			pushCandidate(thoroughfares, s, CAP)
		}
	}

	if (!thoroughfares.length) return

	const communes: string[] = []

	for (const v of adminValues) {
		if (!isVoieShaped(v)) {
			pushCandidate(communes, v, CAP)
		}
	}

	if (rawSegments.length > 1) {
		for (const s of rawSegments) {
			if (!isVoieShaped(s) && !thoroughfares.includes(s)) {
				pushCandidate(communes, s, CAP)
			}
		}
	}

	if (!postcode && !communes.length && !resolvedPlaceIDs.length && !anchorNear) return

	const spatialScope = {
		...(resolvedPlaceIDs.length ? { places: resolvedPlaceIDs } : {}),
		...(anchorNear ? { near: anchorNear } : {}),
		...(anchorExtent ? { extent: anchorExtent } : {}),
	}

	for (const lookup of lookups) {
		for (const street of thoroughfares) {
			let hit = postcode ? lookup.find({ street, postcode, ...spatialScope }) : null
			let matchedCommune: string | null = null
			let streetTranscription: TranscriptionCandidate | null = null

			for (let i = 0; !hit && i < communes.length; i++) {
				hit = lookup.find({ street, locality: communes[i]!, ...spatialScope })

				if (hit) {
					matchedCommune = communes[i] ?? null
				}
			}

			if (!hit && !postcode && !communes.length && (resolvedPlaceIDs.length || anchorNear)) {
				hit = lookup.find({ street, ...spatialScope })
			}

			if (!hit) {
				const transcribed = lookupTranscribedStreetCentroid(lookup, street, postcode, communes, spatialScope)

				if (transcribed) {
					hit = transcribed.hit
					streetTranscription = transcribed.transcription
					matchedCommune = transcribed.matchedCommune
				}
			}

			if (!hit) continue

			const target =
				streetNode ??
				(() => {
					const injected: AddressNode = {
						tag: "street",
						value: street,
						start: 0,
						end: 0,
						confidence: 0.5,
						children: [],
					}

					roots.push(injected)

					return injected
				})()

			target.metadata = {
				...target.metadata,
				street_centroid: {
					lat: hit.lat,
					lon: hit.lon,
					source: hit.source,
					release: hit.release,
					...(hit.sourceSnapshotDate ? { source_snapshot_date: hit.sourceSnapshotDate } : {}),
				},
				resolution_tier: "street",
				uncertainty_m: hit.uncertaintyM,
				...(hit.matchScope === "near" ? { street_centroid_from_near: true } : {}),
				...(options?.fromFallback ? { street_centroid_from_fallback: true } : {}),
				...(streetTranscription ? { street_transcription: streetTranscription } : {}),
			}

			if (matchedCommune) {
				target.metadata = { ...target.metadata, street_locality: matchedCommune }

				for (let i = roots.length - 1; i >= 0; i--) {
					const n = roots[i]!

					if (n.tag !== "locality" || n.metadata?.["span_rescore"] !== true) continue
					const names = [n.value, (n.metadata?.["resolver_name"] as string | undefined) ?? ""]

					if (!names.some((name) => foldName(name) === foldName(matchedCommune))) {
						roots.splice(i, 1)
					}
				}
			}

			return
		}
	}
}

/**
 * Returns the base city name for a numbered urban district such as `Praha 5` or `Paris 15`.
 * Returns `null` when the locality isn't a numbered district.
 */
function numberedDistrictBase(locality: string | null | undefined): string | null {
	if (!locality) return null

	const match = /^([\p{L}][\p{L}\s'-]{1,})\s+\d{1,2}$/u.exec(locality.trim())

	return match?.[1]?.trim() || null
}

/**
 * Stamps a parsed street node with the street-tier centroid aggregated from `lookup.findStreetCentroid`
 * when exact address-point lookup, interpolation, and dedicated street-centroid tables all missed.
 *
 * Requires a postcode or locality scope so bare streets without geographic context stay unplaced.
 */
export async function applyAddressPointStreetCentroid(roots: AddressNode[], lookup: AddressPointLookup): Promise<void> {
	if (!lookup.findStreetCentroid) return

	if (resolvedUnitPostcodeNode(roots)) return

	const streetNode = firstNonEmptyOfTag(roots, "street")
	const blockTarget = streetNode ? null : blockAddressCentroidTarget(roots, { allowRegionSubregionLocality: true })
	const targetNode = streetNode ?? blockTarget?.anchor ?? null

	for (const node of walkNodes(roots)) {
		const tier = node.metadata?.["resolution_tier"]

		if (tier === "address_point" || tier === "interpolated" || tier === "intersection" || tier === "street") {
			return
		}
	}

	const postcode = firstNonEmptyOfTag(roots, "postcode")?.value.trim()

	if (!targetNode) {
		await recoverStreetCentroidFromUnresolvedLocality(roots, lookup, postcode)

		return
	}

	if (streetNode && (streetNode.placeID != null || streetNode.lat != null)) return

	const region =
		firstNonEmptyOfTag(roots, "region")?.value.trim() ?? firstNonEmptyOfTag(roots, "prefecture")?.value.trim()

	const subregion =
		firstNonEmptyOfTag(roots, "subregion")?.value.trim() ?? firstNonEmptyOfTag(roots, "municipality")?.value.trim()

	const { candidateLocalities, placeIDs } = streetNode
		? collectStreetCentroidLocalities(roots)
		: { candidateLocalities: [] as string[], placeIDs: [] as number[] }

	const hasRegionSubregion = Boolean(region && subregion)

	if (!postcode && !candidateLocalities.length && !placeIDs.length && !hasRegionSubregion) return

	const directionalUnit = streetNode
		? [...walkNodes(roots)].find((n) => n.tag === "unit" && isDirectionalUnit(n.value))
		: undefined

	const assembledStreet = streetNode ? assembleStreetValue(streetNode, directionalUnit) : blockTarget!.surface

	const street =
		streetNode && hasStreetDesignatorCountry(roots) ? stripStreetDesignatorTail(assembledStreet) : assembledStreet

	const primaryLocality = candidateLocalities[0]

	let hit = await lookup.findStreetCentroid({
		street,
		...(postcode ? { postcode } : {}),
		...(primaryLocality ? { locality: primaryLocality } : {}),
		...(region ? { region } : {}),
		...(subregion ? { subregion } : {}),
		...(placeIDs.length ? { placeIDs } : {}),
	})

	for (let i = 1; !hit && i < candidateLocalities.length; i++) {
		hit = await lookup.findStreetCentroid({
			street,
			...(postcode ? { postcode } : {}),
			locality: candidateLocalities[i]!,
		})
	}

	if (!hit && primaryLocality) {
		const baseCity = numberedDistrictBase(primaryLocality)

		if (baseCity) {
			hit = await lookup.findStreetCentroid({
				street,
				...(postcode ? { postcode } : {}),
				locality: baseCity,
			})
		}
	}

	let streetTranscription: TranscriptionCandidate | null = null

	if (!hit && streetNode && hasKatakana(street) && lookup.listStreets) {
		const searchedWithin = postcode ? `postcode:${postcode}` : `locality:${primaryLocality}`

		const areaNames = await lookup.listStreets({
			...(postcode ? { postcode } : {}),
			...(primaryLocality ? { locality: primaryLocality } : {}),
		})

		const proposals = proposeNarrowedTranscriptions({
			original: street,
			script: "Kana",
			targetScript: "Latn",
			searchedWithin,
			areaNames,
		})

		for (const proposed of proposals) {
			const candidate = await lookup.findStreetCentroid({
				street: proposed.candidate,
				...(postcode ? { postcode } : {}),
				...(primaryLocality ? { locality: primaryLocality } : {}),
			})

			if (candidate) {
				hit = candidate
				streetTranscription = proposed

				break
			}
		}
	}

	if (!hit) {
		if (!streetNode) {
			await recoverStreetCentroidFromUnresolvedLocality(roots, lookup, postcode)
		}

		return
	}

	targetNode.metadata = {
		...targetNode.metadata,
		street_centroid: {
			lat: hit.lat,
			lon: hit.lon,
			source: hit.source,
			release: hit.release,
			...(hit.sourceSnapshotDate ? { source_snapshot_date: hit.sourceSnapshotDate } : {}),
		},
		resolution_tier: "street",
		street_centroid_from_address_points: true,
		uncertainty_m: hit.uncertaintyM,
		...(streetTranscription ? { street_transcription: streetTranscription } : {}),
	}
}
