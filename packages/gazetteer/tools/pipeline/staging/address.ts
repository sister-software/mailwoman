// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * DuckDB driver building per-country OpenStreetMap address-point databases (`address-points-<cc>-<cc>.db`)
 * from enriched `kind=address` and `kind=road` Parquet staging partitions.
 */

import { makeDirectories } from "@mailwoman/core/fs/writers"
import type { DuckDBLimits } from "@mailwoman/corpus/parquet/duckdb"
import {
	DEFAULT_STAGING_RECOVERY_RADIUS_KM,
	type StagingAddressBuildCounts,
	writeStagingAddressPointsDatabase,
} from "@mailwoman/osm/tools/staging/address"
import {
	extractProvenanceFromStagingManifest,
	readStagingManifest,
	stagingReleaseTag,
} from "@mailwoman/osm/tools/staging/manifest"
import { StagingKind } from "@mailwoman/osm/tools/staging/types"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { UNKNOWN_COUNTRY_PARTITION } from "#tools/pipeline/staging/manifest"
import { discoverStagingPartitions, streamStagingAddresses, streamStagingRoads } from "#tools/pipeline/staging/parquet"

/**
 * Options for {@link buildAddressPointsFromStaging}.
 */
export interface BuildAddressPointsFromStagingOptions {
	stagingDir: PathBuilderLike
	outDir: PathBuilderLike
	countries?: readonly string[]
	recover?: boolean
	recoverRadiusKm?: number
	sourceURL?: string
	release?: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	duckdb?: DuckDBLimits
	signal?: AbortSignal
	log?: (line: string) => void
}

/**
 * Per-country output summary returned by {@link buildAddressPointsFromStaging}.
 */
export interface CountryAddressBuildResult extends StagingAddressBuildCounts {
	out: string
	wallClockMS: number
}

/**
 * Aggregate result of {@link buildAddressPointsFromStaging}.
 */
export interface BuildAddressPointsFromStagingResult {
	outDir: string
	countries: CountryAddressBuildResult[]
	totalWritten: number
	totalRecovered: number
	totalInterpolations: number
	totalBytes: number
	wallClockMS: number
}

/**
 * Builds one sealed `address-points-<cc>-<cc>.db` per discovered country under `stagingDir`.
 */
export async function buildAddressPointsFromStaging(
	options: BuildAddressPointsFromStagingOptions
): Promise<BuildAddressPointsFromStagingResult> {
	const startedAt = Date.now()
	const stagingManifest = await readStagingManifest(options.stagingDir)
	const addressPartitions = await discoverStagingPartitions(options.stagingDir, StagingKind.Address, options.countries)
	const roadPartitions = await discoverStagingPartitions(options.stagingDir, StagingKind.Road, options.countries)
	const roadsByCountry = new Map(roadPartitions.map((partition) => [partition.country, partition.files]))

	const eligible = addressPartitions.filter(
		(partition) => partition.country !== UNKNOWN_COUNTRY_PARTITION && partition.country.length === 2
	)

	if (!eligible.length) {
		throw new Error(
			`buildAddressPointsFromStaging: no country address partitions found under ${String(options.stagingDir)}`
		)
	}

	const provenance = extractProvenanceFromStagingManifest(stagingManifest, {
		sourceURL: options.sourceURL,
		context: "osm-address-points staging build",
	})

	const release = stagingReleaseTag(stagingManifest, options.release)
	const outRoot = PathBuilder.from(options.outDir)

	await makeDirectories(outRoot)

	const recover = options.recover ?? true
	const recoverRadiusKm = options.recoverRadiusKm ?? DEFAULT_STAGING_RECOVERY_RADIUS_KM
	const results: CountryAddressBuildResult[] = []

	for (const partition of eligible) {
		options.signal?.throwIfAborted()

		const countryStart = Date.now()
		const output = outRoot(`address-points-${partition.country}-${partition.country}.db`)
		const roadFiles = roadsByCountry.get(partition.country) ?? []

		const counts = await writeStagingAddressPointsDatabase({
			country: partition.country,
			slug: partition.country,
			addresses: streamStagingAddresses(partition.files, options.duckdb),
			...(recover && roadFiles.length ? { roads: streamStagingRoads(roadFiles, options.duckdb) } : {}),
			recover,
			recoverRadiusKm,
			release,
			createdAt: options.createdAt,
			buildSHA: options.buildSHA,
			buildCmd: options.buildCmd,
			provenance,
			upstreamTransformations: stagingManifest.transforms,
			output,
			signal: options.signal,
			log: options.log,
		})

		results.push({
			...counts,
			out: output.toString(),
			wallClockMS: Date.now() - countryStart,
		})
	}

	return {
		outDir: outRoot.toString(),
		countries: results,
		totalWritten: results.reduce((sum, item) => sum + item.written, 0),
		totalRecovered: results.reduce((sum, item) => sum + item.recovered, 0),
		totalInterpolations: results.reduce((sum, item) => sum + item.interpolations, 0),
		totalBytes: results.reduce((sum, item) => sum + item.bytes, 0),
		wallClockMS: Date.now() - startedAt,
	}
}
