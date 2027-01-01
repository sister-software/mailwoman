// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Reads notable physical features and national parks from per-country GeoNames dumps.
 *
 * Each `<CC>.txt` file is converted into landmark rows for `landmarks.db`.
 * GeoNames is published under CC-BY-4.0 (commercial use permitted without share-alike).
 */

import { GEONAMES_LANDMARK_PREFIX } from "@mailwoman/core/resolver"
import { readUnquotedTSV } from "@mailwoman/platform-node/fs/delimited"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { landmarkNameKey, type LandmarkNameTable } from "@mailwoman/resolver-wof-sqlite/landmark/rows"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { Globerator } from "spliterator/node/fs"

/**
 * One GeoNames physical-feature or national-park record selected for `landmarks.db`.
 */
export interface GeoNamesLandmarkFeature {
	id: string
	name: string
	asciiName: string
	alternateNames: string[]
	lat: number
	lon: number
	featureClass: string
	featureCode: string
	country: string
}

/**
 * GeoNames feature codes admitted unconditionally as physical-feature or monument landmarks:
 * geysers (`GYSR`), fissures (`FSR`), undersea trenches (`TRNU`), volcanoes (`VLC`),
 * craters (`CRTR`), natural arches (`ARCH`), gorges (`GRGE`), canyons (`CNYN`),
 * waterfalls (`FLLS`), nature reserves (`RESN`), and monuments (`MNMT`).
 */
export const GEONAMES_LANDMARK_FEATURE_CODES: ReadonlySet<string> = new Set([
	"GYSR",
	"FSR",
	"TRNU",
	"VLC",
	"CRTR",
	"ARCH",
	"GRGE",
	"CNYN",
	"FLLS",
	"RESN",
	"MNMT",
])

/**
 * Matches thermal springs whose title contains `geyser` or `geysir`
 * (GeoNames files several Yellowstone geysers under `H.SPNG`).
 */
const GEYSER_NAME_PATTERN = /\b(?:geyser|geysir)\b/iu

/**
 * Matches park and reserve names that designate national parks in English or major European languages.
 */
const NATIONAL_PARK_NAME_PATTERN =
	/\b(?:national park|parc national|pârc national|parque nacional|nationalpark|parco nazionale)\b/iu

/**
 * Extracts the park stem from a Romance-language national-park name such as
 * `Parc National de la Comoé` or `Pârc National de la Salonga` so its English
 * `<stem> National Park` form can be indexed as a secondary alias.
 */
const ROMANCE_NATIONAL_PARK_PATTERN =
	/^(?:p[aâ]rc\s+national|parque\s+nacional|parco\s+nazionale)\s+(?:de\s+la\s+|de\s+l['’]|des\s+|du\s+|de\s+|do\s+|da\s+|del\s+|d['’]|di\s+)(.+)$/iu

/**
 * Reports whether a GeoNames dump row qualifies as a landmark physical feature or national park.
 */
export function isGeoNamesLandmarkRow(
	featureClass: string,
	featureCode: string,
	name: string,
	alternateNamesText: string
): boolean {
	if (GEONAMES_LANDMARK_FEATURE_CODES.has(featureCode)) return true

	const combined = alternateNamesText ? `${name} ${alternateNamesText}` : name

	if (featureClass === "H" && featureCode === "SPNG") {
		return GEYSER_NAME_PATTERN.test(combined)
	}

	if (featureCode === "PRK" || featureCode === "RES") {
		return NATIONAL_PARK_NAME_PATTERN.test(combined)
	}

	return false
}

/**
 * Derives an English `<stem> National Park` alias from a Romance-language national-park name,
 * or returns `null` when the name doesn't match that form.
 */
export function derivedNationalParkAlias(written: string): string | null {
	const match = ROMANCE_NATIONAL_PARK_PATTERN.exec(written.trim())
	const stem = match?.[1]?.trim()

	return stem && stem.length >= 2 ? `${stem} National Park` : null
}

/**
 * Converts one GeoNames physical-feature record into `landmark_name` rows.
 *
 * Rows write `sitelinks = 0` so Wikidata items always outrank GeoNames rows on a shared name key.
 */
export function geonamesLandmarkRows(feature: GeoNamesLandmarkFeature): LandmarkNameTable[] {
	const qid = `${GEONAMES_LANDMARK_PREFIX}${feature.id}`
	const rows = new Map<string, LandmarkNameTable>()

	const add = (written: string, isPrimary: boolean) => {
		const key = landmarkNameKey(written)

		if (key.length < 2 || rows.has(key)) return

		rows.set(key, {
			name_key: key,
			qid,
			name: feature.name,
			kind: "venue",
			country: feature.country,
			latitude: feature.lat,
			longitude: feature.lon,
			sitelinks: 0,
			code: null,
			is_primary: isPrimary ? 1 : 0,
			importance: null,
			h3_cell: null,
		})
	}

	add(feature.name, true)

	if (feature.asciiName) {
		add(feature.asciiName, false)
	}

	const derived = derivedNationalParkAlias(feature.name)

	if (derived) {
		add(derived, false)
	}

	for (const alt of feature.alternateNames) {
		add(alt, false)

		const altDerived = derivedNationalParkAlias(alt)

		if (altDerived) {
			add(altDerived, false)
		}
	}

	return [...rows.values()]
}

/**
 * Reads all qualifying physical-feature and national-park records from per-country
 * GeoNames TSV files (`<CC>.txt`) under `geonamesDir`.
 */
export async function readGeoNamesLandmarks(geonamesDir: PathBuilderLike): Promise<GeoNamesLandmarkFeature[]> {
	const dir = PathBuilder.from(geonamesDir)

	if (!(await pathExists(dir))) return []

	const filenames = (await Globerator.from("*.txt", { cwd: dir.toString() }).toArray())
		.filter((filename) => /^[A-Z]{2}\.txt$/u.test(filename))
		.toSorted()

	const features: GeoNamesLandmarkFeature[] = []

	for (const filename of filenames) {
		for await (const cols of readUnquotedTSV(dir(filename))) {
			const id = cols[0]?.trim()
			const name = cols[1]?.trim()
			const asciiName = cols[2]?.trim() ?? ""
			const altText = cols[3]?.trim() ?? ""
			const lat = Number(cols[4])
			const lon = Number(cols[5])
			const featureClass = cols[6]?.trim() ?? ""
			const featureCode = cols[7]?.trim() ?? ""
			const country = cols[8]?.trim().toUpperCase() ?? ""

			if (!id || !name || !Number.isFinite(lat) || !Number.isFinite(lon) || !/^[A-Z]{2}$/u.test(country)) {
				continue
			}

			if (!isGeoNamesLandmarkRow(featureClass, featureCode, name, altText)) {
				continue
			}

			const alternateNames = altText
				? altText
						.split(",")
						.map((entry) => entry.trim())
						.filter((entry) => entry.length >= 2)
				: []

			features.push({
				id,
				name,
				asciiName,
				alternateNames,
				lat,
				lon,
				featureClass,
				featureCode,
				country,
			})
		}
	}

	return features
}
