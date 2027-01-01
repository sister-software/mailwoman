// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * OpenStreetMap keyed address-layer consumer over enriched `kind=address` and `kind=road` staging rows.
 *
 * Writes `lookup.db` and `detail.db` with global nearest-highway street recovery.
 * Tags recovered rows as `openstreetmap:<cc>#recovered` and writes `wof_ids` into `key_place`.
 */

import { readFileSize } from "@mailwoman/platform-node/fs/readers/stat"
import { type AddressSourceTerms, buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressNameForm, type AddressRecord, collectAddressNames } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { basename, dirname, resolvePath, type PathBuilderLike } from "path-ts"

import { OSM_LICENSE } from "#license"
import { assertExtractProvenance, type ExtractProvenance } from "#sdk/extract/receipt"
import { StreetRecoveryIndex } from "#sdk/street/recovery"
import { osmAddressPointLayerManifest, rooftopTransformations } from "#tools/layer-manifest"
import type { StagingAddressRow, StagingRoadRow } from "#tools/staging/types"
import { streetNameForms } from "#tools/street-names"

/**
 * Default search radius in kilometers for street recovery from the nearest highway
 * with a name (30 m, matching the France rooftop build).
 */
export const DEFAULT_STAGING_RECOVERY_RADIUS_KM = 0.03

const DENSIFY_KM = 0.02

/**
 * Options for {@link writeStagingAddressPointsDatabase}.
 */
export interface BuildStagingAddressPointsOptions {
	/**
	 * Lowercase ISO 3166-1 alpha-2 country code.
	 */
	country: string
	/**
	 * Filename slug.
	 * Defaults to `country`.
	 */
	slug?: string
	addresses: AsyncIterable<StagingAddressRow>
	/**
	 * Optional `kind=road` stream used for street recovery when `recover` is enabled.
	 */
	roads?: AsyncIterable<StagingRoadRow>
	/**
	 * Recover missing `addr:street` from the nearest road with a name within `recoverRadiusKm`.
	 *
	 * @defaultValue `true`
	 */
	recover?: boolean
	/**
	 * Search radius in kilometers for street recovery from roads with a name within `recoverRadiusKm`.
	 *
	 * @defaultValue {@link DEFAULT_STAGING_RECOVERY_RADIUS_KM} (0.03 km / 30 m)
	 */
	recoverRadiusKm?: number
	release: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	provenance: ExtractProvenance
	/**
	 * Upstream staging transformations prepended ahead of the consumer's steps.
	 */
	upstreamTransformations?: readonly string[]
	/**
	 * Output directory (writing `<output>/lookup.db` + `<output>/detail.db`) or direct `lookup.db` path.
	 */
	output: PathBuilderLike
	signal?: AbortSignal
	log?: (line: string) => void
}

/**
 * Measured counts written by {@link writeStagingAddressPointsDatabase}.
 */
export interface StagingAddressBuildCounts {
	country: string
	total: number
	written: number
	recovered: number
	interpolations: number
	bilingual: number
	noStreet: number
	badCoord: number
	wofLinks: number
	coverageCells: number
	bytes: number
	lookupPath: string
	detailPath: string
}

function addDensifiedSegment(
	index: StreetRecoveryIndex,
	name: string,
	lat1: number,
	lon1: number,
	lat2: number,
	lon2: number
): void {
	index.add(name, lon1, lat1)

	const km = haversine(lat1, lon1, lat2, lon2)
	const steps = Math.floor(km / DENSIFY_KM)

	for (let step = 1; step < steps; step++) {
		const t = step / steps

		index.add(name, lon1 + (lon2 - lon1) * t, lat1 + (lat2 - lat1) * t)
	}
}

/**
 * Builds a {@link StreetRecoveryIndex} from `kind=road` staging rows by densifying each
 * road way's `start -> mid -> end` polyline every ~20 m when it has a street name.
 */
export async function buildStreetRecoveryIndexFromRoads(
	roads: AsyncIterable<StagingRoadRow>
): Promise<StreetRecoveryIndex> {
	const index = new StreetRecoveryIndex()

	for await (const road of roads) {
		const name = road.name?.trim()

		if (!name) continue

		if (
			!Number.isFinite(road.startLat) ||
			!Number.isFinite(road.startLon) ||
			!Number.isFinite(road.midLat) ||
			!Number.isFinite(road.midLon) ||
			!Number.isFinite(road.endLat) ||
			!Number.isFinite(road.endLon)
		) {
			continue
		}

		addDensifiedSegment(index, name, road.startLat, road.startLon, road.midLat, road.midLon)
		addDensifiedSegment(index, name, road.midLat, road.midLon, road.endLat, road.endLon)
		index.add(name, road.endLon, road.endLat)
	}

	return index
}

function mergeTransformations(upstream: readonly string[] | undefined, local: readonly string[]): string[] {
	const seen = new Set<string>()
	const merged: string[] = []

	for (const step of [...(upstream ?? []), ...local]) {
		const trimmed = step.trim()

		if (!trimmed || seen.has(trimmed)) continue

		seen.add(trimmed)
		merged.push(trimmed)
	}

	return merged
}

function resolveStagingOutputPaths(output: PathBuilderLike): { lookupPath: string; detailPath: string } {
	const resolved = resolvePath(output)

	if (basename(resolved) === "lookup.db") {
		return { lookupPath: resolved, detailPath: resolvePath(dirname(resolved), "detail.db") }
	}

	return {
		lookupPath: resolvePath(resolved, "lookup.db"),
		detailPath: resolvePath(resolved, "detail.db"),
	}
}

/**
 * Builds and seals one country's keyed OpenStreetMap address layer from enriched staging rows.
 */
export async function writeStagingAddressPointsDatabase(
	options: BuildStagingAddressPointsOptions
): Promise<StagingAddressBuildCounts> {
	const log = options.log ?? (() => {})
	const country = options.country.trim().toLowerCase()
	const countryUpper = country.toUpperCase()
	const slug = options.slug?.trim().toLowerCase() || country
	const recover = options.recover ?? true
	const recoverRadiusKm = options.recoverRadiusKm ?? DEFAULT_STAGING_RECOVERY_RADIUS_KM
	const locale = streetLocaleForCountry(country)
	const { lookupPath, detailPath } = resolveStagingOutputPaths(options.output)

	const localSteps = [
		...rooftopTransformations({ recover, recoverRadiusKm }),
		"preserve pre-assigned wof_ids in key_place",
		"compute res-6 layer_coverage from kept address rows",
	]

	const transformations = mergeTransformations(options.upstreamTransformations, localSteps)

	assertExtractProvenance(options.provenance, `osm-address-points-${country}-${slug}`)

	const fullManifest = osmAddressPointLayerManifest({
		country,
		slug,
		release: options.release,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		provenance: options.provenance,
		transformations,
	})

	const { schemaVersion: _sv, spineKeys: _sk, sourceRecords: _sr, ...layerManifest } = fullManifest
	const source = `openstreetmap:${country}`
	const recoverSource = `${source}#recovered`
	const recoveryIndex = recover && options.roads ? await buildStreetRecoveryIndexFromRoads(options.roads) : null

	if (recoveryIndex) {
		log(
			`${country}: recovery index holds ${recoveryIndex.size.toLocaleString()} road vertices ` +
				`(radius ${Math.round(recoverRadiusKm * 1000)} m)`
		)
	}

	const counts: StagingAddressBuildCounts = {
		country: countryUpper,
		total: 0,
		written: 0,
		recovered: 0,
		interpolations: 0,
		bilingual: 0,
		noStreet: 0,
		badCoord: 0,
		wofLinks: 0,
		coverageCells: 0,
		bytes: 0,
		lookupPath,
		detailPath,
	}

	async function* streamStagingRecords(): AsyncGenerator<AddressRecord> {
		for await (const rec of options.addresses) {
			options.signal?.throwIfAborted()

			counts.total++

			if (!Number.isFinite(rec.lat) || !Number.isFinite(rec.lon)) {
				counts.badCoord++

				continue
			}

			if (rec.interpolation) {
				counts.interpolations++
			}

			const rawNumber = rec.housenumber?.trim() ?? ""
			const number = rawNumber ? normalizeHouseNumberForKey(rawNumber, locale) : ""

			if (!number) continue

			let street = rec.street?.trim() || null
			let rowSource = source
			let recoveredStreet = false

			if (!street && recoveryIndex) {
				const hit = recoveryIndex.nearest(rec.lon, rec.lat, recoverRadiusKm)

				if (hit) {
					street = hit.name
					rowSource = recoverSource
					recoveredStreet = true
				}
			}

			const streetNorms = street
				? [
						...new Set(
							streetNameForms(street)
								.map((form) => normalizeStreetForKeyLocale(form, streetLocaleForSurface(form, locale)))
								.filter((norm) => norm.length > 0)
						),
					]
				: []

			if (!street || !streetNorms.length) {
				counts.noStreet++

				continue
			}

			if (recoveredStreet) {
				counts.recovered++
			}

			const names = collectAddressNames()

			names.add("dependent_locality", AddressNameForm.Written, rec.suburb)
			names.add("dependent_locality", AddressNameForm.Written, rec.subdistrict)
			names.add("locality", AddressNameForm.Written, rec.city)
			names.add("subregion", AddressNameForm.Written, rec.district)
			names.add("region", AddressNameForm.Written, rec.province)
			names.add("region", AddressNameForm.Written, rec.state)

			const unit = rec.unit?.trim() || null
			const postcode = rec.postcode?.trim() || null
			const baseRecordID = `${rec.elementType}/${rec.elementID}`
			const placement = rec.isBuilding ? "rooftop" : null

			for (let i = 0; i < streetNorms.length; i++) {
				const streetKey = streetNorms[i]!

				counts.wofLinks += rec.wofIDs.length

				yield {
					source: rowSource,
					sourceRecordID: streetNorms.length > 1 ? `${baseRecordID}#${i}` : baseRecordID,
					country: countryUpper,
					subdivision: null,
					number,
					unit,
					streetRaw: street,
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode,
					names: names.names,
					placeIDs: rec.wofIDs,
					adminCode: null,
					lat: rec.lat,
					lon: rec.lon,
					placement,
					authority: "OpenStreetMap contributors",
				}
			}

			if (streetNorms.length > 1) {
				counts.bilingual++
			}

			counts.written++
		}
	}

	const sources = new Map<string, AddressSourceTerms>([
		[source, { license: OSM_LICENSE, authority: "OpenStreetMap contributors" }],
		[recoverSource, { license: OSM_LICENSE, authority: "OpenStreetMap contributors" }],
	])

	const summary = await buildAddressLayer({
		records: streamStagingRecords(),
		sources,
		manifest: layerManifest,
		lookupPath,
		detailPath,
	})

	counts.coverageCells = summary.coverage.size
	counts.bytes = (await readFileSize(lookupPath)) + (await readFileSize(detailPath))

	return counts
}
