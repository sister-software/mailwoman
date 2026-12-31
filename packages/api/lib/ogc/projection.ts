// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The projection from a geocode result to `/search` matches.
 *
 *   The result's coordinate is the first match, in the collection its tier names.
 *   The places the resolver weighed for the same part of the input follow,
 *   each in the collection its placetype names.
 */

import { toS42Elements, type S42ElementMap } from "@mailwoman/codex/address/crosswalk"
import { formatAddress } from "@mailwoman/codex/address/format"
import type { ComponentDict } from "@mailwoman/codex/address/render"
import { ISO2_TO_NAME } from "@mailwoman/codex/country"
import {
	type GeocodeCandidate,
	type GeocodeResult,
	GeocodeResultKind,
	isOpenStreetMapSource,
	OPENSTREETMAP_CREDIT,
	resultKindForTier,
} from "@mailwoman/core/geocode"
import { type Ancestor, isSyntheticPostcodeID, ScoreUnmeasuredReason, sprIDFromPlaceID } from "@mailwoman/core/resolver"

import { collectionOfPlacetype, collectionOfTier, OGCCollectionID } from "#ogc/collections"
import type { OGCSearchHit } from "#ogc/engine"
import type { OGCSearchComponents } from "#ogc/schema"

/**
 * The country a record's ISO 3166-1 alpha-2 code names, read from the code table.
 *
 * `matchCountry` reads free-form address text and resolves only some two-letter codes,
 * such as `FR` but not `EE`, so a recorded code is looked up directly.
 */
function countryOfCode(code: string | null): { iso2: string; name: string } | null {
	const iso2 = code?.trim().toUpperCase()
	const name = iso2 ? ISO2_TO_NAME.get(iso2) : undefined

	return iso2 && name ? { iso2, name } : null
}

function hierarchyName(result: GeocodeResult, tag: string): string | null {
	return result.hierarchy.find((entry) => entry.tag === tag)?.name ?? null
}

/**
 * The resolved names, most specific first, with a repeated name dropped
 * and the country appended when the hierarchy doesn't name it.
 */
function hierarchyLabel(result: GeocodeResult): string {
	const names: string[] = []

	for (const { name } of result.hierarchy) {
		if (name && !names.includes(name)) {
			names.push(name)
		}
	}

	const country = countryOfCode(result.countryCode)?.name

	if (names.length && country && !names.includes(country)) {
		names.push(country)
	}

	return names.join(", ")
}

/**
 * The one-line address of a house-grade or street-grade answer, in the country's own order.
 */
function addressLabel(result: GeocodeResult, withHouseNumber: boolean): string {
	const country = countryOfCode(result.countryCode)

	const postcode = result.postcode ?? result.rooftop?.postcode ?? null
	const locality = hierarchyName(result, "locality") ?? result.locality
	const region = hierarchyName(result, "region") ?? result.region

	const components: ComponentDict = {
		...(withHouseNumber && result.house_number ? { house_number: result.house_number } : {}),
		...(result.street ? { street: result.street } : {}),
		...(result.unit && withHouseNumber ? { unit: result.unit } : {}),
		...(postcode ? { postcode } : {}),
		...(locality ? { locality } : {}),
		...(region ? { region } : {}),
		...(country ? { country: country.name } : {}),
	}

	const formatted = country ? formatAddress(components, country.iso2, { singleLine: true, withRegion: true }) : ""

	// A country with no recorded layout renders an empty string, so the parts join in the order they were read.
	return formatted || Object.values(components).join(", ")
}

/**
 * The one-line label for a venue match: the matched POI or venue name, followed by
 * its resolved hierarchy and country, with repeated names omitted.
 */
function venueLabel(result: GeocodeResult): string {
	const names: string[] = []
	const primary = result.entity?.name ?? result.venue

	if (primary) {
		names.push(primary)
	}

	for (const { name } of result.hierarchy) {
		if (name && !names.includes(name)) {
			names.push(name)
		}
	}

	const country = countryOfCode(result.entity?.country ?? result.countryCode)?.name

	if (names.length && country && !names.includes(country)) {
		names.push(country)
	}

	return names.join(", ") || result.input.trim()
}

function nonEmpty(value: string | null | undefined): string | undefined {
	const trimmed = value?.trim()

	return trimmed || undefined
}

/**
 * Structured ISO 19160-1 aligned address components extracted from a geocode result.
 *
 * Returns undefined when no structured component is present on the result,
 * so grid-code or bare-text answers omit fabricated fields.
 */
function searchComponents(result: GeocodeResult): OGCSearchComponents | undefined {
	const raw = result.components

	const houseNumber = nonEmpty(result.house_number) ?? nonEmpty(raw.house_number)
	const street = nonEmpty(result.street) ?? nonEmpty(raw.street)
	const unit = nonEmpty(result.unit) ?? nonEmpty(raw.unit)
	const buildingName = nonEmpty(raw.building_name)
	const buildingNumber = nonEmpty(raw.building_number)
	const venue = nonEmpty(result.entity?.name) ?? nonEmpty(result.venue) ?? nonEmpty(raw.venue)
	const poBox = nonEmpty(raw.po_box)
	const dependentLocality = nonEmpty(result.dependent_locality) ?? nonEmpty(raw.dependent_locality)
	const locality = nonEmpty(hierarchyName(result, "locality")) ?? nonEmpty(result.locality) ?? nonEmpty(raw.locality)
	const subregion = nonEmpty(hierarchyName(result, "subregion")) ?? nonEmpty(raw.subregion)
	const region = nonEmpty(hierarchyName(result, "region")) ?? nonEmpty(result.region) ?? nonEmpty(raw.region)
	const postcode = nonEmpty(result.postcode) ?? nonEmpty(result.rooftop?.postcode) ?? nonEmpty(raw.postcode)
	const countryCode = countryOfCode(result.countryCode ?? result.entity?.country ?? null)?.iso2

	const components: OGCSearchComponents = {
		...(houseNumber ? { house_number: houseNumber } : {}),
		...(street ? { street } : {}),
		...(unit ? { unit } : {}),
		...(buildingName ? { building_name: buildingName } : {}),
		...(buildingNumber ? { building_number: buildingNumber } : {}),
		...(venue ? { venue } : {}),
		...(poBox ? { po_box: poBox } : {}),
		...(dependentLocality ? { dependent_locality: dependentLocality } : {}),
		...(locality ? { locality } : {}),
		...(subregion ? { subregion } : {}),
		...(region ? { region } : {}),
		...(postcode ? { postcode } : {}),
		...(countryCode ? { country_code: countryCode } : {}),
	}

	return Object.keys(components).length ? components : undefined
}

/**
 * Options accepted by {@linkcode toISO19160Part4Elements}.
 *
 * @public
 */
export interface OGCISO19160Part4Options {
	/**
	 * ISO 3166-1 alpha-2 country code overriding `components.country_code`
	 * when selecting per-country UPU S42 crosswalk rules.
	 */
	readonly country?: string | null
}

/**
 * Translates structured ISO 19160-1 {@link OGCSearchComponents} into ISO 19160-4 / UPU
 * S42 `U40.*` delivery-point elements via `@mailwoman/codex/address/crosswalk`.
 *
 * Maps `country_code` to `U40.41.00.00` (`country code`) without fabricating a country name.
 * Returns `undefined` when no element is populated.
 *
 * @public
 */
export function toISO19160Part4Elements(
	components: OGCSearchComponents,
	options?: OGCISO19160Part4Options
): S42ElementMap | undefined {
	const country = nonEmpty(options?.country) ?? nonEmpty(components.country_code) ?? null
	const mapped: S42ElementMap = toS42Elements(components, { country })
	const countryCode = nonEmpty(components.country_code)?.toUpperCase()

	if (countryCode) {
		mapped["U40.41.00.00"] = countryCode
	}

	return Object.keys(mapped).length ? mapped : undefined
}

/**
 * Optional projection flags accepted by {@linkcode geocodeSearchHits}.
 *
 * @public
 */
export interface OGCGeocodeSearchHitsOptions {
	/**
	 * Include ISO 19160-4 / UPU S42 `U40.*` elements on projected hits that hold structured components.
	 *
	 * @defaultValue `false`
	 */
	readonly includeISO19160Part4?: boolean
}

/**
 * The candidate the answer's coordinate came from, when the coordinate is a gazetteer place's.
 */
function answeringCandidate(result: GeocodeResult): GeocodeCandidate | null {
	if (result.resolution_tier !== "admin" && result.resolution_tier !== "postcode") return null

	return result.candidates.find((candidate) => candidate.lat === result.lat && candidate.lon === result.lon) ?? null
}

function scoreOf(candidate: GeocodeCandidate | null): Pick<OGCSearchHit, "score" | "scoreUnmeasured"> {
	if (candidate && typeof candidate.score === "number") return { score: candidate.score }

	return { score: null, scoreUnmeasured: candidate?.scoreUnmeasured ?? ScoreUnmeasuredReason.Unrecorded }
}

/**
 * Reads a gazetteer place's ancestors by WOF id, nearest first, as `ResolverBackend.ancestors` does.
 */
export type AncestorsOf = (wofID: number) => readonly Ancestor[]

/**
 * The fields of a gazetteer place its label reads.
 */
export type LabeledPlace = Pick<GeocodeCandidate, "name" | "placeID" | "countryCode">

/**
 * A gazetteer place's label: its name, the ancestors the gazetteer records between it
 * and its country, most specific first, and the country.
 *
 * `/search` labels its place matches with it, and `/collections/{collectionId}/items` its features.
 * A name repeated by an ancestor appears once.
 *
 * Without a WOF place ID or a recorded ancestry the label is the name and the country.
 */
export function placeLabel(candidate: LabeledPlace, ancestorsOf: AncestorsOf | undefined): string {
	const names = [candidate.name]
	const sprID = sprIDFromPlaceID(candidate.placeID)

	if (ancestorsOf && sprID != null && !isSyntheticPostcodeID(sprID)) {
		for (const ancestor of ancestorsOf(sprID)) {
			if (
				ancestor.placetype !== "country" &&
				ancestor.isPrimary !== false &&
				ancestor.name &&
				!names.includes(ancestor.name)
			) {
				names.push(ancestor.name)
			}
		}
	}

	const country = countryOfCode(candidate.countryCode)?.name

	if (country && !names.includes(country)) {
		names.push(country)
	}

	return names.join(", ")
}

/**
 * The gazetteer identity of a place match, so two places that share a label stay apart.
 */
function placeIdentity(candidate: GeocodeCandidate): Pick<OGCSearchHit, "placeID" | "placetype"> {
	return { ...(candidate.placeID ? { placeID: candidate.placeID } : {}), placetype: candidate.placetype }
}

/**
 * The coordinate provenance, license, and attribution of a house-grade or street-grade answer.
 */
function hitProvenance(
	result: GeocodeResult
): Pick<OGCSearchHit, "source" | "sourceSnapshotDate" | "license" | "attribution"> {
	const source = result.coordinate_source?.source ?? undefined
	const sourceSnapshotDate = result.coordinate_source?.source_snapshot_date ?? undefined

	const authoritative =
		result.authoritative && (result.authoritative.status === "matched" || result.authoritative.status === "ambiguous")
			? result.authoritative
			: null

	let license = authoritative?.license ?? undefined
	let attribution = authoritative?.attribution ?? undefined

	if (!license && isOpenStreetMapSource(source)) {
		license = "ODbL-1.0"
		attribution ??= OPENSTREETMAP_CREDIT
	}

	return {
		...(source ? { source } : {}),
		...(sourceSnapshotDate ? { sourceSnapshotDate } : {}),
		...(license ? { license } : {}),
		...(attribution ? { attribution } : {}),
	}
}

/**
 * The `/search` matches for one geocode result, best first.
 *
 * The answer's own coordinate comes first.
 * Its score is the resolver's score for the gazetteer place it came from.
 *
 * An answer placed by an address point, an interpolation or a street centroid
 * has no measured score, so its score is null.
 *
 * The places the resolver weighed for the same span as its first candidate follow, each with its own score.
 * The result lists at most 10 places for a span, so a call reads at most 10 ancestries.
 *
 * @param ancestorsOf The gazetteer's ancestry reader.
 * The label of each place lists the region and county it returns.
 * Absent, a place's label is its name and its country.
 * @returns An empty array when the result has no coordinate.
 */
export function geocodeSearchHits(
	result: GeocodeResult,
	ancestorsOf?: AncestorsOf,
	options?: OGCGeocodeSearchHitsOptions
): OGCSearchHit[] {
	const hits: OGCSearchHit[] = []
	const answering = answeringCandidate(result)
	const collectionID = collectionOfTier(result.resolution_tier)

	if (result.lat != null && result.lon != null && collectionID) {
		const houseGrade = collectionID === OGCCollectionID.Addresses
		const components = searchComponents(result)

		const iso19160Part4 =
			options?.includeISO19160Part4 && components
				? toISO19160Part4Elements(components, { country: result.countryCode ?? result.entity?.country ?? null })
				: undefined

		const kind = result.kind ?? resultKindForTier(result.resolution_tier)

		if (houseGrade || collectionID === OGCCollectionID.Streets) {
			const sourceRecordID = houseGrade ? result.rooftop?.sourceRecordID : undefined

			const externalIDs =
				houseGrade && result.rooftop?.externalIDs && Object.keys(result.rooftop.externalIDs).length
					? result.rooftop.externalIDs
					: undefined

			const placement = houseGrade ? (result.placement ?? result.rooftop?.placement) : undefined
			const positions = houseGrade && result.positions?.length ? result.positions : undefined

			hits.push({
				collectionID,
				kind,
				lon: result.lon,
				lat: result.lat,
				displayName: addressLabel(result, houseGrade),
				...scoreOf(answering),
				...(sourceRecordID ? { sourceRecordID } : {}),
				...(externalIDs ? { externalIDs } : {}),
				...(placement ? { placement } : {}),
				...(positions ? { positions } : {}),
				...(components ? { components } : {}),
				...(iso19160Part4 ? { iso19160Part4 } : {}),
				...hitProvenance(result),
			})
		} else if (collectionID === OGCCollectionID.Venues) {
			hits.push({
				collectionID,
				kind,
				lon: result.lon,
				lat: result.lat,
				displayName: venueLabel(result),
				...scoreOf(answering),
				...(components ? { components } : {}),
				...(iso19160Part4 ? { iso19160Part4 } : {}),
				...hitProvenance(result),
			})
		} else {
			hits.push({
				collectionID,
				kind,
				lon: result.lon,
				lat: result.lat,
				...(typeof result.altitude_m === "number" ? { altitudeM: result.altitude_m } : {}),
				...(result.altitude_bounds_m != null ? { altitudeBoundsM: result.altitude_bounds_m } : {}),
				displayName: answering ? placeLabel(answering, ancestorsOf) : hierarchyLabel(result) || result.input.trim(),
				...scoreOf(answering),
				...(answering ? placeIdentity(answering) : {}),
				...(components ? { components } : {}),
				...(iso19160Part4 ? { iso19160Part4 } : {}),
			})
		}
	}

	const [first] = result.candidates

	if (!first) return hits

	// A place appears once, so the answer's own place and a place listed twice are skipped.
	// Two places at one coordinate stay two matches, because the place ID tells them apart.
	const seen = new Set<string>()
	const placeKey = (candidate: GeocodeCandidate) => candidate.placeID ?? `${candidate.lon},${candidate.lat}`

	if (answering) {
		seen.add(placeKey(answering))
	}

	for (const candidate of result.candidates) {
		if (candidate.tag !== first.tag || candidate.value !== first.value) continue

		const key = placeKey(candidate)

		if (seen.has(key)) continue

		seen.add(key)

		hits.push({
			collectionID: collectionOfPlacetype(candidate.placetype),
			kind: GeocodeResultKind.Address,
			lon: candidate.lon,
			lat: candidate.lat,
			displayName: placeLabel(candidate, ancestorsOf),
			...scoreOf(candidate),
			...placeIdentity(candidate),
		})
	}

	return hits
}
