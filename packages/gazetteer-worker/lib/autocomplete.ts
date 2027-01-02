// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Ranked prefix autocomplete over `.anct` v2/v3 partitions and `candidate.db`.
 *
 * It consults the optional `.anct` fast path first for prominent places worldwide.
 * It opens `candidate.db` lazily only when `.anct` doesn't fill the requested limit.
 */

import type { PlaceAutocompleteIndex } from "@mailwoman/browser-runtime/autocomplete-index"
import { ConsoleLogger } from "@mailwoman/logger"
import {
	type CandidateAutocompleteMetadataCache,
	CandidateDatabaseAutocomplete,
	type CandidateAutocompleteQueryOptions,
} from "@mailwoman/resolver-wof-sqlite/candidate/autocomplete"
import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { AUTOCOMPLETE_DEFAULT_LIMIT, AUTOCOMPLETE_MAX_LIMIT } from "@mailwoman/resolver-wof-wasm/remote/autocomplete"
import type { AutocompleteSuggestion } from "@mailwoman/sdk/wire/autocomplete"

/**
 * Options for {@linkcode CandidateAutocompleteLookup}.
 */
export interface CandidateAutocompleteLookupOptions {
	/**
	 * Optional partitioned `.anct` fast-path index cached in isolate memory.
	 */
	ancestrieIndex?: PlaceAutocompleteIndex | null
	/**
	 * Optional pure-data isolate cache for static `candidate.db` dictionaries and schema flags.
	 */
	metadataCache?: CandidateAutocompleteMetadataCache
	/**
	 * Maximum parallel `candidate_ancestor` queries issued per batch on R2 fallback.
	 */
	ancestorParallelism?: number
}

/**
 * Clamps a caller-provided limit into `[1, AUTOCOMPLETE_MAX_LIMIT]`.
 */
export function clampAutocompleteLimit(limit: number | undefined): number {
	if (typeof limit !== "number" || !Number.isFinite(limit)) return AUTOCOMPLETE_DEFAULT_LIMIT

	return Math.min(AUTOCOMPLETE_MAX_LIMIT, Math.max(1, Math.trunc(limit)))
}

/**
 * Answers ranked, parent-disambiguated prefix autocomplete queries from `.anct` and `candidate.db`.
 */
export class CandidateAutocompleteLookup {
	readonly #openDatabase: () => Promise<RangeDatabase>
	readonly #ancestrieIndex: PlaceAutocompleteIndex | null
	readonly #metadataCache: CandidateAutocompleteMetadataCache | undefined
	readonly #ancestorParallelism: number | undefined
	#candidatePromise: Promise<CandidateDatabaseAutocomplete> | null = null

	constructor(
		database: RangeDatabase | (() => Promise<RangeDatabase>),
		options: CandidateAutocompleteLookupOptions = {}
	) {
		this.#openDatabase = typeof database === "function" ? database : () => Promise.resolve(database)
		this.#ancestrieIndex = options.ancestrieIndex ?? null
		this.#metadataCache = options.metadataCache
		this.#ancestorParallelism = options.ancestorParallelism
	}

	#getCandidate(): Promise<CandidateDatabaseAutocomplete> {
		this.#candidatePromise ??= this.#openDatabase()
			.then(
				(database) =>
					new CandidateDatabaseAutocomplete(database, {
						...(this.#metadataCache ? { metadataCache: this.#metadataCache } : {}),
						...(typeof this.#ancestorParallelism === "number"
							? { ancestorParallelism: this.#ancestorParallelism }
							: {}),
					})
			)
			.catch((error: unknown) => {
				this.#candidatePromise = null
				throw error
			})

		return this.#candidatePromise
	}

	async suggest(
		query: string,
		limitOrOptions?: number | CandidateAutocompleteQueryOptions
	): Promise<AutocompleteSuggestion[]> {
		const trimmed = query.trim()

		if (!trimmed) return []

		const options: CandidateAutocompleteQueryOptions =
			typeof limitOrOptions === "number" ? { limit: limitOrOptions } : (limitOrOptions ?? {})

		const cappedLimit = clampAutocompleteLimit(options.limit)
		const isNumeric = /^\d[\d\s-]*$/u.test(trimmed)

		// Fast path: `.anct` v2/v3 covers prominent worldwide places in 1 cached partition read.
		if (this.#ancestrieIndex && !options.onlyPostcodes && !isNumeric) {
			try {
				const fastHits = await this.#ancestrieIndex.query(trimmed, cappedLimit, {
					...(options.near ? { near: options.near } : {}),
					...(typeof options.zoom === "number" ? { zoom: options.zoom } : {}),
					...(options.country ? { country: options.country } : {}),
				})

				if (fastHits.length >= cappedLimit) {
					return fastHits.map((hit) => {
						const primary =
							hit.matchedAlias && hit.matchedAlias.toLowerCase() !== hit.name.toLowerCase()
								? `${hit.name} (${hit.matchedAlias})`
								: hit.name

						const context = hit.parents || (hit.placetype !== "country" ? hit.country : "")
						const label = context ? `${primary}, ${context}` : primary
						const subtitle = context ? `${hit.placetype} · ${context}` : hit.placetype

						return {
							id: hit.id,
							value: hit.name,
							label,
							subtitle,
							kind: "place",
							placetype: hit.placetype,
							...(hit.country ? { country: hit.country } : {}),
							lat: hit.latitude,
							lon: hit.longitude,
							rank: hit.rank,
							...(hit.matchedAlias ? { matchedAlias: hit.matchedAlias } : {}),
							source: "whosonfirst",
							action: "select",
						}
					})
				}
			} catch (error) {
				ConsoleLogger.prefix("autocomplete").error(
					{ err: error },
					"Autocomplete .anct partition failed, falling back to candidate.db"
				)
			}
		}

		const candidate = await this.#getCandidate()
		const matches = await candidate.suggest(trimmed, { ...options, limit: cappedLimit })

		return matches.map((match) => ({
			id: match.id,
			value: match.value,
			label: match.label,
			subtitle: match.subtitle,
			kind: match.placetype === "postalcode" ? "postcode" : "place",
			placetype: match.placetype,
			...(match.country ? { country: match.country } : {}),
			lat: match.lat,
			lon: match.lon,
			rank: match.rank,
			...(match.matchedAlias ? { matchedAlias: match.matchedAlias } : {}),
			source: "whosonfirst",
			action: "select",
		}))
	}
}
