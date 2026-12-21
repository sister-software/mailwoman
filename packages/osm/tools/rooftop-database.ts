// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds one country's keyed OSM address layer (`lookup.db` and `detail.db`) via `buildAddressLayer`.
 *
 *   Reads a Geofabrik `.osm.pbf` extract and produces an OpenStreetMap Derivative Database under ODbL 1.0.
 *   Its rows record `source = openstreetmap:<cc>`.
 *
 *   The build records the extract's URL and SHA-256 in `lookup.db`'s `layer_manifest`.
 *   `README.md` states the licensing boundary.
 *
 *   `build-rooftop-database.ts` runs this from the command line, and the
 *   `osm-address-points` recipe runs it for `mailwoman data build`.
 */

import { type AddressSourceTerms, buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressNameForm, type AddressRecord, collectAddressNames } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeHouseNumberForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForSurface,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { basename, dirname, resolvePath } from "path-ts"

import { OSM_LICENSE } from "#license"
import { extractAddrPoints } from "#sdk/extract"
import { assertExtractProvenance, type ExtractProvenance } from "#sdk/extract/receipt"
import { buildStreetRecoveryIndex } from "#sdk/street/recovery"
import { streetLocaleForOSMCountry } from "#street-locale"
import { osmAddressPointLayerManifest, rooftopTransformations } from "#tools/layer-manifest"
import { streetNameForms } from "#tools/street-names"

/**
 * What one rooftop build reads and writes.
 */
export interface RooftopBuildOptions {
	/**
	 * ISO 3166-1 alpha-2 code, lowercase.
	 */
	country: string
	slug: string
	pbf: string
	release: string
	createdAt: string
	buildSHA: string
	buildCmd: string
	/**
	 * Output directory (writing `<output>/lookup.db` + `<output>/detail.db`) or direct `lookup.db` path.
	 */
	output: string
	provenance: ExtractProvenance
	/**
	 * Recover the street for points with no `addr:street` from the nearest highway with a name.
	 */
	recover: boolean
	recoverRadiusKm: number
	/**
	 * Keeps only the points it accepts, such as the points inside the country's outline.
	 *
	 * Absent, every point of the extract is kept.
	 */
	within?: (lon: number, lat: number) => boolean
	signal?: AbortSignal
	log?: (line: string) => void
}

/**
 * What a rooftop build counted.
 */
export interface RooftopBuildCounts {
	/**
	 * `addr:housenumber` features the extract read.
	 */
	total: number
	/**
	 * Points kept, each written as one record per street-name form.
	 */
	written: number
	recovered: number
	bilingual: number
	/**
	 * Points skipped for having no street.
	 */
	noStreet: number
	badCoord: number
	/**
	 * Points outside {@link RooftopBuildOptions.within}.
	 */
	outside: number
}

function resolveRooftopOutputPaths(output: string): { lookupPath: string; detailPath: string } {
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
 * Build the keyed `lookup.db` + `detail.db` address layer, swap both into place, and seal them.
 *
 * @throws When the extract cannot be read, the country has no street locale, or `signal` aborts.
 * The output path keeps whatever it held before.
 */
export async function buildRooftopDatabase(options: RooftopBuildOptions): Promise<RooftopBuildCounts> {
	const log = options.log ?? (() => {})
	const locale = streetLocaleForOSMCountry(options.country)
	const countryUpper = options.country.trim().toUpperCase()

	const transformations = rooftopTransformations({
		recover: options.recover,
		recoverRadiusKm: options.recoverRadiusKm,
		clipped: options.within != null,
	})

	// Validate provenance and construct the manifest before scanning the PBF so missing
	// or malformed metadata fails immediately instead of after an hour-long extract pass.
	assertExtractProvenance(options.provenance, `osm-address-points-${options.country}-${options.slug}`)

	const fullManifest = osmAddressPointLayerManifest({
		country: options.country,
		slug: options.slug,
		release: options.release,
		createdAt: options.createdAt,
		buildSHA: options.buildSHA,
		buildCmd: options.buildCmd,
		provenance: options.provenance,
		transformations,
	})

	const { schemaVersion: _sv, spineKeys: _sk, sourceRecords: _sr, ...layerManifest } = fullManifest
	const source = `openstreetmap:${options.country}`
	const recoverSource = `${source}#recovered`
	const recoveryIndex = options.recover ? await buildStreetRecoveryIndex(options.pbf) : null

	if (recoveryIndex) {
		log(
			`recovery index: ${recoveryIndex.size.toLocaleString()} highway vertices (radius ${options.recoverRadiusKm * 1000}m)`
		)
	}

	const { lookupPath, detailPath } = resolveRooftopOutputPaths(options.output)

	const counts: RooftopBuildCounts = {
		total: 0,
		written: 0,
		recovered: 0,
		bilingual: 0,
		noStreet: 0,
		badCoord: 0,
		outside: 0,
	}

	log(`building keyed ${options.country}/${options.slug} rooftop layer from ${options.pbf}`)

	async function* streamOSMRecords(): AsyncGenerator<AddressRecord> {
		for await (const rec of extractAddrPoints(options.pbf)) {
			options.signal?.throwIfAborted()

			counts.total++

			if (!Number.isFinite(rec.lat) || !Number.isFinite(rec.lon)) {
				counts.badCoord++

				continue
			}

			if (options.within && !options.within(rec.lon, rec.lat)) {
				counts.outside++

				continue
			}

			let street = rec.street
			let rowSource = source

			if (!street) {
				const hit = recoveryIndex?.nearest(rec.lon, rec.lat, options.recoverRadiusKm)

				if (!hit) {
					counts.noStreet++

					continue
				}

				street = hit.name
				rowSource = recoverSource

				counts.recovered++
			}

			// Route each surface through its locale.
			// A French-lead surface folds under the fr rules regardless of the country default,
			// and the probe side uses the same shared function.
			const streetNorms = [
				...new Set(
					streetNameForms(street)
						.map((form) => normalizeStreetForKeyLocale(form, streetLocaleForSurface(form, locale)))
						.filter((norm) => norm.length > 0)
				),
			]

			const number = rec.housenumber.trim() ? normalizeHouseNumberForKey(rec.housenumber, locale) : ""

			if (!streetNorms.length || !number) {
				counts.noStreet++

				continue
			}

			const names = collectAddressNames()

			names.add("dependent_locality", AddressNameForm.Written, rec.suburb)
			names.add("locality", AddressNameForm.Written, rec.city)

			const postcode = rec.postcode?.trim() || null
			const baseRecordID = `osm:${options.country}:${counts.total}`

			// A bilingual street emits one record per language form, keyed on that form,
			// so a query in either language reaches the same rooftop.
			// `streetRaw` keeps the mapped value on every record.
			for (let i = 0; i < streetNorms.length; i++) {
				const streetKey = streetNorms[i]!

				yield {
					source: rowSource,
					sourceRecordID: streetNorms.length > 1 ? `${baseRecordID}#${i}` : baseRecordID,
					country: countryUpper,
					subdivision: null,
					number,
					unit: null,
					streetRaw: street,
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode,
					names: names.names,
					adminCode: null,
					lat: rec.lat,
					lon: rec.lon,
					placement: null,
					authority: "OpenStreetMap contributors",
				}
			}

			if (streetNorms.length > 1) {
				counts.bilingual++
			}

			counts.written++

			if (counts.written % 500_000 === 0) {
				log(`  ${counts.written.toLocaleString()} staged…`)
			}
		}
	}

	const sources = new Map<string, AddressSourceTerms>([
		[source, { license: OSM_LICENSE, authority: "OpenStreetMap contributors" }],
		[recoverSource, { license: OSM_LICENSE, authority: "OpenStreetMap contributors" }],
	])

	await buildAddressLayer({
		records: streamOSMRecords(),
		sources,
		manifest: layerManifest,
		lookupPath,
		detailPath,
	})

	return counts
}
