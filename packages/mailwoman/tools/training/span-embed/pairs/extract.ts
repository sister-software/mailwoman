// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Source extractors for zero-ODbL `span-embed` contrastive training pairs.
 *
 * Reads WOF non-ODbL alternate names, permissive national keyed layers, and zero-ODbL
 * `train.jsonl` groups, mining confusable hard negatives strictly from training-only entities.
 */

import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { openBuiltClient } from "@mailwoman/sqlite/sealed"
import type { PathBuilderLike } from "path-ts"
import { JSONSpliterator } from "spliterator"

import {
	canonicalCorrectionAddressKey,
	classifyAddressScript,
	type CorrectionEvalCase,
	foldCorrectionInputText,
} from "#tools/eval-harness/correction/schema"
import {
	type AdmittedPairSourceSummary,
	checkZeroODbLRowOrigin,
	checkZeroODbLSourceAdmission,
	type CorrectionSplitExclusionFilter,
	isExcludedBySplitFilter,
	type RefusedPairSourceSummary,
	type SpanEmbedPairRecord,
	SpanPairKind,
} from "#tools/training/span-embed/pairs/policy"

/**
 * Permissive license identifier stamped on WOF non-ODbL alternate-name pairs.
 */
export const WOF_PERMISSIVE_LICENSE = "CC0-1.0 AND LicenseRef-WhosOnFirst-Permissive"

/**
 * Minimum character count required before applying a synthetic single-character edit.
 */
const MIN_EDIT1_CHARS = 5

/**
 * Minimum remaining length after stripping a thoroughfare suffix for omitted-suffix queries.
 */
const MIN_STRIPPED_STREET_CHARS = 3

const ORDINAL_BASE = 10
const ORDINAL_HUNDRED = 100
const ORDINAL_TEEN_START = 11
const ORDINAL_TEEN_END = 13
const ORDINAL_SUFFIXES = ["th", "st", "nd", "rd"] as const

/**
 * Subset of `candidate.db` tables queried for WOF alternate names and exonyms.
 */
export interface CandidateDBSchema {
	candidate: {
		spr_id: number
		name: string | null
		name_key: string
		country_id: number
		placetype_id: number
		is_primary: number | null
		population: number | null
		name_kind: string | null
		name_attestation: string | null
	}
	country_codes: {
		id: number
		code: string
	}
	placetype_codes: {
		id: number
		placetype: string
	}
}

/**
 * Subset of keyed `lookup.db` tables queried for permissive national register streets.
 */
export interface KeyedLookupSchema {
	layer_manifest: {
		name: string
		tier: string
		license: string
		source: string
	}
	source: {
		source_id: number
		name: string
		license: string | null
		authority: string | null
		records: number
	}
	street_postcode: {
		scope: string
		street: string
		points: number
	}
}

function deterministicEdit1(text: string, rand: () => number): string | null {
	const chars = [...text]

	if (chars.length < MIN_EDIT1_CHARS) return null

	const candidates: number[] = []

	for (let i = 1; i < chars.length - 1; i++) {
		if (/\p{L}/u.test(chars[i]!)) {
			candidates.push(i)
		}
	}

	if (!candidates.length) return null

	const idx = candidates[Math.floor(rand() * candidates.length)]!
	const op = Math.floor(rand() * 3)

	if (op === 0 && idx + 1 < chars.length && /\p{L}/u.test(chars[idx + 1]!) && chars[idx] !== chars[idx + 1]) {
		const copy = chars.slice()
		const swap = copy[idx]!

		copy[idx] = copy[idx + 1]!
		copy[idx + 1] = swap

		return copy.join("")
	}

	if (op === 1) {
		const copy = chars.slice()

		copy.splice(idx, 1)

		return copy.join("")
	}

	const copy = chars.slice()

	copy.splice(idx, 0, chars[idx]!)

	return copy.join("")
}

const TRAILING_SUFFIX_RE =
	/\s+(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|ct|court|way|blvd|boulevard|pl|place|trl|trail|pkwy|parkway|cir|circle|ter|terrace|rue|avenue|boulevard|chemin|all[ée]e|vei|veien|veg|plass)$/iu

const ALT_SUFFIXES = ["st", "ave", "rd", "dr", "ln", "ct", "way", "blvd"] as const

function makeSamePostcodeSuffixNegative(street: string, rand: () => number): string | null {
	const match = TRAILING_SUFFIX_RE.exec(street)

	if (!match) return null

	const current = match[0].trim().toLowerCase()
	const base = street.slice(0, match.index).trim()

	if (!base) return null

	const alts = ALT_SUFFIXES.filter((s) => s !== current)
	const picked = alts[Math.floor(rand() * alts.length)]!

	return `${base} ${picked}`
}

function ordinalSuffix(value: number): string {
	const mod100 = value % ORDINAL_HUNDRED

	if (mod100 >= ORDINAL_TEEN_START && mod100 <= ORDINAL_TEEN_END) {
		return "th"
	}

	return ORDINAL_SUFFIXES[value % ORDINAL_BASE] ?? "th"
}

function makeNumericPerturbationNegative(street: string): string | null {
	const match = /\b(\d{1,3})(st|nd|rd|th)?\b/iu.exec(street)

	if (!match) return null

	const n = Number(match[1])

	if (!Number.isFinite(n) || n <= 0) return null

	const bumped = n + 1
	const suffix = match[2] ? ordinalSuffix(bumped) : ""

	return `${street.slice(0, match.index)}${bumped}${suffix}${street.slice(match.index + match[0].length)}`
}

/**
 * Extracts WOF non-ODbL alternate-name and exonym pairs with same-country hard negatives.
 */
export async function extractWOFNonODbLPairs(opts: {
	readonly candidateDBPath: PathBuilderLike
	readonly filter: CorrectionSplitExclusionFilter
	readonly maxPairs: number
	readonly maxHardNegatives: number
	readonly rand: () => number
}): Promise<{
	readonly pairs: SpanEmbedPairRecord[]
	readonly droppedByExclusion: number
}> {
	if (opts.maxPairs <= 0) {
		return { pairs: [], droppedByExclusion: 0 }
	}

	using db = await openBuiltClient<CandidateDBSchema>(opts.candidateDBPath)

	const [countries, placetypes] = await Promise.all([
		db.selectFrom("country_codes").select(["id", "code"]).execute(),
		db.selectFrom("placetype_codes").select(["id", "placetype"]).execute(),
	])

	const countryByID = new Map(countries.map((c) => [c.id, c.code.toUpperCase()]))
	const placetypeByID = new Map(placetypes.map((p) => [p.id, p.placetype]))

	// Collect prominent WOF places (locality, region, country, county, neighborhood) with alternate names.
	const targetPlacetypeIDs = [...placetypeByID.entries()]
		.filter(([, pt]) => ["locality", "region", "country", "county", "neighbourhood", "borough"].includes(pt))
		.map(([id]) => id)

	if (!targetPlacetypeIDs.length) {
		return { pairs: [], droppedByExclusion: 0 }
	}

	const scanLimit = Math.max(opts.maxPairs * 12, 4000)

	const rows = await db
		.selectFrom("candidate")
		.select([
			"spr_id",
			"name",
			"name_key",
			"country_id",
			"placetype_id",
			"is_primary",
			"population",
			"name_kind",
			"name_attestation",
		])
		.where("placetype_id", "in", targetPlacetypeIDs)
		.where("name", "is not", null)
		.orderBy("population", "desc")
		.limit(scanLimit)
		.execute()

	interface PlaceBucket {
		sprID: number
		country: string
		placetypeID: number
		primary: string
		aliases: Set<string>
	}

	const byPlace = new Map<number, PlaceBucket>()

	for (const row of rows) {
		const name = row.name?.trim()

		if (!name) continue

		const country = countryByID.get(row.country_id) ?? "ZZ"
		let bucket = byPlace.get(row.spr_id)

		if (!bucket) {
			bucket = {
				sprID: row.spr_id,
				country,
				placetypeID: row.placetype_id,
				primary: name,
				aliases: new Set(),
			}

			byPlace.set(row.spr_id, bucket)
		}

		if (row.is_primary === 1) {
			bucket.primary = name
		}

		const keyVariant = row.name_key?.trim()

		if (keyVariant && keyVariant.toLowerCase() !== bucket.primary.toLowerCase()) {
			bucket.aliases.add(keyVariant)
		}

		if (name.toLowerCase() !== bucket.primary.toLowerCase()) {
			bucket.aliases.add(name)
		}
	}

	const eligiblePlaces: PlaceBucket[] = []
	let droppedByExclusion = 0

	for (const bucket of byPlace.values()) {
		const groupID = `wof:${bucket.sprID}`

		if (isExcludedBySplitFilter(opts.filter, { groupID, texts: [bucket.primary] })) {
			droppedByExclusion++

			continue
		}

		eligiblePlaces.push(bucket)
	}

	const poolByScope = new Map<string, PlaceBucket[]>()

	for (const place of eligiblePlaces) {
		const scope = `${place.country}:${place.placetypeID}`
		let list = poolByScope.get(scope)

		if (!list) {
			list = []
			poolByScope.set(scope, list)
		}

		list.push(place)
	}

	const pairs: SpanEmbedPairRecord[] = []

	for (const place of eligiblePlaces) {
		if (pairs.length >= opts.maxPairs) break

		const groupID = `wof:${place.sprID}`
		const scope = `${place.country}:${place.placetypeID}`

		const peers = (poolByScope.get(scope) ?? []).filter(
			(p) => p.sprID !== place.sprID && p.primary.toLowerCase() !== place.primary.toLowerCase()
		)

		for (const alias of place.aliases) {
			if (pairs.length >= opts.maxPairs) break

			if (isExcludedBySplitFilter(opts.filter, { groupID, texts: [alias, place.primary] })) {
				droppedByExclusion++

				continue
			}

			const negatives: string[] = []
			const seenNegs = new Set<string>([foldCorrectionInputText(alias), foldCorrectionInputText(place.primary)])

			for (let attempt = 0; attempt < peers.length && negatives.length < opts.maxHardNegatives; attempt++) {
				const peer = peers[Math.floor(opts.rand() * peers.length)]!
				const folded = foldCorrectionInputText(peer.primary)

				if (!folded || seenNegs.has(folded) || opts.filter.excludedFoldedTexts.has(folded)) continue

				seenNegs.add(folded)
				negatives.push(peer.primary)
			}

			pairs.push({
				pairID: `wof:${place.sprID}:${pairs.length}`,
				groupID,
				query: alias,
				positive: place.primary,
				negatives,
				source: "wof-permissive",
				license: WOF_PERMISSIVE_LICENSE,
				country: place.country,
				script: classifyAddressScript(alias),
				kind: SpanPairKind.WOFAlias,
			})
		}
	}

	return { pairs, droppedByExclusion }
}

/**
 * Extracts street pairs and same-postcode confusable negatives from one permissive keyed `lookup.db`.
 */
export async function extractKeyedLayerPairs(opts: {
	readonly country: string
	readonly lookupDBPath: PathBuilderLike
	readonly filter: CorrectionSplitExclusionFilter
	readonly maxPairs: number
	readonly maxHardNegatives: number
	readonly rand: () => number
}): Promise<{
	readonly pairs: SpanEmbedPairRecord[]
	readonly droppedByExclusion: number
	readonly admittedSource: AdmittedPairSourceSummary | null
	readonly refusedSource: RefusedPairSourceSummary | null
}> {
	using db = await openBuiltClient<KeyedLookupSchema>(opts.lookupDBPath)

	const [manifests, sources] = await Promise.all([
		db.selectFrom("layer_manifest").select(["name", "tier", "license", "source"]).execute(),
		db.selectFrom("source").select(["source_id", "name", "license", "authority", "records"]).execute(),
	])

	if (!manifests.length) {
		return {
			pairs: [],
			droppedByExclusion: 0,
			admittedSource: null,
			refusedSource: {
				source: `addresses-${opts.country.toLowerCase()}`,
				license: null,
				tier: null,
				reason: "missing layer_manifest row",
			},
		}
	}

	const manifest = manifests[0]!

	const manifestRefusal = checkZeroODbLSourceAdmission({
		source: manifest.source || manifest.name,
		license: manifest.license,
		tier: manifest.tier,
	})

	if (manifestRefusal != null) {
		return {
			pairs: [],
			droppedByExclusion: 0,
			admittedSource: null,
			refusedSource: {
				source: manifest.source || manifest.name,
				license: manifest.license,
				tier: manifest.tier,
				reason: manifestRefusal,
			},
		}
	}

	for (const src of sources) {
		const srcRefusal = checkZeroODbLSourceAdmission({
			source: src.name,
			license: src.license ?? manifest.license,
			tier: manifest.tier,
		})

		if (srcRefusal != null) {
			return {
				pairs: [],
				droppedByExclusion: 0,
				admittedSource: null,
				refusedSource: {
					source: src.name,
					license: src.license ?? manifest.license,
					tier: manifest.tier,
					reason: srcRefusal,
				},
			}
		}
	}

	const country = opts.country.toUpperCase()
	const scanLimit = Math.max(opts.maxPairs * 4, 2000)

	const streetRows = await db
		.selectFrom("street_postcode")
		.select(["scope", "street", "points"])
		.orderBy("points", "desc")
		.limit(scanLimit)
		.execute()

	const byPostcode = new Map<string, string[]>()

	for (const row of streetRows) {
		const street = row.street.trim()

		if (!street) continue

		let list = byPostcode.get(row.scope)

		if (!list) {
			list = []
			byPostcode.set(row.scope, list)
		}

		list.push(street)
	}

	const pairs: SpanEmbedPairRecord[] = []
	let droppedByExclusion = 0
	let negativeCount = 0

	for (const [postcode, streets] of byPostcode.entries()) {
		if (pairs.length >= opts.maxPairs) break

		for (const street of streets) {
			if (pairs.length >= opts.maxPairs) break

			const groupID = `keyed:${country.toLowerCase()}:${postcode}:${foldCorrectionInputText(street)}`
			const positive = `${street} ${postcode}`.trim()
			const addressKey = `addr:${country.toLowerCase()}|${foldCorrectionInputText(postcode).replaceAll(" ", "")}||${foldCorrectionInputText(street)}||`

			if (isExcludedBySplitFilter(opts.filter, { groupID, texts: [street, positive], addressKey })) {
				droppedByExclusion++

				continue
			}

			const stripped = street.replace(TRAILING_SUFFIX_RE, "").trim()

			const variant =
				stripped.length >= MIN_STRIPPED_STREET_CHARS && stripped !== street && opts.rand() < 0.5
					? `${stripped} ${postcode}`
					: (deterministicEdit1(street, opts.rand) ?? street)

			const query = variant.includes(postcode) ? variant : `${variant} ${postcode}`.trim()

			if (isExcludedBySplitFilter(opts.filter, { groupID, texts: [query], addressKey })) {
				droppedByExclusion++

				continue
			}

			const negatives: string[] = []
			const seenNegs = new Set<string>([foldCorrectionInputText(query), foldCorrectionInputText(positive)])

			const pushNeg = (cand: string | null) => {
				if (!cand || negatives.length >= opts.maxHardNegatives) return

				const full = cand.includes(postcode) ? cand : `${cand} ${postcode}`.trim()
				const folded = foldCorrectionInputText(full)

				if (!folded || seenNegs.has(folded) || opts.filter.excludedFoldedTexts.has(folded)) return

				seenNegs.add(folded)
				negatives.push(full)
			}

			pushNeg(makeSamePostcodeSuffixNegative(street, opts.rand))
			pushNeg(makeNumericPerturbationNegative(street))

			for (const peer of streets) {
				if (negatives.length >= opts.maxHardNegatives) break

				if (peer === street) continue

				pushNeg(peer)
			}

			negativeCount += negatives.length

			pairs.push({
				pairID: `keyed:${country.toLowerCase()}:${pairs.length}`,
				groupID,
				query,
				positive,
				negatives,
				source: manifest.source || manifest.name,
				license: manifest.license,
				country,
				script: classifyAddressScript(query),
				kind: SpanPairKind.KeyedRegister,
			})
		}
	}

	return {
		pairs,
		droppedByExclusion,
		admittedSource: {
			source: manifest.source || manifest.name,
			license: manifest.license,
			tier: manifest.tier,
			kind: SpanPairKind.KeyedRegister,
			pairCount: pairs.length,
			negativeCount,
			drawsWeight: 1,
		},
		refusedSource: null,
	}
}

function buildCanonicalTargetFromEvalCase(item: CorrectionEvalCase): string | null {
	if (!item.expectedComponents) return null

	const parts: string[] = []

	for (const key of [
		"house_number",
		"street_prefix",
		"street",
		"street_suffix",
		"locality",
		"region",
		"postcode",
		"country",
	]) {
		const raw = item.expectedComponents[key]

		if (raw == null) continue

		const text = Array.isArray(raw) ? raw.join(" ").trim() : raw.trim()

		if (text.length) {
			parts.push(text)
		}
	}

	return parts.length ? parts.join(" ") : null
}

/**
 * Extracts zero-ODbL training pairs from `correction-splits/v1/train.jsonl` groups.
 */
export async function extractCorrectionTrainPairs(opts: {
	readonly trainPath: PathBuilderLike
	readonly filter: CorrectionSplitExclusionFilter
	readonly maxPairs: number
	readonly maxHardNegatives: number
	readonly rand: () => number
}): Promise<{
	readonly pairs: SpanEmbedPairRecord[]
	readonly droppedByExclusion: number
	readonly admittedBySource: Map<string, { pairs: number; negatives: number }>
	readonly refusedSources: RefusedPairSourceSummary[]
}> {
	if (opts.maxPairs <= 0 || !(await pathExists(opts.trainPath))) {
		return { pairs: [], droppedByExclusion: 0, admittedBySource: new Map(), refusedSources: [] }
	}

	const eligible: Array<{ item: CorrectionEvalCase; target: string }> = []
	const refusedSeen = new Map<string, RefusedPairSourceSummary>()
	let droppedByExclusion = 0

	for await (const item of JSONSpliterator.fromAsync<CorrectionEvalCase & { readonly sourceRecordID?: string | null }>(
		opts.trainPath.toString()
	)) {
		const refusal = checkZeroODbLSourceAdmission({
			source: item.source,
			license: "CC0-1.0",
			tier: "shipped",
		})

		if (refusal != null) {
			if (!refusedSeen.has(item.source)) {
				refusedSeen.set(item.source, {
					source: item.source,
					license: null,
					tier: null,
					reason: refusal,
				})
			}

			continue
		}

		const originRefusal = checkZeroODbLRowOrigin({
			entityGroupID: item.entityGroupID,
			linkedAliasGroupIDs: item.linkedAliasGroupIDs,
			sourceRecordID: item.sourceRecordID,
			notes: item.notes,
			acceptableRecordIDs: item.acceptableRecordIDs,
		})

		if (originRefusal != null) {
			const refusalKey = `${item.source}#${originRefusal.field}`

			if (!refusedSeen.has(refusalKey)) {
				refusedSeen.set(refusalKey, {
					source: refusalKey,
					license: null,
					tier: null,
					reason: originRefusal.reason,
				})
			}

			continue
		}

		const target = buildCanonicalTargetFromEvalCase(item)

		if (!target) continue

		const addressKey =
			item.addressKey ??
			canonicalCorrectionAddressKey({
				country: item.country,
				components: item.expectedComponents,
			})

		if (
			isExcludedBySplitFilter(opts.filter, {
				groupID: item.entityGroupID,
				texts: [item.input, target],
				addressKey,
			})
		) {
			droppedByExclusion++

			continue
		}

		eligible.push({ item, target })
	}

	const byCountry = new Map<string, Array<{ item: CorrectionEvalCase; target: string }>>()

	for (const entry of eligible) {
		const cc = entry.item.country.toUpperCase()
		let list = byCountry.get(cc)

		if (!list) {
			list = []
			byCountry.set(cc, list)
		}

		list.push(entry)
	}

	const pairs: SpanEmbedPairRecord[] = []
	const admittedBySource = new Map<string, { pairs: number; negatives: number }>()

	for (const entry of eligible) {
		if (pairs.length >= opts.maxPairs) break

		const cc = entry.item.country.toUpperCase()
		const peers = (byCountry.get(cc) ?? eligible).filter((p) => p.item.entityGroupID !== entry.item.entityGroupID)
		const negatives: string[] = []

		const seenNegs = new Set<string>([foldCorrectionInputText(entry.item.input), foldCorrectionInputText(entry.target)])

		for (let attempt = 0; attempt < peers.length && negatives.length < opts.maxHardNegatives; attempt++) {
			const peer = peers[Math.floor(opts.rand() * peers.length)]!
			const folded = foldCorrectionInputText(peer.target)

			if (!folded || seenNegs.has(folded) || opts.filter.excludedFoldedTexts.has(folded)) continue

			seenNegs.add(folded)
			negatives.push(peer.target)
		}

		pairs.push({
			pairID: `corr-train:${entry.item.caseID}:${pairs.length}`,
			groupID: entry.item.entityGroupID,
			query: entry.item.input,
			positive: entry.target,
			negatives,
			source: entry.item.source,
			license: "CC0-1.0",
			country: cc,
			script: entry.item.script || classifyAddressScript(entry.item.input),
			kind: SpanPairKind.CorrectionTrain,
		})

		const prev = admittedBySource.get(entry.item.source) ?? { pairs: 0, negatives: 0 }

		prev.pairs += 1
		prev.negatives += negatives.length
		admittedBySource.set(entry.item.source, prev)
	}

	return {
		pairs,
		droppedByExclusion,
		admittedBySource,
		refusedSources: [...refusedSeen.values()],
	}
}
