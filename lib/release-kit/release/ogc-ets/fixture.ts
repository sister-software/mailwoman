// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Seeds a temporary Mailwoman data root with synthetic CC0-1.0 candidate and admin SQLite layers.
 *
 * Used by CI OGC TEAM Engine conformance runs when no full data root is mounted.
 */

import type { PathBuilder } from "path-ts"

import { seedSyntheticGazetteerFixture } from "#release-kit/release/fixture"

const FIXTURE_PLACES = [
	{ id: 101_748_355, name: "New York", country: "US", postcode: "10118", lat: 40.7484, lon: -73.9857 },
	{ id: 101_751_119, name: "Paris", country: "FR", postcode: "75008", lat: 48.8719, lon: 2.3168 },
	{ id: 101_748_799, name: "Berlin", country: "DE", postcode: "10117", lat: 52.52, lon: 13.405 },
	{ id: 101_748_417, name: "London", country: "GB", postcode: "SW1A 2AA", lat: 51.5034, lon: -0.1276 },
	{ id: 102_030_523, name: "Tokyo", country: "JP", postcode: "100-0005", lat: 35.6812, lon: 139.7671 },
	{ id: 101_931_627, name: "Sydney", country: "AU", postcode: "2000", lat: -33.8688, lon: 151.2093 },
] as const

/**
 * Writes synthetic candidate and admin SQLite databases under `dataRoot/db/wof`.
 */
export function seedOGCETSFixture(dataRoot: PathBuilder): Promise<{ candidateDB: string; adminDB: string }> {
	return seedSyntheticGazetteerFixture(dataRoot, {
		subdir: ["db", "wof"],
		places: FIXTURE_PLACES,
		candidateLayerName: "candidate-fixture",
		adminLayerName: "admin-fixture",
		source: "synthetic-ogc-ets-fixture",
		buildCmd: "mwops release ogc-ets --fixture",
		buildSHA: "fixture",
	})
}
