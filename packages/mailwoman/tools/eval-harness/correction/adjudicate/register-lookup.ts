// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Blinded register-lookup helper for independent two-reviewer `v2.1` adjudication.
 *
 * Queries only dated authoritative zero-ODbL registers (`db/addresses/` and `db/wof/candidate.db`)
 * to surface candidate reference records beside a written adjudication input.
 * Makes zero calls to the Mailwoman parser, geocoder, or learned ranker.
 */

import { databaseRootPath, dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { isOpenStreetMapSource } from "@mailwoman/core/geocode"
import { WOF_ID_CEILING } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { tryParsingJSON } from "@mailwoman/core/values/json"
import { foldKeyText } from "@mailwoman/corpus/utils/address-key"
import { LicensePolicy, licenseVerdict } from "@mailwoman/license/policy"
import { addressPostcodeKey } from "@mailwoman/resolver-wof-sqlite/address/keys/postcode"
import { candidateQueryKeyFold } from "@mailwoman/resolver-wof-sqlite/candidate/key-fold"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	normalizeHouseNumberForKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import type { ExpectedComponents } from "#tools/eval-harness/correction/schema"

/**
 * Blinded adjudication row fields supplied to {@link BlindedRegisterLookup.lookup}.
 */
export interface BlindedAdjudicationQuery {
	readonly caseID?: string | null
	readonly input: string
	readonly country: string
	readonly expectedComponents?: ExpectedComponents | null
}

/**
 * Match table that produced one authoritative address-register candidate.
 */
export const BlindedAddressMatchBasis = {
	KeyPostcode: "key_postcode",
	KeyLocality: "key_locality",
	StreetPostcode: "street_postcode",
	StreetLocality: "street_locality",
	KeyRegion: "key_region",
} as const

export type BlindedAddressMatchBasis = (typeof BlindedAddressMatchBasis)[keyof typeof BlindedAddressMatchBasis]

/**
 * One zero-ODbL address-layer reference record surfaced beside a blinded adjudication row.
 */
export interface BlindedAddressRegisterCandidate {
	readonly register: "address_layer"
	readonly recordID: string
	readonly source: string
	readonly license: string | null
	readonly releaseDate: string
	readonly regionKey: string
	readonly country: string
	readonly number: string
	readonly unit: string | null
	readonly streetRaw: string
	readonly locality: string | null
	readonly region: string | null
	readonly postcode: string | null
	readonly lat: number
	readonly lon: number
	readonly matchBasis: BlindedAddressMatchBasis
}

/**
 * One zero-ODbL upstream Who's On First administrative reference record from `candidate.db`.
 */
export interface BlindedWOFCandidate {
	readonly register: "wof_candidate"
	readonly recordID: string
	readonly sprID: number
	readonly name: string
	readonly nameKey: string
	readonly placetype: string
	readonly country: string
	readonly lat: number | null
	readonly lon: number | null
	readonly population: number | null
	readonly parentNames: readonly string[]
	readonly matchedQuery: string
}

/**
 * Combined blinded reference lookup result for one adjudication row.
 */
export interface BlindedRegisterLookupResult {
	readonly caseID: string | null
	readonly input: string
	readonly country: string
	readonly addressCandidates: readonly BlindedAddressRegisterCandidate[]
	readonly wofCandidates: readonly BlindedWOFCandidate[]
	readonly consultedRegisters: readonly string[]
}

/**
 * Options controlling {@link openBlindedRegisterLookup} and {@link lookupBlindedAdjudicationRow}.
 */
export interface BlindedRegisterLookupOptions {
	readonly dataRoot?: PathBuilderLike
	readonly maxAddressCandidates?: number
	readonly maxWOFCandidates?: number
}

interface AddressIndexDoc {
	countries?: Record<string, { version?: string; manifest?: string }>
}

interface AddressManifestDoc {
	country?: string
	version?: string
	regions?: Array<{
		region?: string
		subdivision?: string | null
		lookup?: { path?: string }
		detail?: { path?: string }
	}>
}

interface AddressRegionHandleMeta {
	readonly regionKey: string
	readonly country: string
	readonly subdivision: string | null
	readonly releaseDate: string
	readonly lookupPath: string
	readonly detailPath: string
}

interface OpenAddressRegionDBs {
	readonly meta: AddressRegionHandleMeta
	readonly lookupDB: DatabaseClient<Record<string, never>>
	readonly detailDB: DatabaseClient<Record<string, never>>
	readonly allowedSourcesByID: Map<number, { name: string; license: string | null }>
}

interface AddressNameEntry {
	level?: string
	form?: string
	value?: string
}

const DEFAULT_MAX_ADDRESS_CANDIDATES = 10
const DEFAULT_MAX_WOF_CANDIDATES = 10

function isRegisterSourceZeroODbL(name: string, license: string | null): boolean {
	if (isOpenStreetMapSource(name)) return false

	if (/odbl|openstreetmap|\bosm\b|overture/iu.test(name)) return false

	const trimmedLicense = license?.trim() ?? ""

	if (!trimmedLicense.length) return true

	const verdict = licenseVerdict(trimmedLicense, LicensePolicy.ShareAlikeFree)

	return verdict.refusal == null && !verdict.mentionsShareAlike
}

function readExpectedComponent(components: ExpectedComponents | null | undefined, key: string): string | null {
	if (components == null) return null

	const raw = components[key]

	if (raw == null) return null

	const joined = Array.isArray(raw) ? raw.join(" ").trim() : raw.trim()

	return joined.length ? joined : null
}

function extractNamesLocalityAndRegion(namesJSON: string): { locality: string | null; region: string | null } {
	let locality: string | null = null
	let region: string | null = null

	const parsed = tryParsingJSON<AddressNameEntry[]>(namesJSON)

	if (Array.isArray(parsed)) {
		for (const entry of parsed) {
			const value = entry?.value?.trim()

			if (!value) continue

			if (entry.level === "locality" && (locality == null || entry.form === "postal" || entry.form === "written")) {
				locality = value
			} else if (entry.level === "region" && region == null) {
				region = value
			}
		}
	}

	return { locality, region }
}

function splitRawInputSegments(input: string): string[] {
	const segments = new Set<string>()
	const trimmed = input.trim()

	if (trimmed.length) {
		segments.add(trimmed)
	}

	for (const piece of trimmed.split(/[,\n;]+/u)) {
		const cleaned = piece.trim()

		if (cleaned.length >= 2) {
			segments.add(cleaned)
		}
	}

	return [...segments]
}

/**
 * Reusable read-only handle over dated zero-ODbL address layers and WOF `candidate.db`.
 *
 * Implements `Symbol.dispose` so callers release SQLite handles synchronously with `using`.
 */
export class BlindedRegisterLookup {
	readonly #regionsByCountry: Map<string, AddressRegionHandleMeta[]>
	readonly #openRegions = new Map<string, OpenAddressRegionDBs>()
	readonly #candidateDB: DatabaseClient<CandidateDatabase> | null
	readonly #foldCandidateKey: ((key: ReturnType<typeof normalizeLocalityForKey>) => string) | null
	readonly #countryIDByCode: Map<string, number>
	readonly #maxAddressCandidates: number
	readonly #maxWOFCandidates: number

	constructor(params: {
		regionsByCountry: Map<string, AddressRegionHandleMeta[]>
		candidateDB: DatabaseClient<CandidateDatabase> | null
		maxAddressCandidates: number
		maxWOFCandidates: number
	}) {
		this.#regionsByCountry = params.regionsByCountry
		this.#candidateDB = params.candidateDB
		this.#foldCandidateKey = params.candidateDB ? candidateQueryKeyFold(params.candidateDB) : null
		this.#countryIDByCode = new Map()
		this.#maxAddressCandidates = params.maxAddressCandidates
		this.#maxWOFCandidates = params.maxWOFCandidates

		if (this.#candidateDB != null) {
			const rows = this.#candidateDB.prepare("SELECT id, code FROM country_codes").all() as Array<{
				id: number
				code: string
			}>

			for (const row of rows) {
				this.#countryIDByCode.set(String(row.code ?? "").toUpperCase(), Number(row.id))
			}
		}
	}

	#openRegion(meta: AddressRegionHandleMeta): OpenAddressRegionDBs {
		const existing = this.#openRegions.get(meta.lookupPath)

		if (existing != null) return existing

		const lookupDB = new DatabaseClient<Record<string, never>>(meta.lookupPath, { readOnly: true })
		const detailDB = new DatabaseClient<Record<string, never>>(meta.detailPath, { readOnly: true })
		const allowedSourcesByID = new Map<number, { name: string; license: string | null }>()

		const sourceRows = lookupDB.prepare("SELECT source_id, name, license FROM source").all() as Array<{
			source_id: number
			name: string
			license: string | null
		}>

		for (const row of sourceRows) {
			const name = String(row.name ?? "")
			const license = typeof row.license === "string" ? row.license : null

			if (isRegisterSourceZeroODbL(name, license)) {
				allowedSourcesByID.set(Number(row.source_id), { name, license })
			}
		}

		const opened: OpenAddressRegionDBs = { meta, lookupDB, detailDB, allowedSourcesByID }

		this.#openRegions.set(meta.lookupPath, opened)

		return opened
	}

	#selectRegionsForQuery(country: string, expectedRegion: string | null): AddressRegionHandleMeta[] {
		const all = this.#regionsByCountry.get(country) ?? []

		if (!all.length || !expectedRegion) return all

		const upperRegion = expectedRegion.trim().toUpperCase()
		const targetSub = `${country}-${upperRegion}`

		const matching = all.filter(
			(meta) =>
				meta.subdivision?.toUpperCase() === targetSub ||
				meta.subdivision?.toUpperCase() === upperRegion ||
				meta.regionKey.toUpperCase() === targetSub
		)

		return matching.length ? matching : all
	}

	#lookupAddressRegisters(
		query: BlindedAdjudicationQuery,
		country: string,
		consulted: Set<string>
	): BlindedAddressRegisterCandidate[] {
		const components = query.expectedComponents
		const expectedRegion = readExpectedComponent(components, "region")
		const regions = this.#selectRegionsForQuery(country, expectedRegion)

		if (!regions.length) return []

		const rawStreet = [
			readExpectedComponent(components, "street_prefix"),
			readExpectedComponent(components, "street_prefix_particle"),
			readExpectedComponent(components, "street"),
			readExpectedComponent(components, "street_suffix"),
		]
			.filter((part): part is string => part != null)
			.join(" ")

		const rawNumber = readExpectedComponent(components, "house_number")
		const rawPostcode = readExpectedComponent(components, "postcode")

		const rawLocality =
			readExpectedComponent(components, "locality") ?? readExpectedComponent(components, "dependent_locality")

		if (!rawStreet && !rawPostcode && !rawLocality) return []

		const locale = streetLocaleForCountry(country)
		const streetKey = rawStreet ? normalizeStreetForKeyLocale(rawStreet, locale) || foldKeyText(rawStreet) : ""
		const numberKey = rawNumber ? normalizeHouseNumberForKey(rawNumber, locale) || rawNumber.trim() : ""

		const postcodeScope = rawPostcode
			? addressPostcodeKey(country, rawPostcode) || foldKeyText(rawPostcode).replaceAll(" ", "")
			: ""

		const localityScope = rawLocality ? normalizeLocalityForKey(rawLocality) || foldKeyText(rawLocality) : ""

		const candidates: BlindedAddressRegisterCandidate[] = []
		const seenRecordIDs = new Set<string>()

		for (const meta of regions) {
			if (candidates.length >= this.#maxAddressCandidates) break

			const handle = this.#openRegion(meta)

			if (!handle.allowedSourcesByID.size) continue

			consulted.add(`addresses:${meta.regionKey}:${meta.releaseDate}`)

			const matchedAddressIDs: Array<{ addressID: number; matchBasis: BlindedAddressMatchBasis }> = []
			const seenAddressIDs = new Set<number>()

			const addHits = (
				rows: Array<{ address_id: number; source_id: number }>,
				matchBasis: BlindedAddressMatchBasis
			): void => {
				for (const row of rows) {
					const addressID = Number(row.address_id)
					const sourceID = Number(row.source_id)

					if (!handle.allowedSourcesByID.has(sourceID) || seenAddressIDs.has(addressID)) continue

					seenAddressIDs.add(addressID)
					matchedAddressIDs.push({ addressID, matchBasis })

					if (matchedAddressIDs.length >= this.#maxAddressCandidates) break
				}
			}

			if (postcodeScope && streetKey && numberKey) {
				addHits(
					handle.lookupDB
						.prepare(
							"SELECT address_id, source_id FROM key_postcode WHERE scope = ? AND street = ? AND number = ? LIMIT ?"
						)
						.all(postcodeScope, streetKey, numberKey, this.#maxAddressCandidates) as Array<{
						address_id: number
						source_id: number
					}>,
					BlindedAddressMatchBasis.KeyPostcode
				)
			}

			if (matchedAddressIDs.length < this.#maxAddressCandidates && localityScope && streetKey && numberKey) {
				addHits(
					handle.lookupDB
						.prepare(
							"SELECT address_id, source_id FROM key_locality WHERE scope = ? AND street = ? AND number = ? LIMIT ?"
						)
						.all(localityScope, streetKey, numberKey, this.#maxAddressCandidates) as Array<{
						address_id: number
						source_id: number
					}>,
					BlindedAddressMatchBasis.KeyLocality
				)
			}

			if (matchedAddressIDs.length < this.#maxAddressCandidates && postcodeScope && streetKey) {
				addHits(
					handle.lookupDB
						.prepare("SELECT address_id, source_id FROM key_postcode WHERE scope = ? AND street = ? LIMIT ?")
						.all(postcodeScope, streetKey, this.#maxAddressCandidates) as Array<{
						address_id: number
						source_id: number
					}>,
					BlindedAddressMatchBasis.StreetPostcode
				)
			}

			if (matchedAddressIDs.length < this.#maxAddressCandidates && localityScope && streetKey) {
				addHits(
					handle.lookupDB
						.prepare("SELECT address_id, source_id FROM key_locality WHERE scope = ? AND street = ? LIMIT ?")
						.all(localityScope, streetKey, this.#maxAddressCandidates) as Array<{
						address_id: number
						source_id: number
					}>,
					BlindedAddressMatchBasis.StreetLocality
				)
			}

			if (matchedAddressIDs.length < this.#maxAddressCandidates && streetKey && numberKey) {
				addHits(
					handle.lookupDB
						.prepare("SELECT address_id, source_id FROM key_region WHERE street = ? AND number = ? LIMIT ?")
						.all(streetKey, numberKey, this.#maxAddressCandidates) as Array<{
						address_id: number
						source_id: number
					}>,
					BlindedAddressMatchBasis.KeyRegion
				)
			}

			for (const hit of matchedAddressIDs) {
				if (candidates.length >= this.#maxAddressCandidates) break

				const detail = handle.detailDB
					.prepare(
						"SELECT address_id, source_id, source_record_id, country, number, unit, street_raw, postcode, names, lat, lon " +
							"FROM address WHERE address_id = ? LIMIT 1"
					)
					.get(hit.addressID) as
					| {
							address_id: number
							source_id: number
							source_record_id: string
							country: string
							number: string
							unit: string | null
							street_raw: string
							postcode: string | null
							names: string
							lat: number
							lon: number
					  }
					| undefined

				if (detail == null) continue

				const sourceMeta = handle.allowedSourcesByID.get(Number(detail.source_id))

				if (sourceMeta == null) continue

				const recordID = `${sourceMeta.name}:${detail.source_record_id}`

				if (seenRecordIDs.has(recordID)) continue

				seenRecordIDs.add(recordID)

				const parsedNames = extractNamesLocalityAndRegion(String(detail.names ?? "[]"))

				candidates.push({
					register: "address_layer",
					recordID,
					source: sourceMeta.name,
					license: sourceMeta.license,
					releaseDate: meta.releaseDate,
					regionKey: meta.regionKey,
					country: String(detail.country ?? country).toUpperCase(),
					number: String(detail.number ?? ""),
					unit: typeof detail.unit === "string" ? detail.unit : null,
					streetRaw: String(detail.street_raw ?? ""),
					locality: parsedNames.locality,
					region: parsedNames.region,
					postcode: typeof detail.postcode === "string" ? detail.postcode : null,
					lat: Number(detail.lat),
					lon: Number(detail.lon),
					matchBasis: hit.matchBasis,
				})
			}
		}

		return candidates
	}

	#lookupWOFCandidates(
		query: BlindedAdjudicationQuery,
		country: string,
		consulted: Set<string>
	): BlindedWOFCandidate[] {
		if (this.#candidateDB == null) return []

		consulted.add("wof:candidate.db")

		const probeTerms: string[] = []
		const components = query.expectedComponents

		if (components != null) {
			for (const tag of ["locality", "dependent_locality", "subregion", "region", "postcode"] as const) {
				const value = readExpectedComponent(components, tag)

				if (value) {
					probeTerms.push(value)
				}
			}
		}

		if (!probeTerms.length) {
			probeTerms.push(...splitRawInputSegments(query.input))
		}

		const countryID = country !== "ZZ" ? this.#countryIDByCode.get(country) : undefined
		const candidates: BlindedWOFCandidate[] = []
		const seenSprIDs = new Set<number>()

		for (const term of probeTerms) {
			if (candidates.length >= this.#maxWOFCandidates) break

			const normalizedLocality = normalizeLocalityForKey(term)
			const foldedLocality = this.#foldCandidateKey ? this.#foldCandidateKey(normalizedLocality) : normalizedLocality
			const rawKeys = new Set<string>([foldedLocality, foldKeyText(term), term.trim().toLowerCase()])

			for (const key of rawKeys) {
				if (!key.length || candidates.length >= this.#maxWOFCandidates) continue

				const rows = (
					countryID != null
						? this.#candidateDB
								.prepare(
									"SELECT c.spr_id, c.name_key, c.name, pc.placetype, cc.code AS country_code, c.latitude, c.longitude, c.population " +
										"FROM candidate c " +
										"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
										"JOIN country_codes cc ON cc.id = c.country_id " +
										"WHERE c.name_key = ? AND c.country_id = ? AND c.spr_id > 0 AND c.spr_id < ? " +
										"ORDER BY c.neg_rank ASC LIMIT ?"
								)
								.all(key, countryID, WOF_ID_CEILING, this.#maxWOFCandidates)
						: this.#candidateDB
								.prepare(
									"SELECT c.spr_id, c.name_key, c.name, pc.placetype, cc.code AS country_code, c.latitude, c.longitude, c.population " +
										"FROM candidate c " +
										"JOIN placetype_codes pc ON pc.id = c.placetype_id " +
										"JOIN country_codes cc ON cc.id = c.country_id " +
										"WHERE c.name_key = ? AND c.spr_id > 0 AND c.spr_id < ? " +
										"ORDER BY c.neg_rank ASC LIMIT ?"
								)
								.all(key, WOF_ID_CEILING, this.#maxWOFCandidates)
				) as Array<{
					spr_id: number
					name_key: string
					name: string | null
					placetype: string
					country_code: string
					latitude: number | null
					longitude: number | null
					population: number | null
				}>

				for (const row of rows) {
					const sprID = Number(row.spr_id)

					if (seenSprIDs.has(sprID) || candidates.length >= this.#maxWOFCandidates) continue

					seenSprIDs.add(sprID)

					const ancestors = this.#candidateDB
						.prepare(
							"SELECT parent_name FROM candidate_ancestor WHERE spr_id = ? AND is_primary = 1 ORDER BY depth ASC LIMIT 3"
						)
						.all(sprID) as Array<{ parent_name: string }>

					candidates.push({
						register: "wof_candidate",
						recordID: `wof:${sprID}`,
						sprID,
						name: (typeof row.name === "string" && row.name.trim()) || String(row.name_key ?? ""),
						nameKey: String(row.name_key ?? ""),
						placetype: String(row.placetype ?? ""),
						country: String(row.country_code ?? country).toUpperCase(),
						lat: typeof row.latitude === "number" ? row.latitude : null,
						lon: typeof row.longitude === "number" ? row.longitude : null,
						population: typeof row.population === "number" ? row.population : null,
						parentNames: ancestors.map((anc) => String(anc.parent_name ?? "")).filter((name) => name.length > 0),
						matchedQuery: term,
					})
				}
			}
		}

		return candidates
	}

	/**
	 * Queries only installed dated zero-ODbL registers for one blinded adjudication row.
	 */
	lookup(query: BlindedAdjudicationQuery): BlindedRegisterLookupResult {
		const country = query.country.trim().toUpperCase() || "ZZ"
		const consulted = new Set<string>()
		const addressCandidates = this.#lookupAddressRegisters(query, country, consulted)
		const wofCandidates = this.#lookupWOFCandidates(query, country, consulted)

		return {
			caseID: query.caseID ?? null,
			input: query.input,
			country,
			addressCandidates,
			wofCandidates,
			consultedRegisters: [...consulted].toSorted(),
		}
	}

	[Symbol.dispose](): void {
		for (const opened of this.#openRegions.values()) {
			opened.lookupDB[Symbol.dispose]()
			opened.detailDB[Symbol.dispose]()
		}

		this.#openRegions.clear()
		this.#candidateDB?.[Symbol.dispose]()
	}
}

/**
 * Opens a reusable read-only {@link BlindedRegisterLookup} over `$MAILWOMAN_DATA_ROOT/db/addresses`
 * and `$MAILWOMAN_DATA_ROOT/db/wof/candidate.db`.
 */
export async function openBlindedRegisterLookup(
	options: BlindedRegisterLookupOptions = {}
): Promise<BlindedRegisterLookup> {
	const dataRoot = PathBuilder.from(options.dataRoot ?? dataRootPath())
	const dbRoot = databaseRootPath(dataRoot)
	const indexPath = dbRoot("addresses", "index.json")
	const regionsByCountry = new Map<string, AddressRegionHandleMeta[]>()

	if (await pathExists(indexPath)) {
		const indexDoc = await readLocalJSONFile<AddressIndexDoc>(indexPath)

		for (const [cc, entry] of Object.entries(indexDoc.countries ?? {}).toSorted(([a], [b]) => a.localeCompare(b))) {
			if (!entry.manifest) continue

			const manifestPath = dbRoot(entry.manifest)

			if (!(await pathExists(manifestPath))) continue

			const manifest = await readLocalJSONFile<AddressManifestDoc>(manifestPath)
			const upperCC = (manifest.country ?? cc).toUpperCase()
			const releaseDate = manifest.version ?? entry.version ?? "unknown"

			for (const region of manifest.regions ?? []) {
				if (!region.lookup?.path || !region.detail?.path) continue

				const lookupPath = dbRoot(region.lookup.path)
				const detailPath = dbRoot(region.detail.path)

				if (!(await pathExists(lookupPath)) || !(await pathExists(detailPath))) continue

				const meta: AddressRegionHandleMeta = {
					regionKey: (region.region ?? upperCC).toLowerCase(),
					country: upperCC,
					subdivision: region.subdivision ?? null,
					releaseDate,
					lookupPath: lookupPath.toString(),
					detailPath: detailPath.toString(),
				}

				const list = regionsByCountry.get(upperCC)

				if (list != null) {
					list.push(meta)
				} else {
					regionsByCountry.set(upperCC, [meta])
				}
			}
		}
	}

	const candidateDBPath = wofDatabaseRoot(dataRoot)("candidate.db")
	const hasCandidateDB = await pathExists(candidateDBPath)

	const candidateDB = hasCandidateDB ? new DatabaseClient<CandidateDatabase>(candidateDBPath, { readOnly: true }) : null

	return new BlindedRegisterLookup({
		regionsByCountry,
		candidateDB,
		maxAddressCandidates: options.maxAddressCandidates ?? DEFAULT_MAX_ADDRESS_CANDIDATES,
		maxWOFCandidates: options.maxWOFCandidates ?? DEFAULT_MAX_WOF_CANDIDATES,
	})
}

/**
 * Convenience one-shot lookup for a single blinded adjudication row.
 */
export async function lookupBlindedAdjudicationRow(
	query: BlindedAdjudicationQuery,
	options: BlindedRegisterLookupOptions = {}
): Promise<BlindedRegisterLookupResult> {
	using session = await openBlindedRegisterLookup(options)

	return session.lookup(query)
}
