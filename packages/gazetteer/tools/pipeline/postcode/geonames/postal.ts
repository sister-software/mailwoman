// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The GeoNames postal-dump row reader the CJK postcode-locality builders share.
 */

import { pyFloat } from "@mailwoman/core/math/numeric"
import { readUnquotedTSV } from "@mailwoman/platform-node/fs/delimited"

/**
 * One usable row of a GeoNames postal dump: a postcode with a parseable coordinate,
 * plus the settlement and admin-1 names beside it.
 */
export interface GeonamesPostalRow {
	postcode: string
	placeName: string
	admin1: string
	latitude: number
	longitude: number
}

/**
 * Iterate a GeoNames postal dump (`download.geonames.org/export/zip/<CC>.zip` → `<CC>.txt`, TSV):
 * one row per (postcode, settlement) with a parseable coordinate.
 *
 * `header: false` is required.
 * The dump is headerless, so row 1 would otherwise be read as column names.
 *
 * Callers own the reduction: the JP builder keeps the last row per postcode, the KR builder the first.
 * Both reduction rules belong to those callers.
 *
 * (`zcta-centroids.ts`'s `parseGeonamesCentroids` is the third reader of this format
 * and deliberately stays local. Its test interface is synchronous over an in-memory string.
 * Its `Number` and `(0, 0)`-skip validity rules also differ from the `pyFloat` port here.)
 */
export async function* geonamesPostalRows(source: string): AsyncGenerator<GeonamesPostalRow> {
	for await (const f of readUnquotedTSV(source)) {
		if (f.length > 10 && f[1]) {
			const latitude = pyFloat(f[9] ?? null)
			const longitude = pyFloat(f[10] ?? null)

			if (latitude === null || longitude === null) continue

			yield { postcode: f[1], placeName: f[2] ?? "", admin1: f[3] ?? "", latitude, longitude }
		}
	}
}
