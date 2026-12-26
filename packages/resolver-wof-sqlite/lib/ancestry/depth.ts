// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure containment-depth table for Who's On First administrative placetypes.
 *
 * Kept free of Node builtins so both the SQLite reverse geocoder and the byte-range
 * reverse geocoder in Workers sort hierarchies identically.
 */

/**
 * Maps each WOF administrative placetype to its containment depth, coarsest = 1.
 *
 * Higher values are finer tiers.
 * Placetypes Mailwoman never resolves (such as `continent` or `empire`) map to 0.
 */
export const PLACETYPE_DEPTH: Readonly<Record<string, number>> = {
	country: 1,
	macroregion: 2,
	region: 3,
	macrocounty: 4,
	county: 5,
	localadmin: 6,
	locality: 7,
	borough: 8,
	macrohood: 9,
	neighbourhood: 10,
	microhood: 11,
}

/**
 * Returns the containment depth for `placetype`, or `0` when unknown.
 */
export function placetypeDepth(placetype: string): number {
	return PLACETYPE_DEPTH[placetype] ?? 0
}
