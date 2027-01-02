// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds the place autocomplete index from the candidate gazetteer: the primary-name
 *   places above a population floor, with every country and region regardless of population,
 *   written as one sealed ancestrie per leading character of the folded name under
 *   `autocomplete/<generation>/` beside a manifest.
 *
 *   The payload of every entry is what `mailwoman/browser-runtime/autocomplete-index` reads back.
 */

import { AncestrieBuilder, type AncestrieEntry } from "@mailwoman/ancestrie"
import {
	type AutocompleteIndexManifest,
	autocompletePartitionOf,
	autocompleteTokens,
	type PlaceSuggestionPayload,
} from "@mailwoman/browser-runtime/autocomplete-index"
import { AUTOCOMPLETE_INDEX_EXTENSION } from "@mailwoman/browser-runtime/resources"
import {
	REGION_AND_COARSER_PLACETYPES,
	SUB_LOCALITY_PLACETYPES,
} from "@mailwoman/gazetteer/whosonfirst/placetypes/specificity"
import { makeDirectories, writeLocalFile, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { isoSeconds } from "@mailwoman/sdk/values/time"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import type { PathBuilderLike } from "path-ts"
import { resolvePathBuilder } from "path-ts"

/**
 * One place the index holds, read from the candidate table with its ancestors.
 */
export interface AutocompletePlace {
	sprID: number
	name: string
	nameKey: string
	placetype: string
	country: string
	latitude: number
	longitude: number
	/**
	 * The resolver's rank, ascending, as the candidate table stores it.
	 */
	negRank: number
	/**
	 * The display chain from the parent upward, as {@linkcode parentChain} reads it from the ancestors.
	 */
	parents: string[]
	/**
	 * Optional native-script and exonym aliases indexed alongside `nameKey`.
	 *
	 * Each alias holds its folded `nameKey` and `display` surface.
	 */
	aliases?: ReadonlyArray<{ nameKey: string; display: string }>
}

/**
 * The placetypes indexed regardless of population: the region rung and everything coarser,
 * as the Who's On First placetype order in `@mailwoman/core` ranks them.
 */
export const PLACETYPES_ALWAYS_INDEXED: ReadonlySet<string> = REGION_AND_COARSER_PLACETYPES

/**
 * One ancestor as `candidate_ancestor` lists it, from the parent upward.
 */
export interface PlaceAncestor {
	name: string
	placetype: string
}

/**
 * What a suggestion shows after the place: its locality when the place sits below one,
 * then its region or macroregion and its country, each name once.
 *
 * The ancestor table lists every placetype on the way up, boroughs and counties included.
 * London's row lists eight boroughs before England, so the chain keeps the region rung
 * and coarser, as the Who's On First placetype order ranks them, and drops the rest.
 */
export function parentChain(placetype: string, ancestors: readonly PlaceAncestor[]): string[] {
	const chain: string[] = []

	for (const ancestor of ancestors) {
		const shown =
			REGION_AND_COARSER_PLACETYPES.has(ancestor.placetype) ||
			(ancestor.placetype === "locality" && SUB_LOCALITY_PLACETYPES.has(placetype))

		if (shown && !chain.includes(ancestor.name)) {
			chain.push(ancestor.name)
		}
	}

	return chain
}

/**
 * The default population floor (`5000`) admitting mid-sized towns worldwide.
 * Countries and regions enter regardless of population.
 */
export const DEFAULT_POPULATION_FLOOR = 5000

/**
 * The directory under the staged root the files are written to, the first segment of their published key.
 */
export const AUTOCOMPLETE_DIRECTORY = "autocomplete"

/**
 * Builds the trie payload for one place, including any alias display forms that differ from `place.name`.
 */
function buildPlacePayload(place: AutocompletePlace): PlaceSuggestionPayload {
	const aliasDisplayMap: Record<string, string> = {}

	if (place.aliases?.length) {
		for (const alias of place.aliases) {
			const aliasTokens = autocompleteTokens(alias.nameKey)

			if (!aliasTokens.length) continue

			const joined = aliasTokens.join(" ")

			if (alias.display && alias.display.toLowerCase() !== place.name.toLowerCase()) {
				aliasDisplayMap[joined] = alias.display
			}
		}
	}

	return {
		i: place.sprID,
		n: place.name,
		t: place.placetype,
		c: place.country,
		y: place.latitude,
		x: place.longitude,
		p: place.parents.join(", "),
		...(Object.keys(aliasDisplayMap).length ? { a: aliasDisplayMap } : {}),
	}
}

/**
 * The trie entry for one place's primary name, or null when its folded name has no token.
 *
 * The rank is the resolver's rank negated, so a stronger candidate sorts first
 * in the trie as it does in the resolver.
 */
export function autocompleteEntry(place: AutocompletePlace, ordinal: number): AncestrieEntry | null {
	const tokens = autocompleteTokens(place.nameKey)

	if (!tokens.length) return null

	return { tokens, id: ordinal, parentIDs: [], rank: -place.negRank, payload: buildPlacePayload(place) }
}

/**
 * Returns every trie entry for one place within one partition.
 *
 * It includes the primary name plus any aliases whose first token lands in that partition.
 */
export function autocompleteEntriesForPartition(
	place: AutocompletePlace,
	ordinal: number,
	partition: string
): AncestrieEntry[] {
	const payload = buildPlacePayload(place)
	const seenSurfaces = new Set<string>()
	const out: AncestrieEntry[] = []

	const addSurface = (nameKey: string): void => {
		const tokens = autocompleteTokens(nameKey)

		if (!tokens.length) return

		if (autocompletePartitionOf(tokens[0]!) !== partition) return

		const key = tokens.join("\u0000")

		if (seenSurfaces.has(key)) return
		seenSurfaces.add(key)
		out.push({ tokens, id: ordinal, parentIDs: [], rank: -place.negRank, payload })
	}

	addSurface(place.nameKey)

	for (const alias of place.aliases ?? []) {
		addSurface(alias.nameKey)
	}

	return out
}

/**
 * Groups places by every partition file their primary name or aliases select.
 * The returned map is sorted in partition order.
 */
export function groupPlacesByPartition(places: Iterable<AutocompletePlace>): Map<string, AutocompletePlace[]> {
	const groups = new Map<string, AutocompletePlace[]>()

	for (const place of places) {
		const partitions = new Set<string>()
		const [primaryFirst] = autocompleteTokens(place.nameKey)

		if (primaryFirst) {
			partitions.add(autocompletePartitionOf(primaryFirst))
		}

		for (const alias of place.aliases ?? []) {
			const [aliasFirst] = autocompleteTokens(alias.nameKey)

			if (aliasFirst) {
				partitions.add(autocompletePartitionOf(aliasFirst))
			}
		}

		for (const partition of partitions) {
			const group = groups.get(partition)

			if (group) {
				group.push(place)
			} else {
				groups.set(partition, [place])
			}
		}
	}

	return new Map([...groups.entries()].toSorted(([a], [b]) => a.localeCompare(b)))
}

/**
 * Maximum native-script/exonym aliases attached per place so prominent cities remain compact.
 */
const MAX_ALIASES_PER_PLACE = 8

/**
 * Reads indexable places from a candidate database.
 *
 * It selects primary rows reaching `floor`, plus every country and region, with ancestors and aliases.
 */
export async function readAutocompletePlaces(
	candidateDB: PathBuilderLike,
	floor = DEFAULT_POPULATION_FLOOR
): Promise<AutocompletePlace[]> {
	using db = await openBuiltClient(candidateDB)

	const always = [...PLACETYPES_ALWAYS_INDEXED].map((placetype) => `'${placetype}'`).join(", ")

	const rows = db
		.prepare(
			`SELECT c.spr_id, c.name, c.name_key, p.placetype, k.code AS country, c.latitude, c.longitude, c.neg_rank
			 FROM candidate c
			 JOIN placetype_codes p ON p.id = c.placetype_id
			 JOIN country_codes k ON k.id = c.country_id
			 WHERE c.is_primary = 1 AND c.latitude IS NOT NULL AND c.longitude IS NOT NULL
			   AND (c.population >= ? OR p.placetype IN (${always}))
			 ORDER BY c.neg_rank ASC`
		)
		.all(floor)

	const ancestors = db.prepare(
		`SELECT a.parent_name, p.placetype FROM candidate_ancestor a
		 JOIN placetype_codes p ON p.id = a.parent_placetype_id
		 WHERE a.spr_id = ? ORDER BY a.depth`
	)

	const seen = new Set<number>()
	const places: AutocompletePlace[] = []
	const bySPRID = new Map<number, AutocompletePlace>()

	for (const row of rows) {
		const sprID = Number(row["spr_id"])

		if (seen.has(sprID)) continue

		seen.add(sprID)

		const placetype = String(row["placetype"])

		const lineage = ancestors
			.all(sprID)
			.map((parent) => ({ name: String(parent["parent_name"]), placetype: String(parent["placetype"]) }))

		const place: AutocompletePlace = {
			sprID,
			name: String(row["name"]),
			nameKey: String(row["name_key"]),
			placetype,
			country: String(row["country"]),
			latitude: Number(row["latitude"]),
			longitude: Number(row["longitude"]),
			negRank: Number(row["neg_rank"]),
			parents: parentChain(placetype, lineage),
		}

		places.push(place)
		bySPRID.set(sprID, place)
	}

	// Collect preferred, native-script, and exonym aliases for the admitted places in one scan.
	const aliasRows = db
		.prepare(
			`SELECT c.spr_id, c.name, c.name_key, c.name_role, c.name_kind
			 FROM candidate c
			 JOIN placetype_codes p ON p.id = c.placetype_id
			 WHERE c.is_primary = 0
			   AND c.name_key IS NOT NULL
			   AND (c.population >= ? OR p.placetype IN (${always}))
			   AND (c.name_kind IN ('preferred', 'exonym') OR c.name_role = 'foreign-script')`
		)
		.all(floor)

	const aliasLists = new Map<number, Array<{ nameKey: string; display: string }>>()

	for (const row of aliasRows) {
		const sprID = Number(row["spr_id"])
		const place = bySPRID.get(sprID)

		if (!place) continue

		const aliasKey = String(row["name_key"])

		if (!aliasKey || aliasKey === place.nameKey) continue

		let list = aliasLists.get(sprID)

		if (!list) {
			list = []
			aliasLists.set(sprID, list)
		}

		if (list.length >= MAX_ALIASES_PER_PLACE) continue

		if (list.some((existing) => existing.nameKey === aliasKey)) continue

		list.push({ nameKey: aliasKey, display: String(row["name"] ?? aliasKey) })
	}

	for (const [sprID, list] of aliasLists) {
		const place = bySPRID.get(sprID)

		if (place && list.length) {
			place.aliases = list
		}
	}

	return places
}

export interface WriteAutocompleteIndexOptions {
	/**
	 * The staged root the publisher uploads.
	 * The files land under `<outDir>/autocomplete/<version>/`.
	 */
	outDir: PathBuilderLike
	version: string
	floor: number
}

/**
 * Writes one sealed trie per partition and the manifest, and answers the manifest.
 */
export async function writeAutocompleteIndex(
	places: Iterable<AutocompletePlace>,
	options: WriteAutocompleteIndexOptions
): Promise<AutocompleteIndexManifest> {
	const generationDir = resolvePathBuilder(options.outDir, AUTOCOMPLETE_DIRECTORY, options.version)

	await makeDirectories(generationDir)

	const builtAt = isoSeconds()
	const files: AutocompleteIndexManifest["files"] = {}
	let entries = 0

	for (const [partition, group] of groupPlacesByPartition(places)) {
		const builder = new AncestrieBuilder()
		let count = 0

		for (const place of group) {
			const partitionEntries = autocompleteEntriesForPartition(place, count, partition)

			if (!partitionEntries.length) continue

			for (const entry of partitionEntries) {
				builder.add(entry)
			}

			count++
		}

		if (!count) continue

		const bytes = builder.seal({ metadata: { builtAt, partition } })

		await writeLocalFile(bytes, generationDir(`${partition}${AUTOCOMPLETE_INDEX_EXTENSION}`))

		files[partition] = { entries: count, bytes: bytes.byteLength }
		entries += count
	}

	const manifest: AutocompleteIndexManifest = { version: options.version, floor: options.floor, entries, files }

	await writeLocalJSONFile(manifest, generationDir("index.json"))

	return manifest
}

export interface BuildAutocompleteIndexOptions extends WriteAutocompleteIndexOptions {
	candidateDB: PathBuilderLike
}

/**
 * Reads the places from the candidate database and writes the generation.
 */
export async function buildAutocompleteIndex(
	options: BuildAutocompleteIndexOptions
): Promise<AutocompleteIndexManifest> {
	const places = await readAutocompletePlaces(options.candidateDB, options.floor)

	return writeAutocompleteIndex(places, options)
}
