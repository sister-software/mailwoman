// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Filesystem reader, writer, and merge helper for OpenStreetMap planet `release.json` manifests.
 *
 *   Kept separate from `planet-release.ts` so browser and Worker bundles import the pure schema
 *   and key derivation without pulling Node filesystem modules into their graph.
 */

import {
	createOSMPlanetReleaseManifest,
	type OSMPlanetArtifact,
	type OSMPlanetReleaseManifest,
	parseOSMPlanetReleaseManifest,
	upsertOSMPlanetArtifact,
} from "@mailwoman/core/layers/planet-release"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import type { PathBuilderLike } from "path-ts"

/**
 * Reads and validates a local `release.json` manifest.
 *
 * @throws When the file cannot be read or fails schema validation.
 * @public
 */
export async function readOSMPlanetReleaseManifest(path: PathBuilderLike): Promise<OSMPlanetReleaseManifest> {
	const raw = await readLocalJSONFile<unknown>(path)

	return parseOSMPlanetReleaseManifest(raw)
}

/**
 * Validates and writes a `release.json` manifest with deterministic JSON formatting.
 *
 * @public
 */
export async function writeOSMPlanetReleaseManifest(
	path: PathBuilderLike,
	manifest: OSMPlanetReleaseManifest
): Promise<void> {
	const validated = parseOSMPlanetReleaseManifest(manifest)

	await writeLocalJSONFile(validated, path)
}

/**
 * Options for recording one consumer build's artifact into a planet date's `release.json`.
 */
export interface RecordOSMPlanetArtifactOptions {
	planetDate: string
	planetSHA256: string
	createdAt: string
	previousPlanetDate?: string | null
	retentionCount?: number
	artifact: OSMPlanetArtifact
}

/**
 * Reads an existing `release.json` (or initializes a new one), merges `artifact`, and writes it back.
 *
 * Refuses to merge into an existing manifest whose `planetDate` or `planetSHA256` differs
 * from the caller's inputs, preventing artifacts from different planet snapshots from mixing.
 *
 * @public
 */
export async function recordOSMPlanetArtifact(
	path: PathBuilderLike,
	options: RecordOSMPlanetArtifactOptions
): Promise<OSMPlanetReleaseManifest> {
	const exists = await pathExists(path)

	let base: OSMPlanetReleaseManifest

	if (exists) {
		base = await readOSMPlanetReleaseManifest(path)

		if (base.planetDate !== options.planetDate) {
			throw new Error(
				`osm planet release: cannot merge planetDate ${options.planetDate} into ${path.toString()} (holds ${base.planetDate})`
			)
		}

		if (base.planetSHA256 !== options.planetSHA256) {
			throw new Error(
				`osm planet release: cannot merge planetSHA256 ${options.planetSHA256} into ${path.toString()} (holds ${base.planetSHA256})`
			)
		}
	} else {
		base = createOSMPlanetReleaseManifest({
			planetDate: options.planetDate,
			planetSHA256: options.planetSHA256,
			createdAt: options.createdAt,
			previousPlanetDate: options.previousPlanetDate,
			retentionCount: options.retentionCount,
		})
	}

	const next = upsertOSMPlanetArtifact(base, options.artifact, options.createdAt)

	await writeOSMPlanetReleaseManifest(path, next)

	return next
}
