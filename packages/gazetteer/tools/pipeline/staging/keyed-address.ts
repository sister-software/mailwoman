// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds keyed OpenStreetMap address-point layers from WOF-enriched `kind=address` Parquet.
 *
 *   Each country writes `<cc>/lookup.db`, `<cc>/detail.db`, and `<cc>/manifest.json`.
 *
 *   Pre-assigned Who's On First `wof_ids` populate `key_place` beside `key_postcode`,
 *   `key_locality`, `key_subregion`, and `key_region`.
 *   Node, Earth, and `R2AddressPointReader` then share one `AddressKeyPointLookup` reader.
 */

import { makeDirectories, writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import type { DuckDBLimits } from "@mailwoman/corpus/parquet/duckdb"
import { OSM_LICENSE } from "@mailwoman/osm/license"
import { osmAddressPointLayerManifest, rooftopTransformations } from "@mailwoman/osm/tools/layer-manifest"
import {
	buildStreetRecoveryIndexFromRoads,
	DEFAULT_STAGING_RECOVERY_RADIUS_KM,
} from "@mailwoman/osm/tools/staging/address"
import {
	extractProvenanceFromStagingManifest,
	readStagingManifest,
	stagingReleaseTag,
} from "@mailwoman/osm/tools/staging/manifest"
import { type StagingAddressRow, StagingKind } from "@mailwoman/osm/tools/staging/types"
import { streetNameForms } from "@mailwoman/osm/tools/street-names"
import {
	ADDRESS_LAYER_STACK_LIMIT,
	type AddressLayerBuildSummary,
	type AddressSourceTerms,
	buildAddressLayer,
} from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import {
	type AddressLayerCountryManifest,
	describeAddressLayerFile,
} from "@mailwoman/resolver-wof-sqlite/address/keys/layout"
import { AddressNameForm, type AddressRecord, collectAddressNames } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { UNKNOWN_COUNTRY_PARTITION } from "#tools/pipeline/staging/manifest"
import { discoverStagingPartitions, streamStagingAddresses, streamStagingRoads } from "#tools/pipeline/staging/parquet"

/**
 * Whole-country split ceiling recorded in single-file OpenStreetMap country manifests.
 */
const WHOLE_COUNTRY_SPLIT_ROWS = 100_000_000

/**
 * Counters recorded while adapting enriched `kind=address` staging rows into `AddressRecord`s.
 */
export interface StagingAddressRecordAdapterCounts {
	total: number
	emitted: number
	recovered: number
	bilingual: number
	noNumber: number
	noStreet: number
	badCoord: number
}

/**
 * Adapts enriched OpenStreetMap `kind=address` staging rows into {@link AddressRecord}s
 * for {@link buildAddressLayer}, preserving pre-assigned `wof_ids` in `placeIDs`.
 */
export async function* stagingAddressesToRecords(options: {
	country: string
	addresses: AsyncIterable<StagingAddressRow>
	recoveryIndex?: { nearest(lon: number, lat: number, maxKm: number): { name: string; km: number } | null } | null
	recoverRadiusKm?: number
	counts?: StagingAddressRecordAdapterCounts
	signal?: AbortSignal
}): AsyncGenerator<AddressRecord> {
	const cc = options.country.trim().toLowerCase()
	const countryUpper = cc.toUpperCase()
	const locale = streetLocaleForCountry(cc)
	const source = `openstreetmap:${cc}`
	const recoverSource = `${source}#recovered`
	const recoverRadiusKm = options.recoverRadiusKm ?? DEFAULT_STAGING_RECOVERY_RADIUS_KM
	const counts = options.counts

	for await (const rec of options.addresses) {
		options.signal?.throwIfAborted()

		if (counts) {
			counts.total++
		}

		if (!Number.isFinite(rec.lat) || !Number.isFinite(rec.lon)) {
			if (counts) {
				counts.badCoord++
			}

			continue
		}

		const rawNumber = rec.housenumber?.trim() ?? ""
		const number = rawNumber ? normalizeHouseNumberForKey(rawNumber, locale) : ""

		if (!number) {
			if (counts) {
				counts.noNumber++
			}

			continue
		}

		let street = rec.street?.trim() || null
		let usedPlaceAsStreet = false
		let rowSource = source
		let recovered = false

		// In OpenStreetMap rural addressing, `addr:place` acts as the street stand-in when `addr:street` is absent.
		if (!street && rec.place?.trim()) {
			street = rec.place.trim()
			usedPlaceAsStreet = true
		}

		if (!street && options.recoveryIndex) {
			const nearest = options.recoveryIndex.nearest(rec.lon, rec.lat, recoverRadiusKm)

			if (nearest) {
				street = nearest.name.trim() || null

				if (street) {
					rowSource = recoverSource
					recovered = true
				}
			}
		}

		if (!street) {
			if (counts) {
				counts.noStreet++
			}

			continue
		}

		const streetKeys = [
			...new Set(
				streetNameForms(street)
					.map((form) => normalizeStreetForKeyLocale(form, streetLocaleForSurface(form, locale)))
					.filter((norm) => norm.length > 0)
			),
		]

		if (!streetKeys.length) {
			if (counts) {
				counts.noStreet++
			}

			continue
		}

		if (recovered && counts) {
			counts.recovered++
		}

		if (streetKeys.length > 1 && counts) {
			counts.bilingual++
		}

		const names = collectAddressNames()

		names.add("dependent_locality", AddressNameForm.Written, rec.suburb)
		names.add("dependent_locality", AddressNameForm.Written, rec.subdistrict)
		names.add("locality", AddressNameForm.Written, rec.city)

		if (!usedPlaceAsStreet) {
			names.add("locality", AddressNameForm.Written, rec.place)
		}

		names.add("subregion", AddressNameForm.Written, rec.district)
		names.add("region", AddressNameForm.Written, rec.province)
		names.add("region", AddressNameForm.Written, rec.state)

		const unit = rec.unit?.trim() || null
		const postcode = rec.postcode?.trim() || null
		const baseRecordID = `${rec.elementType}/${rec.elementID}`
		const placement = rec.isBuilding ? "rooftop" : null

		for (let i = 0; i < streetKeys.length; i++) {
			const streetKey = streetKeys[i]!

			if (counts) {
				counts.emitted++
			}

			yield {
				source: rowSource,
				sourceRecordID: streetKeys.length > 1 ? `${baseRecordID}#${i}` : baseRecordID,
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
				authority: null,
			}
		}
	}
}

/**
 * Options for {@link buildKeyedOSMAddressLayersFromStaging}.
 */
export interface BuildKeyedOSMAddressLayersOptions {
	stagingDir: PathBuilderLike
	outDir: PathBuilderLike
	countries?: readonly string[]
	/**
	 * Recover missing `addr:street` from the nearest road with a street name in `kind=road` partitions.
	 *
	 * @defaultValue `false`
	 */
	recover?: boolean
	recoverRadiusKm?: number
	sourceURL?: string
	release?: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	stagingDirectory?: PathBuilderLike
	sortThreads?: number
	duckdb?: DuckDBLimits
	signal?: AbortSignal
	log?: (line: string) => void
}

/**
 * Per-country build summary returned by {@link buildKeyedOSMAddressLayersFromStaging}.
 */
export interface KeyedOSMAddressLayerCountryResult {
	country: string
	manifestPath: string
	lookupPath: string
	detailPath: string
	lookupBytes: number
	detailBytes: number
	adapter: StagingAddressRecordAdapterCounts
	summary: Omit<AddressLayerBuildSummary, "coverage"> & { coverageCells: number }
	wallClockMS: number
}

/**
 * Aggregate build summary returned by {@link buildKeyedOSMAddressLayersFromStaging}.
 */
export interface BuildKeyedOSMAddressLayersResult {
	outDir: string
	release: string
	countries: KeyedOSMAddressLayerCountryResult[]
	totalRecords: number
	totalLookupBytes: number
	totalDetailBytes: number
	wallClockMS: number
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

/**
 * Builds one keyed OpenStreetMap address-point layer (`<cc>/lookup.db`, `<cc>/detail.db`,
 * and `<cc>/manifest.json`) per discovered country under `stagingDir`.
 */
export async function buildKeyedOSMAddressLayersFromStaging(
	options: BuildKeyedOSMAddressLayersOptions
): Promise<BuildKeyedOSMAddressLayersResult> {
	const startedAt = Date.now()
	const log = options.log ?? (() => {})
	const stagingManifest = await readStagingManifest(options.stagingDir)
	const addressPartitions = await discoverStagingPartitions(options.stagingDir, StagingKind.Address, options.countries)
	const recover = options.recover ?? false
	const recoverRadiusKm = options.recoverRadiusKm ?? DEFAULT_STAGING_RECOVERY_RADIUS_KM

	const roadPartitions = recover
		? await discoverStagingPartitions(options.stagingDir, StagingKind.Road, options.countries)
		: []

	const roadsByCountry = new Map(roadPartitions.map((partition) => [partition.country, partition.files]))

	const eligible = addressPartitions.filter(
		(partition) => partition.country !== UNKNOWN_COUNTRY_PARTITION && partition.country.length === 2
	)

	if (!eligible.length) {
		throw new Error(
			`buildKeyedOSMAddressLayersFromStaging: no country address partitions found under ${String(options.stagingDir)}`
		)
	}

	const provenance = extractProvenanceFromStagingManifest(stagingManifest, {
		sourceURL: options.sourceURL,
		context: "osm-address-layer staging build",
	})

	const release = stagingReleaseTag(stagingManifest, options.release)
	const outRoot = PathBuilder.from(options.outDir)

	await makeDirectories(outRoot)

	const results: KeyedOSMAddressLayerCountryResult[] = []

	for (const partition of eligible) {
		options.signal?.throwIfAborted()

		const countryStart = Date.now()
		const cc = partition.country
		const countryUpper = cc.toUpperCase()
		const roadFiles = roadsByCountry.get(cc) ?? []

		const recoveryIndex =
			recover && roadFiles.length
				? await buildStreetRecoveryIndexFromRoads(streamStagingRoads(roadFiles, options.duckdb))
				: null

		if (recoveryIndex) {
			log(
				`${cc}: road recovery index holds ${recoveryIndex.size.toLocaleString()} vertices ` +
					`(radius ${Math.round(recoverRadiusKm * 1000)} m)`
			)
		}

		const localSteps = [
			...rooftopTransformations({ recover: Boolean(recoveryIndex), recoverRadiusKm }),
			"write keyed lookup.db (key_postcode, key_locality, key_place, key_subregion, key_region) and detail.db",
		]

		const fullManifest = osmAddressPointLayerManifest({
			country: cc,
			slug: cc,
			release,
			createdAt: options.createdAt,
			buildSHA: options.buildSHA,
			buildCmd: options.buildCmd,
			provenance,
			transformations: mergeTransformations(stagingManifest.transforms, localSteps),
		})

		const { schemaVersion: _sv, spineKeys: _sk, sourceRecords: _sr, ...layerManifest } = fullManifest
		const countryDir = outRoot(cc)
		const lookupPath = countryDir("lookup.db")
		const detailPath = countryDir("detail.db")
		const manifestPath = countryDir("manifest.json")

		const adapterCounts: StagingAddressRecordAdapterCounts = {
			total: 0,
			emitted: 0,
			recovered: 0,
			bilingual: 0,
			noNumber: 0,
			noStreet: 0,
			badCoord: 0,
		}

		const sources = new Map<string, AddressSourceTerms>([
			[`openstreetmap:${cc}`, { license: OSM_LICENSE, authority: "OpenStreetMap contributors" }],
			[`openstreetmap:${cc}#recovered`, { license: OSM_LICENSE, authority: "OpenStreetMap contributors" }],
		])

		log(`${cc}: building keyed lookup.db + detail.db from ${partition.files.length} Parquet file(s)...`)

		const summary = await buildAddressLayer({
			records: stagingAddressesToRecords({
				country: cc,
				addresses: streamStagingAddresses(partition.files, options.duckdb),
				recoveryIndex,
				recoverRadiusKm,
				counts: adapterCounts,
				signal: options.signal,
			}),
			sources,
			manifest: layerManifest,
			lookupPath,
			detailPath,
			...(options.stagingDirectory ? { stagingDirectory: options.stagingDirectory } : {}),
			sortThreads: options.sortThreads ?? 8,
			onProgress: (count) => {
				log(`${cc}: staged ${count.toLocaleString()} records (${((Date.now() - countryStart) / 1000).toFixed(1)}s)`)
			},
		})

		const [lookupFile, detailFile] = await Promise.all([
			describeAddressLayerFile(outRoot, lookupPath),
			describeAddressLayerFile(outRoot, detailPath),
		])

		const countryManifest: AddressLayerCountryManifest = {
			country: countryUpper,
			version: release,
			splitRows: WHOLE_COUNTRY_SPLIT_ROWS,
			stackLimit: ADDRESS_LAYER_STACK_LIMIT,
			regions: [
				{
					region: cc,
					subdivision: null,
					records: summary.records,
					lookup: lookupFile,
					detail: detailFile,
					...(Object.keys(summary.refused).length ? { refused: summary.refused } : {}),
				},
			],
		}

		await writeLocalJSONFile(countryManifest, manifestPath)

		const wallClockMS = Date.now() - countryStart
		const { coverage, ...restSummary } = summary

		log(
			`${cc}: done in ${(wallClockMS / 1000).toFixed(1)}s — ${summary.records.toLocaleString()} records, ` +
				`forms/addr=${summary.localityFormsPerRecord.toFixed(2)}, ` +
				`key_place=${summary.keys.key_place.toLocaleString()}, ` +
				`lookup=${(lookupFile.bytes / 1e6).toFixed(1)} MB, detail=${(detailFile.bytes / 1e6).toFixed(1)} MB`
		)

		results.push({
			country: countryUpper,
			manifestPath: manifestPath.toString(),
			lookupPath: lookupPath.toString(),
			detailPath: detailPath.toString(),
			lookupBytes: lookupFile.bytes,
			detailBytes: detailFile.bytes,
			adapter: adapterCounts,
			summary: { ...restSummary, coverageCells: coverage.size },
			wallClockMS,
		})
	}

	return {
		outDir: outRoot.toString(),
		release,
		countries: results,
		totalRecords: results.reduce((sum, item) => sum + item.summary.records, 0),
		totalLookupBytes: results.reduce((sum, item) => sum + item.lookupBytes, 0),
		totalDetailBytes: results.reduce((sum, item) => sum + item.detailBytes, 0),
		wallClockMS: Date.now() - startedAt,
	}
}
