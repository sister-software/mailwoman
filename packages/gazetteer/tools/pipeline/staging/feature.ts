// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * DuckDB driver building a sealed OpenStreetMap feature-collection database
 * (`<collection>.db`) from enriched `kind=feature` Parquet staging partitions.
 */

import type { DuckDBLimits } from "@mailwoman/corpus/parquet/duckdb"
import { buildFeatureCollectionDatabase, type FeatureCollectionBuildResult } from "@mailwoman/osm/tools/staging/feature"
import {
	extractProvenanceFromStagingManifest,
	readStagingManifest,
	stagingReleaseTag,
} from "@mailwoman/osm/tools/staging/manifest"
import { StagingKind } from "@mailwoman/osm/tools/staging/types"
import type { PathBuilderLike } from "path-ts"

import { discoverStagingPartitions, streamStagingFeatures } from "#tools/pipeline/staging/parquet"

/**
 * Options for {@link buildFeatureCollectionFromStaging}.
 */
export interface BuildFeatureCollectionFromStagingOptions {
	stagingDir: PathBuilderLike
	collection: string
	out: PathBuilderLike
	countries?: readonly string[]
	sourceURL?: string
	release?: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	duckdb?: DuckDBLimits
	signal?: AbortSignal
}

/**
 * Builds one sealed feature-collection layer database (such as `power.db`) directly
 * from enriched `kind=feature` Parquet staging partitions.
 */
export async function buildFeatureCollectionFromStaging(
	options: BuildFeatureCollectionFromStagingOptions
): Promise<FeatureCollectionBuildResult> {
	const stagingManifest = await readStagingManifest(options.stagingDir)
	const partitions = await discoverStagingPartitions(options.stagingDir, StagingKind.Feature, options.countries)

	if (!partitions.length) {
		throw new Error(
			`buildFeatureCollectionFromStaging: no kind=feature partitions found under ${String(options.stagingDir)}`
		)
	}

	const files = partitions.flatMap((partition) => partition.files)
	const sourceScope = partitions.length === 1 ? partitions[0]!.country : "planet"

	const provenance = extractProvenanceFromStagingManifest(stagingManifest, {
		sourceURL: options.sourceURL,
		context: `osm-feature-${options.collection} manifest`,
	})

	const release = stagingReleaseTag(stagingManifest, options.release)

	return buildFeatureCollectionDatabase({
		collection: options.collection,
		rows: streamStagingFeatures(files, options.collection, options.duckdb),
		out: options.out,
		sourceScope,
		release,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		provenance,
		upstreamTransformations: stagingManifest.transforms,
		sourceRecords: { [`openstreetmap:${sourceScope}`]: stagingManifest.by_kind["feature"]?.rows ?? 0 },
		signal: options.signal,
	})
}
