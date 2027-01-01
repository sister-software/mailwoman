// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { isOfficialLanguage } from "@mailwoman/codex/country"
import {
	GEONAMES_ID_BASE,
	GEONAMES_POSTAL_ID_BASE,
	geonamesPlaceID,
} from "@mailwoman/core/resolver/synthetic-id-ranges"
import { readUnquotedTSV } from "@mailwoman/platform-node/fs/delimited"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import type { DatabaseClient, StatementSync } from "@mailwoman/sqlite/client"
import { type PathBuilderLike, resolvePathBuilder } from "path-ts"

import type { WOFDatabase } from "#schema"
import { classifyGeonamesName } from "#schema/name-variant"
import { hasColumn } from "#sqlite-utils"

const GEONAMES_OWNED_TABLES = ["spr", "names", "place_population", "ancestors"] as const

/**
 * Deletes every row the GeoNames alias step owns, with ids in
 * `[GEONAMES_ID_BASE, GEONAMES_POSTAL_ID_BASE)`, and returns the count removed per table.
 *
 * Without this purge, a rerun would keep the previous run's rows, with their names,
 * ancestors and populations, beside the rows it writes.
 * The upper bound leaves the postal and postcode id ranges above it untouched.
 */
export function purgeGeonamesAliasRange<DB>(db: DatabaseClient<DB>): Record<string, number> {
	const removed: Record<string, number> = {}

	for (const table of GEONAMES_OWNED_TABLES) {
		const result = db
			.prepare(`DELETE FROM ${table} WHERE id >= ? AND id < ?`)
			.run(GEONAMES_ID_BASE, GEONAMES_POSTAL_ID_BASE)

		removed[table] = Number(result.changes)
	}

	return removed
}

/**
 * One progress event per country dump that the ingest processed or skipped.
 */
export interface GeonamesIngestProgress {
	/**
	 * The ISO 3166-1 alpha-2 country code.
	 */
	country: string

	/**
	 * The number of populated places ingested from this country's dump, or 0 when it was skipped.
	 */
	places: number

	/**
	 * Whether the country's `<CC>.txt` dump was missing.
	 *
	 * A missing dump skips the country without failing the ingest.
	 */
	skipped: boolean

	/**
	 * The number of alternate names that the alias filter rejected.
	 *
	 * It distinguishes a sparse source from aliases that the ingest discarded.
	 */
	aliasesRefused: number | null

	/**
	 * The number of populated places that matched an existing record and added their
	 * names to it, or null when the ingest had no matcher.
	 */
	matched?: number | null
}

/**
 * Formats a GeoNames ingest progress event as one log line.
 */
export function formatGeonamesIngestProgress(event: GeonamesIngestProgress, missingFile?: PathBuilderLike): string {
	if (event.skipped) {
		return `${event.country}: ${missingFile ? `${missingFile} missing` : "dump missing"} — download from download.geonames.org/export/dump/${event.country}.zip; skipped`
	}

	const matched = event.matched == null ? "" : `, ${event.matched.toLocaleString()} matched an existing record`

	return `${event.country}: ${event.places.toLocaleString()} places${matched}, ${(event.aliasesRefused ?? 0).toLocaleString()} alt-names refused`
}

interface V2Alias {
	language: string
	privateuse: string
	official: number
}

async function parseAlternateNamesV2(
	v2File: PathBuilderLike,
	cc: string,
	wanted: ReadonlySet<number>
): Promise<Map<number, Map<string, V2Alias>>> {
	const v2 = new Map<number, Map<string, V2Alias>>()

	const historicNames = new Set<string>()

	for await (const f of readUnquotedTSV(v2File)) {
		if (f[6] === "1" || f[7] === "1" || (f[9] ?? "").trim() !== "") {
			const alt = (f[3] ?? "").trim()

			if (alt && wanted.has(Number(f[1]))) {
				historicNames.add(`${f[1]}|${alt}`)
			}
		}
	}

	for await (const f of readUnquotedTSV(v2File)) {
		const gid = Number(f[1])

		if (!wanted.has(gid)) continue
		const lang = f[2] ?? ""

		if (!/^[a-z]{2,3}$/.test(lang)) continue
		const alt = (f[3] ?? "").trim()

		if (!alt) continue
		const preferred = f[4] === "1"
		const official = !historicNames.has(`${gid}|${alt}`) && isOfficialLanguage(cc, lang) ? 1 : 0
		let byName = v2.get(gid)

		if (!byName) {
			v2.set(gid, (byName = new Map()))
		}

		const prev = byName.get(alt)

		if (!prev) {
			byName.set(alt, { language: lang, privateuse: preferred ? "preferred" : "", official })
		} else {
			if (official && !prev.official) {
				prev.language = lang
				prev.official = 1
			}

			if (preferred && !prev.privateuse) {
				prev.privateuse = "preferred"
			}
		}
	}

	return v2
}

/**
 * A GeoNames place the ingest is about to write.
 */
export interface GeonamesPlace {
	geonamesID: number
	name: string
	placetype: "country" | "region" | "locality"
	country: string
	latitude: number
	longitude: number
}

/**
 * The record a GeoNames place matched in the database the places are added to.
 */
export interface GeonamesPlaceMatch {
	id: number
	placetype: string
}

/**
 * Matches GeoNames places against the records already in the database the places are added to.
 */
export interface GeonamesPlaceMatcher {
	match(place: GeonamesPlace): GeonamesPlaceMatch | null
	/**
	 * Answers whether the matched record lacks a name, recording it so the name is written once.
	 */
	claimName(match: GeonamesPlaceMatch, country: string, name: string): boolean
	onGap(place: GeonamesPlace & { id: number }): void
}

/**
 * Adds one country's GeoNames `A`-class rows, its country and its ADM1 regions,
 * and links each region this step wrote to the country.
 *
 * A row that matches an existing record writes no row and adds its name to that record,
 * and its id is the existing record's.
 * Only regions this step wrote are re-parented, so an existing region keeps its own parent.
 */
function addAdminRows(
	statements: {
		db: DatabaseClient<WOFDatabase>
		spr: StatementSync
		insertName: (
			id: number,
			name: string,
			placetype: string,
			country: string,
			language: string,
			privateuse: string,
			official: number,
			isPrimary?: boolean
		) => void
		ancestors: StatementSync
	},
	input: {
		rows: readonly string[][]
		country: string
		clean: (s: string) => string | null
		existing: GeonamesPlaceMatcher | undefined
		claim: (match: GeonamesPlaceMatch, name: string) => void
	}
): { countryID: number; adminMap: Map<string, number> } {
	const { rows, country: cc, clean, existing, claim } = input
	let countryID = -1
	const adminMap = new Map<string, number>()
	// The regions this step wrote, as opposed to existing records a region matched.
	const writtenRegions = new Set<number>()

	for (const f of rows) {
		const aname = clean(f[2] ?? "") ?? clean(f[1] ?? "")

		if (!aname) continue
		const lat = Number(f[4]) || 0
		const lon = Number(f[5]) || 0
		const placetype: GeonamesPlace["placetype"] = f[7]?.startsWith("PCL") ? "country" : "region"

		if (placetype === "country" && countryID >= 0) continue

		if (placetype === "region" && !(f[7] === "ADM1" && f[10])) continue

		const place = { geonamesID: Number(f[0]), name: aname, placetype, country: cc, latitude: lat, longitude: lon }
		const matched = existing?.match(place) ?? null

		if (matched) {
			claim(matched, aname)
		}

		const rid = matched?.id ?? geonamesPlaceID(place.geonamesID)

		if (!matched) {
			statements.spr.run(rid, -1, aname, placetype, cc, lat, lon, lat, lon, lat, lon, 1, 0, 0, 0, 0, 0)
			statements.insertName(rid, aname, placetype, cc, "", "", 0, true)
			statements.ancestors.run(rid, rid, placetype)
			existing?.onGap({ ...place, id: rid })
		}

		if (placetype === "country") {
			countryID = rid
		} else {
			adminMap.set(f[10]!, rid)

			if (!matched) {
				writtenRegions.add(rid)
			}
		}
	}

	if (countryID >= 0) {
		for (const rid of writtenRegions) {
			statements.db.prepare("UPDATE spr SET parent_id = ? WHERE id = ?").run(countryID, rid)
			statements.ancestors.run(rid, countryID, "country")
		}
	}

	return { countryID, adminMap }
}

/**
 * The GeoNames feature codes of a populated place that no longer exists: abandoned (`PPLQ`),
 * destroyed (`PPLW`), historical (`PPLH`) and a historical capital (`PPLCH`).
 *
 * A row with one of these codes is left out, because every row this step writes is a current locality.
 * WOF marks its own record of such a place as ceased.
 */
export const FORMER_PLACE_FEATURE_CODES: ReadonlySet<string> = new Set(["PPLQ", "PPLW", "PPLH", "PPLCH"])

/**
 * Purges the GeoNames alias id range, then adds GeoNames `P`-class places
 * and their alternate names for `countries` to `db`.
 *
 * A place of {@link FORMER_PLACE_FEATURE_CODES} is left out.
 * It returns the number of places ingested.
 *
 * The caller must then rebuild `place_search` with `buildPlaceSearchFTS(db, { drop: true })`
 * to make the new names searchable.
 */
export async function ingestGeonamesAliases(
	db: DatabaseClient<WOFDatabase>,
	countries: string[],
	geonamesDir: PathBuilderLike,
	onProgress?: (event: GeonamesIngestProgress) => void,
	opts?: {
		adminForCountries?: ReadonlySet<string>

		alternateDir?: PathBuilderLike
		/**
		 * The records already in `db` to match against.
		 *
		 * A GeoNames place that matches one adds its names to that record and writes no row.
		 * A place that matches none is written and reported to `onGap`.
		 */
		existing?: GeonamesPlaceMatcher
	}
): Promise<number> {
	const LATIN_NAME = /^[\p{Script=Latin}\p{M}\s\-'.]{2,60}$/u

	const clean = (s: string): string | null => {
		const t = s.trim()

		return t && LATIN_NAME.test(t) && /\p{L}/u.test(t) ? t : null
	}

	const NAME_NOISE = /[()[\]{}<>|/\\_@#$%^*+=~`"]/u

	const NAME_MIN_LENGTH = 2
	const NAME_MAX_LENGTH = 60

	const cleanAlias = (s: string): string | null => {
		const t = s.trim()

		return t.length >= NAME_MIN_LENGTH && t.length <= NAME_MAX_LENGTH && /\p{L}/u.test(t) && !NAME_NOISE.test(t)
			? t
			: null
	}

	const sprInsert = db.prepare(
		`INSERT OR REPLACE INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	)

	const hasVariantCols =
		hasColumn(db, "names", "script") && hasColumn(db, "names", "kind") && hasColumn(db, "names", "attestation")

	const namesInsert = hasVariantCols
		? db.prepare(
				`INSERT INTO names (id, name, placetype, country, language, privateuse, official, lastmodified, source, script, kind, attestation) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'geonames', ?, ?, ?)`
			)
		: db.prepare(
				`INSERT INTO names (id, name, placetype, country, language, privateuse, official, lastmodified, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'geonames')`
			)

	const insertName = (
		id: number,
		name: string,
		placetype: string,
		country: string,
		language: string,
		privateuse: string,
		official: number,
		isPrimary = false
	): void => {
		if (hasVariantCols) {
			const meta = classifyGeonamesName({ name, language, privateuse, official, isPrimary })

			namesInsert.run(
				id,
				name,
				placetype,
				country,
				language,
				privateuse,
				official,
				0,
				meta.script,
				meta.kind,
				meta.attestation
			)
		} else {
			namesInsert.run(id, name, placetype, country, language, privateuse, official, 0)
		}
	}

	const populationInsert = db.prepare(`INSERT OR REPLACE INTO place_population (id, population) VALUES (?, ?)`)

	const recordedPopulation = db.prepare(`SELECT 1 FROM place_population WHERE id = ? AND population > 0`)

	/**
	 * The population this run wrote onto each matched record that had none.
	 */
	const populationsAdded = new Map<number, number>()

	/**
	 * Writes a matched place's population onto its record when the record's own sources gave it none.
	 *
	 * A record with a population of its own keeps it.
	 * A record with none takes the largest population among the GeoNames places that matched it,
	 * so a suburb read before its city doesn't decide the city record's value.
	 */
	const addPopulation = (id: number, population: number): void => {
		const added = populationsAdded.get(id)

		if (population <= (added ?? 0)) return

		if (added == null && recordedPopulation.get(id)) return

		populationInsert.run(id, population)
		populationsAdded.set(id, population)
	}

	const ancestorInsert = db.prepare(
		`INSERT INTO ancestors (id, ancestor_id, ancestor_placetype, lastmodified) VALUES (?, ?, ?, 0)`
	)

	const report = (event: GeonamesIngestProgress, missingFile?: PathBuilderLike): void => {
		if (onProgress) {
			onProgress(event)
		} else {
			console.error(`  GeoNames ${formatGeonamesIngestProgress(event, missingFile)}`)
		}
	}

	let total = 0
	db.exec("BEGIN")

	purgeGeonamesAliasRange(db)

	for (const cc of countries) {
		const file = resolvePathBuilder(geonamesDir, `${cc}.txt`)

		if (!(await pathExists(file))) {
			report({ country: cc, places: 0, skipped: true, aliasesRefused: null }, file)

			continue
		}

		let nc = 0
		let refused = 0
		let matchedPlaces = 0

		const addAdmin = opts?.adminForCountries?.has(cc) ?? false
		const v2File = opts?.alternateDir ? resolvePathBuilder(opts.alternateDir, `${cc}.txt`) : null
		const readV2 = Boolean(v2File && (await pathExists(v2File)))

		const wanted = new Set<number>()
		const adminRows: string[][] = []

		if (readV2 || addAdmin) {
			for await (const f of readUnquotedTSV(file)) {
				if (f[6] === "P") {
					if (readV2) {
						wanted.add(Number(f[0]))
					}

					continue
				}

				if (addAdmin && f[6] === "A" && (f[7]?.startsWith("PCL") || (f[7] === "ADM1" && f[10]))) {
					adminRows.push(f)
				}
			}
		}

		const v2 = readV2 ? await parseAlternateNamesV2(v2File!, cc, wanted) : null

		/**
		 * Writes a place's name onto the existing record it matched, once.
		 */
		const claim = (match: GeonamesPlaceMatch, name: string, language = "", privateuse = "", official = 0) => {
			if (opts?.existing?.claimName(match, cc, name)) {
				insertName(match.id, name, match.placetype, cc, language, privateuse, official)
			}
		}

		const { countryID, adminMap } = addAdmin
			? addAdminRows(
					{ db, spr: sprInsert, insertName, ancestors: ancestorInsert },
					{ rows: adminRows, country: cc, clean, existing: opts?.existing, claim }
				)
			: { countryID: -1, adminMap: new Map<string, number>() }

		for await (const f of readUnquotedTSV(file)) {
			if (f[6] !== "P" || FORMER_PLACE_FEATURE_CODES.has(f[7] ?? "")) continue
			const lat = Number(f[4])
			const lon = Number(f[5])

			if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
			const name = clean(f[1] ?? "")

			if (!name) continue

			const tags = v2?.get(Number(f[0]))
			const alternates = [f[2] ?? "", ...(f[3] ? f[3].split(",") : [])]

			const place = {
				geonamesID: Number(f[0]),
				name,
				placetype: "locality" as const,
				country: cc,
				latitude: lat,
				longitude: lon,
			}

			const matched = opts?.existing?.match(place) ?? null

			if (matched) {
				claim(matched, name)

				addPopulation(matched.id, Number(f[14]) || 0)

				for (const raw of alternates) {
					const alt = cleanAlias(raw)

					if (!alt && raw.trim()) {
						refused++
					}

					if (alt) {
						const tag = tags?.get(alt)

						claim(matched, alt, tag?.language ?? "", tag?.privateuse ?? "", tag?.official ?? 0)
					}
				}

				matchedPlaces++

				continue
			}

			const nid = geonamesPlaceID(place.geonamesID)

			opts?.existing?.onGap({ ...place, id: nid })

			const regionID = addAdmin ? (adminMap.get(f[10] ?? "") ?? -1) : -1
			const parentID = regionID >= 0 ? regionID : addAdmin && countryID >= 0 ? countryID : -1

			sprInsert.run(nid, parentID, name, "locality", cc, lat, lon, lat, lon, lat, lon, 1, 0, 0, 0, 0, 0)
			insertName(nid, name, "locality", cc, "", "", 0, true)

			ancestorInsert.run(nid, nid, "locality")

			if (addAdmin) {
				if (regionID >= 0) {
					ancestorInsert.run(nid, regionID, "region")
				}

				if (countryID >= 0) {
					ancestorInsert.run(nid, countryID, "country")
				}
			}

			const seen = new Set([name])

			for (const raw of alternates) {
				const alt = cleanAlias(raw)

				if (!alt && raw.trim()) {
					refused++
				}

				if (alt && !seen.has(alt)) {
					seen.add(alt)
					const tag = tags?.get(alt)

					insertName(nid, alt, "locality", cc, tag?.language ?? "", tag?.privateuse ?? "", tag?.official ?? 0)
				}
			}

			const pop = Number(f[14]) || 0

			if (pop > 0) {
				populationInsert.run(nid, pop)
			}

			nc++
		}

		report({
			country: cc,
			places: nc,
			skipped: false,
			aliasesRefused: refused,
			matched: opts?.existing ? matchedPlaces : null,
		})

		total += nc
	}

	db.exec("COMMIT")

	return total
}
