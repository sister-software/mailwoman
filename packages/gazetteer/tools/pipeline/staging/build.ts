// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unified staging-to-consumers build orchestrator invoking all five OpenStreetMap Parquet staging
 * consumers (`address`, `street`, `poi`, `power`, `places`) and writing `build-summary.json`.
 */

import { makeDirectories, writeLocalJSONFileAtomically } from "@mailwoman/core/fs/writers"
import type { DuckDBLimits } from "@mailwoman/corpus/parquet/duckdb"
import type { FeatureCollectionBuildResult } from "@mailwoman/osm/tools/staging/feature"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import {
	buildAddressPointsFromStaging,
	type BuildAddressPointsFromStagingResult,
} from "#tools/pipeline/staging/address"
import { buildFeatureCollectionFromStaging } from "#tools/pipeline/staging/feature"
import { buildOSMPlacesFromStaging, type BuildOSMPlacesFromStagingResult } from "#tools/pipeline/staging/places"
import { buildPOIFromStaging, type BuildPOIFromStagingResult } from "#tools/pipeline/staging/poi"
import { buildStreetTableFromStaging, type BuildStreetTableFromStagingResult } from "#tools/pipeline/staging/streets"
import type { CompiledOutcomeSpec, OutcomeSpecPin } from "#whosonfirst/outcomes/spec"

/**
 * Consumer identifiers accepted by {@link buildFromStaging} and `build-from-staging.run.ts`.
 */
export const STAGING_CONSUMERS = ["address", "street", "poi", "power", "places"] as const

export type StagingConsumer = (typeof STAGING_CONSUMERS)[number]

/**
 * Options for {@link buildFromStaging}.
 */
export interface BuildFromStagingOptions {
	stagingDir: PathBuilderLike
	outDir: PathBuilderLike
	countries?: readonly string[]
	consumers?: readonly StagingConsumer[]
	recover?: boolean
	recoverRadiusKm?: number
	sourceURL?: string
	release?: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	duckdb?: DuckDBLimits
	outcomes?: { spec: CompiledOutcomeSpec; pin: OutcomeSpecPin } | null
	signal?: AbortSignal
	log?: (line: string) => void
}

/**
 * JSON summary emitted by {@link buildFromStaging} and written to `<outDir>/build-summary.json`.
 */
export interface BuildFromStagingSummary {
	stagingDir: string
	outDir: string
	createdAt: string
	buildSHA: string
	consumers: StagingConsumer[]
	countriesFilter: string[] | null
	wallClockMS: number
	address?: BuildAddressPointsFromStagingResult
	street?: BuildStreetTableFromStagingResult
	poi?: BuildPOIFromStagingResult
	power?: FeatureCollectionBuildResult
	places?: BuildOSMPlacesFromStagingResult
}

/**
 * Runs the requested staging consumers in deterministic order and writes `build-summary.json`.
 */
export async function buildFromStaging(options: BuildFromStagingOptions): Promise<BuildFromStagingSummary> {
	const startedAt = Date.now()
	const log = options.log ?? (() => {})
	const consumers = options.consumers?.length ? [...new Set(options.consumers)] : [...STAGING_CONSUMERS]
	const outRoot = PathBuilder.from(options.outDir)

	await makeDirectories(outRoot)

	const summary: BuildFromStagingSummary = {
		stagingDir: String(options.stagingDir),
		outDir: outRoot.toString(),
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		consumers,
		countriesFilter: options.countries?.length ? options.countries.map((code) => code.toUpperCase()) : null,
		wallClockMS: 0,
	}

	const shared = {
		stagingDir: options.stagingDir,
		countries: options.countries,
		sourceURL: options.sourceURL,
		release: options.release,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		duckdb: options.duckdb,
	}

	if (consumers.includes("address")) {
		log("[staging] building address-point databases")

		summary.address = await buildAddressPointsFromStaging({
			...shared,
			outDir: outRoot("address"),
			recover: options.recover,
			recoverRadiusKm: options.recoverRadiusKm,
			signal: options.signal,
			log,
		})
	}

	if (consumers.includes("street")) {
		log("[staging] building street and crossing table")

		summary.street = await buildStreetTableFromStaging({
			...shared,
			out: outRoot("streets.db"),
			onPartition: (country, index, total) => log(`[street ${index}/${total}] country=${country}`),
			onProgress: (counts) =>
				log(
					`[street] stage=${counts.stage} edges=${counts.edges} streets=${counts.streets} crossings=${counts.crossings}`
				),
		})
	}

	if (consumers.includes("poi")) {
		log("[staging] building OSM POI database")

		summary.poi = await buildPOIFromStaging({
			...shared,
			out: outRoot("poi-osm.db"),
			outcomes: options.outcomes,
			onProgress: (phase, message) => log(`[poi:${phase}] ${message}`),
		})
	}

	if (consumers.includes("power")) {
		log("[staging] building power feature collection")

		summary.power = await buildFeatureCollectionFromStaging({
			...shared,
			collection: "power",
			out: outRoot("features", "power.db"),
			signal: options.signal,
		})
	}

	if (consumers.includes("places")) {
		log("[staging] building places-osm.db")

		summary.places = await buildOSMPlacesFromStaging({
			...shared,
			out: outRoot("places-osm.db"),
			outcomes: options.outcomes,
			signal: options.signal,
		})
	}

	summary.wallClockMS = Date.now() - startedAt

	await writeLocalJSONFileAtomically(summary, outRoot("build-summary.json"))

	return summary
}
