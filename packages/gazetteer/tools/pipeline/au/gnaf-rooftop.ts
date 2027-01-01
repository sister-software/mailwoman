// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds Australia's keyed G-NAF rooftop address layer under `address-points/address-points-au/`.
 *
 *   Writes `lookup.db` and `detail.db` for `NationalRegisterDatabaseProvider` outside the OSM tree.
 *
 *   G-NAF is Australia's authoritative national address register
 *   (~16M principal addresses including rural LOT numbering), published under the Open G-NAF
 *   End User License Agreement (26 February 2016; `LicenseRef-Open-GNAF-EULA-2016`): CC BY 4.0
 *   attribution plus the §2(a)(2) mail-list verification use restriction, with no share-alike term.
 *
 *   The acquisition provenance (EULA, use-restriction fact sheet, sha256) lives beside
 *   the source data under `<data-root>/gnaf/<release>/provenance.md`.
 *
 *   Join shape (per state, streaming): `LOCALITY` (pid -> name) and `STREET_LOCALITY`
 *   (pid -> name/type/suffix) load as maps; `ADDRESS_DEFAULT_GEOCODE` (detail-pid -> lon/lat)
 *   loads as a map, then `ADDRESS_DETAIL` streams once.
 *   Retired rows and non-principal (alias) addresses are skipped.
 *
 *   `NUMBER_FIRST` wins.
 *   A number-less row falls back to `LOT_NUMBER`
 *   (the `LOT 373` rural class the parser reads as unit + house_number).
 *
 *   Street rendering joins `STREET_NAME`, `STREET_TYPE_CODE`, and expanded directional
 *   suffixes (the register stores types as full words and suffixes as codes),
 *   keyed under the shared `en` normalizer.
 *
 *   G-NAF PSV is CRLF-terminated and quote-free: `TextSpliterator` trims the trailing `\r`
 *   so the final `LATITUDE` column parses as a finite number.
 */

import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { type AddressSourceTerms, buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { AddressNameForm, type AddressRecord, collectAddressNames } from "@mailwoman/resolver-wof-sqlite/address/record"
import {
	canonicalizeRouteKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { addressPointDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { GNAF_ATTRIBUTION, GNAF_LICENSE, GNAF_SOURCE_NAME } from "@mailwoman/source-register/sources/gnaf"
import { basename, dirname, PathBuilder, resolvePath } from "path-ts"
import { TextSpliterator, titleCase } from "spliterator"
import { Globerator } from "spliterator/node/fs"

/**
 * The street locale G-NAF's keys are built under, the one Australia's reader probes under.
 */
const GNAF_STREET_LOCALE = streetLocaleForCountry("AU")

/**
 * G-NAF `STREET_SUFFIX_CODE` → display word.
 */
const SUFFIX_WORDS = new Map<string, string>([
	["N", "North"],
	["S", "South"],
	["E", "East"],
	["W", "West"],
	["NE", "North East"],
	["NW", "North West"],
	["SE", "South East"],
	["SW", "South West"],
	["CN", "Central"],
	["EX", "Extension"],
	["LR", "Lower"],
	["UP", "Upper"],
])

export interface GNAFRooftopOptions {
	/**
	 * The extracted `Standard/` PSV directory.
	 *
	 * @defaultValue `<data-root>/gnaf/may26/extracted/G-NAF/G-NAF may 2026/Standard`
	 */
	standardDir?: string
	/**
	 * Output directory (or explicit `lookup.db` path).
	 *
	 * @defaultValue `<data-root>/db/address-points/address-points-au` (the national address-points home).
	 */
	out?: string
	/**
	 * Restrict to these state prefixes (e.g. `["ACT"]`) — the smoke rung.
	 *
	 * @defaultValue every state present.
	 */
	states?: string[] | null
	/**
	 * The G-NAF release tag written to `release` and the layer manifest.
	 */
	release?: string
	buildSHA: string
	/**
	 * ISO-8601.
	 *
	 * The builder never invents provenance time.
	 */
	createdAt: string
	log?: (line: string) => void
}

export interface GNAFRooftopResult {
	out: string
	written: number
	retired: number
	alias: number
	noNumber: number
	noGeocode: number
	noStreet: number
}

function rowReader(header: string): (line: string) => Record<string, string> {
	const cols = header.split("|")

	return (line) => {
		const parts = line.split("|")
		const rec: Record<string, string> = {}

		for (let i = 0; i < cols.length; i++) {
			rec[cols[i]!] = parts[i] ?? ""
		}

		return rec
	}
}

async function loadMap(
	path: PathBuilder,
	build: (rec: Record<string, string>) => [string, string] | null
): Promise<Map<string, string>> {
	const map = new Map<string, string>()
	let read: ((line: string) => Record<string, string>) | null = null

	for await (const line of TextSpliterator.fromAsync(path)) {
		if (!line) continue

		if (!read) {
			read = rowReader(line)

			continue
		}

		const entry = build(read(line))

		if (entry) {
			map.set(entry[0], entry[1])
		}
	}

	return map
}

export async function buildGNAFRooftopDatabase(options: GNAFRooftopOptions): Promise<GNAFRooftopResult> {
	const release = options.release ?? "may26-gda2020"

	const standardDir = PathBuilder.from(
		options.standardDir ?? dataRootPath("gnaf", "may26", "extracted", "G-NAF", "G-NAF MAY 2026", "Standard")
	)

	const defaultDir = addressPointDatabaseRoot(dataRootPath())("address-points-au").toString()
	const targetOut = options.out ? resolvePath(options.out) : defaultDir

	const lookupPath = basename(targetOut) === "lookup.db" ? targetOut : resolvePath(targetOut, "lookup.db")
	const detailPath = resolvePath(dirname(lookupPath), "detail.db")
	const log = options.log ?? (() => {})

	if (!new Date(options.createdAt).toISOString() || new Date(options.createdAt).toISOString() !== options.createdAt) {
		throw new Error("createdAt must be an exact ISO-8601 timestamp")
	}

	const only = options.states ? new Set(options.states.map((s) => s.toUpperCase())) : null

	const states = (await Globerator.files("psv", { cwd: standardDir, absolute: false, recursive: false }).toArray())
		.filter((f) => f.endsWith("_ADDRESS_DETAIL_psv.psv"))
		.map((f) => f.replace("_ADDRESS_DETAIL_psv.psv", ""))
		.filter((s) => !only || only.has(s))
		.toSorted()

	if (!states.length) {
		throw new Error(`no G-NAF state files under ${standardDir}`)
	}

	const counts: GNAFRooftopResult = {
		out: lookupPath,
		written: 0,
		retired: 0,
		alias: 0,
		noNumber: 0,
		noGeocode: 0,
		noStreet: 0,
	}

	const source = `${GNAF_SOURCE_NAME}:au`

	async function* streamGNAFRecords(): AsyncGenerator<AddressRecord> {
		for (const state of states) {
			const p = (family: string) => standardDir(`${state}_${family}_psv.psv`)

			const localities = await loadMap(p("LOCALITY"), (r) =>
				r["LOCALITY_PID"] && r["LOCALITY_NAME"] ? [r["LOCALITY_PID"], r["LOCALITY_NAME"]] : null
			)

			const streets = await loadMap(p("STREET_LOCALITY"), (r) => {
				if (!r["STREET_LOCALITY_PID"] || !r["STREET_NAME"]) return null

				const type = r["STREET_TYPE_CODE"] ? ` ${r["STREET_TYPE_CODE"]}` : ""

				const suffix = r["STREET_SUFFIX_CODE"]
					? ` ${SUFFIX_WORDS.get(r["STREET_SUFFIX_CODE"]) ?? r["STREET_SUFFIX_CODE"]}`
					: ""

				return [r["STREET_LOCALITY_PID"], titleCase(`${r["STREET_NAME"]}${type}${suffix}`)]
			})

			const geocodes = await loadGeocodes(p("ADDRESS_DEFAULT_GEOCODE"))

			log(
				`[gnaf] ${state}: ${localities.size.toLocaleString()} localities, ${streets.size.toLocaleString()} streets, ${geocodes.size.toLocaleString()} geocodes`
			)

			let read: ((line: string) => Record<string, string>) | null = null

			for await (const line of TextSpliterator.fromAsync(p("ADDRESS_DETAIL"))) {
				if (!line) continue

				if (!read) {
					read = rowReader(line)

					continue
				}

				const r = read(line)

				if (r["DATE_RETIRED"]) {
					counts.retired++

					continue
				}

				if (r["ALIAS_PRINCIPAL"] && r["ALIAS_PRINCIPAL"] !== "P") {
					counts.alias++

					continue
				}

				const streetRaw = streets.get(r["STREET_LOCALITY_PID"] ?? "")

				if (!streetRaw) {
					counts.noStreet++

					continue
				}

				const number = (
					r["NUMBER_FIRST"]
						? `${r["NUMBER_FIRST_PREFIX"] ?? ""}${r["NUMBER_FIRST"]}${r["NUMBER_FIRST_SUFFIX"] ?? ""}`
						: `${r["LOT_NUMBER_PREFIX"] ?? ""}${r["LOT_NUMBER"] ?? ""}${r["LOT_NUMBER_SUFFIX"] ?? ""}`
				)
					.trim()
					.toLowerCase()

				if (!number) {
					counts.noNumber++

					continue
				}

				const pid = r["ADDRESS_DETAIL_PID"] ?? ""
				const geo = geocodes.get(pid)

				if (!geo) {
					counts.noGeocode++

					continue
				}

				const streetKey = normalizeStreetForKeyLocale(streetRaw, GNAF_STREET_LOCALE)

				if (!streetKey) {
					counts.noStreet++

					continue
				}

				const unit = (
					r["FLAT_NUMBER"] ? `${r["FLAT_NUMBER_PREFIX"] ?? ""}${r["FLAT_NUMBER"]}${r["FLAT_NUMBER_SUFFIX"] ?? ""}` : ""
				)
					.trim()
					.toLowerCase()

				const locality = localities.get(r["LOCALITY_PID"] ?? "")
				const [lon, lat] = geo
				const names = collectAddressNames()

				names.add("locality", AddressNameForm.Written, locality)
				names.add("region", AddressNameForm.Written, state)

				counts.written++

				if (counts.written % 1_000_000 === 0) {
					log(`[gnaf]   ${counts.written.toLocaleString()} staged…`)
				}

				yield {
					source,
					sourceRecordID: pid || `${state}:${counts.written}`,
					country: "AU",
					subdivision: `AU-${state}`,
					number,
					unit: unit || null,
					streetRaw,
					streetKey,
					routeKey: canonicalizeRouteKey(streetKey),
					postcode: r["POSTCODE"]?.trim() || null,
					names: names.names,
					adminCode: null,
					lat,
					lon,
					placement: null,
					authority: "Geoscape Australia",
				}
			}
		}
	}

	const sources = new Map<string, AddressSourceTerms>([
		[source, { license: GNAF_LICENSE, authority: "Geoscape Australia" }],
	])

	await buildAddressLayer({
		records: streamGNAFRecords(),
		sources,
		manifest: {
			name: "gnaf-address-points-au",
			version: release,
			tier: LayerTier.BuildLocal,
			license: GNAF_LICENSE,
			attribution: GNAF_ATTRIBUTION,
			source,
			sourceVintage: release,
			buildCmd: "mailwoman gazetteer build gnaf-rooftop",
			buildSHA: options.buildSHA,
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			createdAt: options.createdAt,
		},
		lookupPath,
		detailPath,
	})

	return counts
}

async function loadGeocodes(path: PathBuilder): Promise<Map<string, [number, number]>> {
	const map = new Map<string, [number, number]>()
	let read: ((line: string) => Record<string, string>) | null = null

	for await (const line of TextSpliterator.fromAsync(path)) {
		if (!line) continue

		if (!read) {
			read = rowReader(line)

			continue
		}

		const r = read(line)
		const lon = Number(r["LONGITUDE"])
		const lat = Number(r["LATITUDE"])

		if (r["ADDRESS_DETAIL_PID"] && Number.isFinite(lon) && Number.isFinite(lat)) {
			map.set(r["ADDRESS_DETAIL_PID"], [lon, lat])
		}
	}

	return map
}
