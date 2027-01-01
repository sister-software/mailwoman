// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Unified Node autocomplete engine over local SQLite layers.
 *
 * It orchestrates `candidate.db`, `landmarks.db`, street tables, and address
 * layers via `@mailwoman/resolver/autocomplete`.
 *
 * It replaces the US-only `fst-en-us.bin` default across CLI, Photon, and eval tools.
 */

import { ObligationRefusal, parseDataPolicy } from "@mailwoman/license/refusals"
import { databaseRootPath, dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { AddressKeyPointLookup, type AddressPrefixHit } from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import { parseAddressLayerManifest, selectAddressLayerRegion } from "@mailwoman/resolver-wof-sqlite/address/keys/select"
import {
	CandidateDatabaseAutocomplete,
	type CandidateAutocompleteRunner,
} from "@mailwoman/resolver-wof-sqlite/candidate/autocomplete"
import {
	parseStreetIndex,
	parseStreetLayerManifest,
	selectStreetCountriesForPoint,
	selectStreetLayerRegions,
	type StreetIndex,
	type StreetLayerManifest,
} from "@mailwoman/resolver-wof-sqlite/labels/street/manifest"
import { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import {
	LANDMARK_BY_PREFIX_SQL,
	landmarkHitsFromRows,
	landmarkNameKey,
	type LandmarkNameTable,
} from "@mailwoman/resolver-wof-sqlite/landmark/rows"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import {
	routeAutocomplete,
	type AutocompleteRouterAdapters,
	type AutocompleteRouterOptions,
	type AutocompleteRouterResult,
	type UnifiedAutocompleteSuggestion,
} from "@mailwoman/resolver/autocomplete"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import { type PathBuilderLike, resolvePathBuilder } from "path-ts"

import { $public } from "#env"
import { openOSMStreets } from "#geocode/layers/osm"
import { isOSMFirstOrder, resolveDefaultSourceOrder, type SourceOrder } from "#geocode/options/source-order"

const AUTOCOMPLETE_H3_RESOLUTION = 5
const LANDMARK_PREFIX_SCAN_LIMIT = 80

/**
 * Options for opening {@linkcode NodeAutocompleteEngine}.
 */
export interface NodeAutocompleteEngineOptions {
	dataRoot?: PathBuilderLike
	candidateDB?: PathBuilderLike
	landmarksDB?: PathBuilderLike
	sourceOrder?: SourceOrder
	/**
	 * When true, skips OpenStreetMap street/address layers (in addition to `$MAILWOMAN_DATA_POLICY`).
	 */
	refuseODbL?: boolean
}

function envRefusesShareAlike(): boolean {
	return parseDataPolicy($public.MAILWOMAN_DATA_POLICY).includes(ObligationRefusal.ShareAlike)
}

function wrapDatabaseClient(db: DatabaseClient<Record<string, unknown>>): CandidateAutocompleteRunner {
	return {
		query: async <Row>(sql: string, params: readonly (string | number | null)[] = []) =>
			db.prepare(sql).all(...params) as Row[],
	}
}

/**
 * Local Node worldwide multi-layer autocomplete engine.
 *
 * Implements `Disposable`; take with `using engine = await NodeAutocompleteEngine.open(...)`.
 */
export class NodeAutocompleteEngine implements Disposable {
	readonly #dataRoot: PathBuilderLike
	readonly #candidateDB: DatabaseClient<Record<string, unknown>>
	readonly #candidateAutocomplete: CandidateDatabaseAutocomplete
	readonly #landmarksDB: DatabaseClient<Record<string, unknown>> | null
	readonly #osmStreets: StreetTableCentroidLookup | null
	readonly #streetIndex: StreetIndex | null
	readonly #sourceOrder: SourceOrder
	readonly #refuseODbL: boolean
	readonly #streetManifests = new Map<string, StreetLayerManifest | null>()
	readonly #streetTables = new Map<string, StreetTableCentroidLookup>()
	readonly #addressLookups = new Map<
		string,
		{ db: DatabaseClient<Record<string, unknown>>; lookup: AddressKeyPointLookup }
	>()

	private constructor(params: {
		dataRoot: PathBuilderLike
		candidateDB: DatabaseClient<Record<string, unknown>>
		landmarksDB: DatabaseClient<Record<string, unknown>> | null
		osmStreets: StreetTableCentroidLookup | null
		streetIndex: StreetIndex | null
		sourceOrder: SourceOrder
		refuseODbL: boolean
	}) {
		this.#dataRoot = params.dataRoot
		this.#candidateDB = params.candidateDB
		this.#candidateAutocomplete = new CandidateDatabaseAutocomplete(wrapDatabaseClient(params.candidateDB))
		this.#landmarksDB = params.landmarksDB
		this.#osmStreets = params.osmStreets
		this.#streetIndex = params.streetIndex
		this.#sourceOrder = params.sourceOrder
		this.#refuseODbL = params.refuseODbL
	}

	/**
	 * Opens the local worldwide autocomplete engine against `$MAILWOMAN_DATA_ROOT`.
	 */
	static async open(options: NodeAutocompleteEngineOptions = {}): Promise<NodeAutocompleteEngine> {
		const dataRoot = options.dataRoot ?? dataRootPath()
		const candidatePath = options.candidateDB ?? wofDatabaseRoot(dataRoot)("candidate.db")

		if (!(await pathExists(candidatePath))) {
			throw new Error(`Candidate gazetteer database not found at ${candidatePath}.`)
		}

		const candidateDB = new DatabaseClient<Record<string, unknown>>(candidatePath, { readOnly: true })
		const refuseODbL = Boolean(options.refuseODbL) || envRefusesShareAlike()
		const sourceOrder = resolveDefaultSourceOrder({ explicit: options.sourceOrder })

		const landmarksPath = options.landmarksDB ?? databaseRootPath(dataRoot)("poi", "landmarks.db")

		const landmarksDB = (await pathExists(landmarksPath))
			? new DatabaseClient<Record<string, unknown>>(landmarksPath, { readOnly: true })
			: null

		let streetIndex: StreetIndex | null = null
		const streetIndexPath = databaseRootPath(dataRoot)("streets", "index.json")

		if (await pathExists(streetIndexPath)) {
			try {
				streetIndex = parseStreetIndex(await readLocalJSONFile(streetIndexPath))
			} catch {
				streetIndex = null
			}
		}

		let osmStreets: StreetTableCentroidLookup | null = null

		if (!refuseODbL) {
			try {
				osmStreets = await openOSMStreets(dataRoot)
			} catch {
				osmStreets = null
			}
		}

		return new NodeAutocompleteEngine({
			dataRoot,
			candidateDB,
			landmarksDB,
			osmStreets,
			streetIndex,
			sourceOrder,
			refuseODbL,
		})
	}

	/**
	 * Answers one partial query through the shared deterministic query-shape router.
	 */
	async suggest(query: string, options: AutocompleteRouterOptions = {}): Promise<AutocompleteRouterResult> {
		const refuseODbL = Boolean(options.refuseODbL) || this.#refuseODbL

		const adapters: AutocompleteRouterAdapters = {
			places: async ({ text, limit, near, zoom, country }) => {
				const hits = await this.#candidateAutocomplete.suggest(text, {
					limit,
					...(near ? { near } : {}),
					...(typeof zoom === "number" ? { zoom } : {}),
					...(country ? { country } : {}),
				})

				return hits.map((hit) => ({
					id: hit.id,
					value: hit.value,
					label: hit.label,
					subtitle: hit.subtitle,
					kind: hit.placetype === "postalcode" ? "postcode" : "place",
					placetype: hit.placetype,
					...(hit.country ? { country: hit.country } : {}),
					lat: hit.lat,
					lon: hit.lon,
					score: hit.rank,
					...(hit.matchedAlias ? { matchedAlias: hit.matchedAlias } : {}),
					source: "whosonfirst",
					action: "select",
				}))
			},

			postcodes: async ({ prefix, limit, near, zoom, country }) => {
				const hits = await this.#candidateAutocomplete.suggest(prefix, {
					limit,
					onlyPostcodes: true,
					...(near ? { near } : {}),
					...(typeof zoom === "number" ? { zoom } : {}),
					...(country ? { country } : {}),
				})

				return hits.map((hit) => ({
					id: hit.id,
					value: hit.value,
					label: hit.label,
					subtitle: hit.subtitle,
					kind: "postcode",
					placetype: hit.placetype,
					...(hit.country ? { country: hit.country } : {}),
					lat: hit.lat,
					lon: hit.lon,
					score: hit.rank,
					source: "whosonfirst",
					action: "select",
				}))
			},

			streets: async ({ prefix, places, near, country, limit, refuseODbL: skipOSM }) => {
				const h3Cell = near ? shortCellToInt(latLngToCell(near.lat, near.lon, AUTOCOMPLETE_H3_RESOLUTION)) : undefined

				const streetQuery = {
					prefix,
					...(places?.length ? { places } : {}),
					...(typeof h3Cell === "number" ? { h3Cell } : {}),
					...(near ? { near } : {}),
					...(country ? { country } : {}),
					limit,
				}

				const allowOSM = !skipOSM && !refuseODbL && this.#osmStreets !== null

				const formatHits = (
					hits: ReturnType<StreetTableCentroidLookup["findStreetPrefixes"]>,
					source: string,
					fromOSM: boolean
				): UnifiedAutocompleteSuggestion[] =>
					hits.map((hit) => ({
						id: hit.streetID,
						value: hit.name,
						label: country ? `${hit.name}, ${country}` : hit.name,
						subtitle: country ? `street · ${country}` : "street",
						kind: "street",
						placetype: "street",
						...(country ? { country } : {}),
						lat: hit.lat,
						lon: hit.lon,
						score: 5 + Math.min(1, Math.log10(Math.max(10, hit.meters)) / 5),
						source,
						fromOSM,
						action: "select",
					}))

				if (isOSMFirstOrder(this.#sourceOrder) && allowOSM) {
					const osmHits = this.#osmStreets!.findStreetPrefixes(streetQuery)

					if (osmHits.length) {
						return { suggestions: formatHits(osmHits, this.#osmStreets!.source, true), usesOSM: true }
					}
				}

				const permissiveTables = await this.#permissiveStreetTables({ country, near })

				for (const table of permissiveTables) {
					const hits = table.findStreetPrefixes(streetQuery)

					if (hits.length) {
						return { suggestions: formatHits(hits, table.source, false), usesOSM: false }
					}
				}

				if (allowOSM) {
					const osmHits = this.#osmStreets!.findStreetPrefixes(streetQuery)

					if (osmHits.length) {
						return { suggestions: formatHits(osmHits, this.#osmStreets!.source, true), usesOSM: true }
					}
				}

				return { suggestions: [], usesOSM: false }
			},

			crossings: async ({ firstStreet, secondPrefix, places, near, country, limit, refuseODbL: skipOSM }) => {
				const h3Cell = near ? shortCellToInt(latLngToCell(near.lat, near.lon, AUTOCOMPLETE_H3_RESOLUTION)) : undefined

				const crossingQuery = {
					firstStreet,
					secondPrefix,
					...(places?.length ? { places } : {}),
					...(typeof h3Cell === "number" ? { h3Cell } : {}),
					...(near ? { near } : {}),
					...(country ? { country } : {}),
					limit,
				}

				const allowOSM = !skipOSM && !refuseODbL && this.#osmStreets !== null

				const formatHits = (
					hits: ReturnType<StreetTableCentroidLookup["findCrossingCompletions"]>,
					source: string,
					fromOSM: boolean
				): UnifiedAutocompleteSuggestion[] =>
					hits.map((hit) => {
						const name = `${hit.firstStreet} & ${hit.secondStreet}`

						return {
							id: hit.crossingID,
							value: name,
							label: country ? `${name}, ${country}` : name,
							subtitle: country ? `intersection · ${country}` : "intersection",
							kind: "intersection",
							placetype: "intersection",
							...(country ? { country } : {}),
							lat: hit.lat,
							lon: hit.lon,
							score: 6 + Math.min(0.5, hit.nodes * 0.1),
							source,
							fromOSM,
							action: "select",
						}
					})

				if (isOSMFirstOrder(this.#sourceOrder) && allowOSM) {
					const osmHits = this.#osmStreets!.findCrossingCompletions(crossingQuery)

					if (osmHits.length) {
						return { suggestions: formatHits(osmHits, this.#osmStreets!.source, true), usesOSM: true }
					}
				}

				const permissiveTables = await this.#permissiveStreetTables({ country, near })

				for (const table of permissiveTables) {
					const hits = table.findCrossingCompletions(crossingQuery)

					if (hits.length) {
						return { suggestions: formatHits(hits, table.source, false), usesOSM: false }
					}
				}

				if (allowOSM) {
					const osmHits = this.#osmStreets!.findCrossingCompletions(crossingQuery)

					if (osmHits.length) {
						return { suggestions: formatHits(osmHits, this.#osmStreets!.source, true), usesOSM: true }
					}
				}

				return { suggestions: [], usesOSM: false }
			},

			addresses: async ({ houseNumber, streetPrefix, placeHint, places, near, country, limit }) => {
				if (!country) return { suggestions: [], usesOSM: false }

				const hits = await this.#findLocalAddressPrefixes({
					country,
					houseNumber,
					streetPrefix,
					locality: placeHint ?? null,
					places,
					near,
					limit,
				})

				return {
					usesOSM: false,
					suggestions: hits.map((hit, idx) => {
						const value = `${hit.number} ${hit.street}`
						const context = [hit.locality, country].filter((part): part is string => Boolean(part)).join(", ")

						return {
							id: 0,
							value,
							label: context ? `${value}, ${context}` : value,
							subtitle: context ? `address · ${context}` : "address",
							kind: "address",
							placetype: "address",
							country,
							lat: hit.lat,
							lon: hit.lon,
							score: 6.2 - idx * 0.05,
							source: hit.source,
							fromOSM: false,
							action: "select",
						}
					}),
				}
			},

			landmarks: async ({ prefix, country, limit }) => {
				if (!this.#landmarksDB) return { suggestions: [], usesOSM: false }

				const key = landmarkNameKey(prefix)

				if (!key || key.length < 2) return { suggestions: [], usesOSM: false }

				const rows = await wrapDatabaseClient(this.#landmarksDB).query<LandmarkNameTable>(LANDMARK_BY_PREFIX_SQL, [
					key,
					`${key}\uFFFD`,
					LANDMARK_PREFIX_SCAN_LIMIT,
				])

				if (!rows.length) return { suggestions: [], usesOSM: false }

				const bestByQID = new Map<string, LandmarkNameTable>()

				for (const row of rows) {
					if (row.code && row.code !== prefix.trim()) continue

					const existing = bestByQID.get(row.qid)

					if (
						!existing ||
						row.sitelinks > existing.sitelinks ||
						(row.sitelinks === existing.sitelinks && row.is_primary > existing.is_primary)
					) {
						bestByQID.set(row.qid, row)
					}
				}

				const sorted = [...bestByQID.values()]
					.toSorted((a, b) => b.sitelinks - a.sitelinks || b.is_primary - a.is_primary)
					.slice(0, limit)

				const hits = landmarkHitsFromRows(sorted, prefix)

				return {
					usesOSM: false,
					suggestions: hits
						.filter((hit) => hit.sitelinks >= 10 || (country && hit.country === country))
						.map((hit) => ({
							id: 0,
							value: hit.name,
							label: hit.country ? `${hit.name}, ${hit.country}` : hit.name,
							subtitle: hit.country ? `${hit.kind} · ${hit.country}` : hit.kind,
							kind: "landmark",
							placetype: hit.kind,
							...(hit.country ? { country: hit.country } : {}),
							lat: hit.lat,
							lon: hit.lon,
							score: 2.6 + Math.log10(hit.sitelinks + 1) * 1.1,
							source: "wikidata",
							fromOSM: false,
							action: "select",
						})),
				}
			},
		}

		return routeAutocomplete(query, adapters, { ...options, refuseODbL })
	}

	async #permissiveStreetTables(scope: {
		country?: string
		near?: { lat: number; lon: number }
	}): Promise<StreetTableCentroidLookup[]> {
		if (!this.#streetIndex) return []

		const countries = scope.country
			? this.#streetIndex.countries[scope.country.toUpperCase()]
				? [scope.country.toUpperCase()]
				: []
			: scope.near
				? selectStreetCountriesForPoint(this.#streetIndex, scope.near)
				: []

		const out: StreetTableCentroidLookup[] = []

		for (const code of countries) {
			const entry = this.#streetIndex.countries[code]

			if (!entry) continue

			let manifest = this.#streetManifests.get(code)

			if (manifest === undefined) {
				const manifestPath = resolvePathBuilder(databaseRootPath(this.#dataRoot), entry.manifest)

				manifest = (await pathExists(manifestPath))
					? parseStreetLayerManifest(await readLocalJSONFile(manifestPath))
					: null

				this.#streetManifests.set(code, manifest)
			}

			if (!manifest) continue

			const regions = selectStreetLayerRegions(manifest, { point: scope.near ?? null })

			for (const region of regions) {
				const filePath = resolvePathBuilder(databaseRootPath(this.#dataRoot), region.file.path).toString()
				let table = this.#streetTables.get(filePath)

				if (!table && (await pathExists(filePath))) {
					table = new StreetTableCentroidLookup(filePath, { source: manifest.source, release: manifest.release })
					this.#streetTables.set(filePath, table)
				}

				if (table) {
					out.push(table)
				}
			}
		}

		return out
	}

	async #findLocalAddressPrefixes(query: {
		country: string
		houseNumber: string
		streetPrefix: string
		locality: string | null
		places?: readonly number[]
		near?: { lat: number; lon: number }
		limit: number
	}): Promise<AddressPrefixHit[]> {
		const cc = query.country.toLowerCase()
		const countryDir = databaseRootPath(this.#dataRoot)("addresses", cc)
		const manifestPath = countryDir("manifest.json")

		if (!(await pathExists(manifestPath))) return []

		const manifest = parseAddressLayerManifest(await readLocalJSONFile(manifestPath))

		if (!manifest) return []

		const region = selectAddressLayerRegion(manifest, { point: query.near ?? null })

		if (!region) return []

		const lookupPath = resolvePathBuilder(databaseRootPath(this.#dataRoot), region.lookup.path).toString()
		let cached = this.#addressLookups.get(lookupPath)

		if (!cached) {
			if (!(await pathExists(lookupPath))) return []

			const db = new DatabaseClient<Record<string, unknown>>(lookupPath, { readOnly: true })
			const lookup = new AddressKeyPointLookup(wrapDatabaseClient(db), { country: manifest.country })

			cached = { db, lookup }
			this.#addressLookups.set(lookupPath, cached)
		}

		return cached.lookup.findAddressPrefixes({
			houseNumber: query.houseNumber,
			streetPrefix: query.streetPrefix,
			locality: query.locality,
			...(query.places?.length ? { placeIDs: query.places } : {}),
			...(query.near ? { near: query.near } : {}),
			limit: query.limit,
		})
	}

	[Symbol.dispose](): void {
		this.#candidateDB[Symbol.dispose]()
		this.#landmarksDB?.[Symbol.dispose]()
		this.#osmStreets?.[Symbol.dispose]()

		for (const table of this.#streetTables.values()) {
			table[Symbol.dispose]()
		}

		this.#streetTables.clear()

		for (const entry of this.#addressLookups.values()) {
			entry.db[Symbol.dispose]()
		}

		this.#addressLookups.clear()
	}
}
