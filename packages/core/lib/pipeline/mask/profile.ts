// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bounded in-process collector that profiles runtime pipeline inputs by their structural mask.
 *
 * Each entry tracks row count, per-stage summed and maximum durations, a 16-bucket base-2
 * logarithmic histogram of total pipeline time, up to 8 written-order component-tag sequences,
 * and administrative-tail repetition counted through 64-bit hashes.
 *
 * Snapshots hold masks, counts, timings, component tag names, and decimal-encoded 64-bit hashes.
 * They never hold raw token text from recorded inputs.
 */

import { foldToken, wordNormLower } from "@mailwoman/codex/names/normalize"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"

import { hashFNV1a } from "#coarse-placer/fnv-hash"
import { slotNodes, walkNodes } from "#decoder/tree/walk"
import { queryShapeMask } from "#pipeline/mask"
import type { PipelineResult } from "#pipeline/result"
import type { PipelineTiming } from "#pipeline/types"

/**
 * Default maximum number of distinct masks retained before least-counted eviction.
 */
export const DEFAULT_MASK_PROFILE_MAX_MASKS = 4096

/**
 * Default maximum number of distinct 64-bit administrative-tail hashes retained.
 */
export const DEFAULT_MASK_PROFILE_MAX_TAIL_HASHES = 65_536

/**
 * Maximum distinct label sequences retained per mask entry.
 *
 * Overflow counts roll into `otherLabelSequenceRows`.
 */
export const MASK_PROFILE_MAX_LABEL_SEQUENCES = 8

/**
 * Number of buckets in each entry's base-2 logarithmic total-time histogram.
 */
export const MASK_PROFILE_HISTOGRAM_BUCKETS = 16

/**
 * Upper bound of histogram bucket 0 in milliseconds (`2^-2` ms).
 */
const HISTOGRAM_MIN_UPPER_BOUND_MS = 0.25

/**
 * Inclusive-lower/exclusive-upper millisecond edges for histogram buckets `0..14`.
 *
 * Bucket `0` covers `[0, 0.25)` ms, bucket `i` (`1 <= i <= 14`) covers
 * `[upperBounds[i - 1], upperBounds[i])` ms, and bucket `15` covers `[4096, Infinity)` ms.
 */
export const MASK_PROFILE_HISTOGRAM_UPPER_BOUNDS_MS: readonly number[] = [
	HISTOGRAM_MIN_UPPER_BOUND_MS,
	0.5,
	1,
	2,
	4,
	8,
	16,
	32,
	64,
	128,
	256,
	512,
	1024,
	2048,
	4096,
]

/**
 * Fallback mask label used when `queryShapeMask` returns `null`.
 *
 * This happens when `tokenClasses` or `segments` is `null`.
 */
export const UNMASKED_SHAPE_KEY = "(unmasked)"

/**
 * The fields of a pipeline run that {@link MaskProfile.record} reads.
 *
 * A full {@link PipelineResult} satisfies this interface directly.
 */
export type MaskProfileRecordInput = Pick<PipelineResult, "queryShape" | "tree" | "timing">

/**
 * Query-shape generation recorded on a {@link MaskProfileSnapshot}.
 */
export type MaskProfileShapeGeneration = "legacy" | "postal" | "mixed"

/**
 * Configuration options for {@link MaskProfile} and {@link mergeMaskProfileSnapshots}.
 */
export interface MaskProfileOptions {
	/**
	 * Maximum distinct masks retained before least-counted eviction.
	 *
	 * @defaultValue {@linkcode DEFAULT_MASK_PROFILE_MAX_MASKS}
	 */
	maxMasks?: number

	/**
	 * Maximum distinct 64-bit administrative-tail hashes tracked for repetition.
	 *
	 * @defaultValue {@linkcode DEFAULT_MASK_PROFILE_MAX_TAIL_HASHES}
	 */
	maxTailHashes?: number

	/**
	 * Query-shape generation recorded on the snapshot.
	 *
	 * When omitted, inferred from each recorded shape's `generation` field (`"legacy"` when absent).
	 */
	shapeGeneration?: "legacy" | "postal"
}

/**
 * Summed and maximum duration in milliseconds for one pipeline stage under one mask.
 */
export interface MaskProfileStageTiming {
	sumMs: number
	maxMs: number
}

/**
 * One component-tag sequence in written order and the count of rows that produced it.
 */
export interface MaskProfileLabelSequenceCount {
	sequence: string
	rows: number
}

/**
 * Aggregated profile statistics for one structural mask.
 */
export interface MaskProfileEntry {
	mask: string
	rows: number
	totalMs: number
	stages: Record<string, MaskProfileStageTiming>
	/**
	 * Sixteen-bucket base-2 logarithmic histogram of total pipeline time in milliseconds.
	 */
	histogram: number[]
	/**
	 * Up to 8 retained component-tag sequences in written order, sorted by descending row count.
	 */
	labelSequences: MaskProfileLabelSequenceCount[]
	/**
	 * Rows whose component-tag sequence fell outside the retained top 8 sequences.
	 */
	otherLabelSequenceRows: number
	/**
	 * Rows whose folded administrative tail matched an earlier row's 64-bit hash.
	 */
	tailRepeats: number
	/**
	 * Decimal-encoded 64-bit administrative-tail hashes first observed under this mask.
	 *
	 * Base-10 digits contain no letters, so no alphabetic or mixed token can appear here.
	 * {@link mergeMaskProfileSnapshots} reads these hashes to count cross-worker repeats.
	 */
	tailHashes: string[]
}

/**
 * JSON-serializable snapshot of a {@link MaskProfile}.
 */
export interface MaskProfileSnapshot {
	version: 1
	shapeGeneration: MaskProfileShapeGeneration
	maxMasks: number
	maxTailHashes: number
	/**
	 * Sum of `rows` across retained entries.
	 *
	 * `rows + evictedRows` equals the total number of `record()` calls.
	 */
	rows: number
	/**
	 * Total rows dropped by least-counted mask eviction.
	 */
	evictedRows: number
	/**
	 * Total pipeline time in milliseconds dropped by mask eviction.
	 */
	evictedTotalMs: number
	/**
	 * Upper bounds in milliseconds for histogram buckets `0..14`.
	 */
	histogramUpperBoundsMs: readonly number[]
	entries: MaskProfileEntry[]
}

interface MutableEntry {
	rows: number
	totalMs: number
	stages: Map<string, { sumMs: number; maxMs: number }>
	histogram: number[]
	labelSequences: Map<string, number>
	otherLabelSequenceRows: number
	tailRepeats: number
}

const FNV1A_SEED_HI = 2_166_136_261
const FNV1A_SEED_LO = (2_166_136_261 ^ 0x9e_37_79_b9) >>> 0
const TAIL_FIELD_SEPARATOR = "\u001F"

function resolveEntryCap(value: number | undefined, fallback: number, name: string): number {
	const resolved = value ?? fallback

	if (!Number.isInteger(resolved) || resolved < 0) {
		throw new RangeError(`${name} must be a non-negative integer; received ${String(resolved)}.`)
	}

	return resolved
}

function createMutableEntry(): MutableEntry {
	return {
		rows: 0,
		totalMs: 0,
		stages: new Map(),
		histogram: Array.from<number>({ length: MASK_PROFILE_HISTOGRAM_BUCKETS }).fill(0),
		labelSequences: new Map(),
		otherLabelSequenceRows: 0,
		tailRepeats: 0,
	}
}

function histogramBucketIndex(totalMs: number): number {
	if (!Number.isFinite(totalMs) || totalMs < HISTOGRAM_MIN_UPPER_BOUND_MS) return 0

	const bucket = Math.floor(Math.log2(totalMs)) + 3

	if (bucket < 1) return 1

	if (bucket >= MASK_PROFILE_HISTOGRAM_BUCKETS) return MASK_PROFILE_HISTOGRAM_BUCKETS - 1

	return bucket
}

function labelSequenceOf(tree: AddressTree): string {
	const nodes = Array.from(walkNodes(tree.roots))

	if (!nodes.length) return ""

	nodes.sort((left, right) => left.start - right.start || left.end - right.end)

	return nodes.map((node) => node.tag).join(" ")
}

function foldTailPart(value: string): string {
	return wordNormLower(foldToken(value))
}

/**
 * Computes a 64-bit hash of the folded administrative tail (`locality`, `region`, `postcode`, `country`)
 * of `tree`, or `null` when none of those four components is present.
 */
function administrativeTailHash(tree: AddressTree): bigint | null {
	let locality = ""
	let region = ""
	let postcode = ""
	let country = ""

	for (const node of slotNodes(tree.roots)) {
		if (node.tag === "locality" && !locality) {
			locality = foldTailPart(node.value)
		} else if (node.tag === "region" && !region) {
			region = foldTailPart(node.value)
		} else if (node.tag === "postcode" && !postcode) {
			postcode = foldTailPart(node.value)
		} else if (node.tag === "country" && !country) {
			country = foldTailPart(node.value)
		}
	}

	if (!locality && !region && !postcode && !country) return null

	const key = [locality, region, postcode, country].join(TAIL_FIELD_SEPARATOR)
	const hi = hashFNV1a(key, FNV1A_SEED_HI)
	const lo = hashFNV1a(`${key.length}\u0000${key}`, FNV1A_SEED_LO)

	return (BigInt(hi) << 32n) | BigInt(lo)
}

function totalStageMilliseconds(timing: PipelineTiming): number {
	let sum = 0

	for (const value of Object.values(timing)) {
		if (Number.isFinite(value) && value >= 0) {
			sum += value
		}
	}

	return sum
}

function compareStrings(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0
}

function compareLabelSequenceCounts(left: MaskProfileLabelSequenceCount, right: MaskProfileLabelSequenceCount): number {
	return right.rows - left.rows || compareStrings(left.sequence, right.sequence)
}

function mergeGeneration(
	current: MaskProfileShapeGeneration | null,
	incoming: MaskProfileShapeGeneration
): MaskProfileShapeGeneration {
	if (current === null) return incoming

	return current === incoming ? current : "mixed"
}

function evictLeastCountedMask(entries: Map<string, MutableEntry>): { rows: number; totalMs: number } | null {
	let victimKey: string | null = null
	let victim: MutableEntry | null = null

	for (const [mask, entry] of entries) {
		if (!victim || entry.rows < victim.rows || (entry.rows === victim.rows && mask < victimKey!)) {
			victimKey = mask
			victim = entry
		}
	}

	if (victimKey === null || !victim) return null

	entries.delete(victimKey)

	return { rows: victim.rows, totalMs: victim.totalMs }
}

/**
 * Bounded per-pipeline collector that aggregates structural masks, stage timings,
 * total-time histograms, label-sequence spread, and administrative-tail repetition in memory.
 */
export class MaskProfile {
	readonly #maxMasks: number
	readonly #maxTailHashes: number
	#shapeGeneration: MaskProfileShapeGeneration | null
	readonly #entries = new Map<string, MutableEntry>()
	/**
	 * Maps each retained 64-bit administrative-tail hash to its first-seen mask.
	 *
	 * Insertion order implements bounded LRU eviction when `#maxTailHashes` is reached.
	 */
	readonly #seenTails = new Map<bigint, string>()
	#evictedRows = 0
	#evictedTotalMs = 0

	constructor(options: MaskProfileOptions = {}) {
		this.#maxMasks = resolveEntryCap(options.maxMasks, DEFAULT_MASK_PROFILE_MAX_MASKS, "maxMasks")
		this.#maxTailHashes = resolveEntryCap(options.maxTailHashes, DEFAULT_MASK_PROFILE_MAX_TAIL_HASHES, "maxTailHashes")
		this.#shapeGeneration = options.shapeGeneration ?? null
	}

	/**
	 * Records one pipeline result into the collector without mutating `result`.
	 */
	record(result: MaskProfileRecordInput): void {
		const generation = result.queryShape.generation ?? "legacy"

		this.#shapeGeneration = mergeGeneration(this.#shapeGeneration, generation)

		const mask = queryShapeMask(result.queryShape) ?? UNMASKED_SHAPE_KEY
		const totalMs = totalStageMilliseconds(result.timing)

		if (this.#maxMasks === 0) {
			this.#evictedRows += 1
			this.#evictedTotalMs += totalMs

			return
		}

		let entry = this.#entries.get(mask)

		if (!entry) {
			if (this.#entries.size >= this.#maxMasks) {
				const evicted = evictLeastCountedMask(this.#entries)

				if (evicted) {
					this.#evictedRows += evicted.rows
					this.#evictedTotalMs += evicted.totalMs
				}
			}

			entry = createMutableEntry()
			this.#entries.set(mask, entry)
		}

		entry.rows += 1
		entry.totalMs += totalMs
		entry.histogram[histogramBucketIndex(totalMs)]! += 1

		for (const [stageName, ms] of Object.entries(result.timing)) {
			if (!Number.isFinite(ms) || ms < 0) continue

			const stage = entry.stages.get(stageName)

			if (stage) {
				stage.sumMs += ms

				if (ms > stage.maxMs) {
					stage.maxMs = ms
				}
			} else {
				entry.stages.set(stageName, { sumMs: ms, maxMs: ms })
			}
		}

		const sequence = labelSequenceOf(result.tree)
		const existingSequenceRows = entry.labelSequences.get(sequence)

		if (existingSequenceRows != null) {
			entry.labelSequences.set(sequence, existingSequenceRows + 1)
		} else if (entry.labelSequences.size < MASK_PROFILE_MAX_LABEL_SEQUENCES) {
			entry.labelSequences.set(sequence, 1)
		} else {
			entry.otherLabelSequenceRows += 1
		}

		const tailHash = administrativeTailHash(result.tree)

		if (tailHash != null && this.#maxTailHashes > 0) {
			const ownerMask = this.#seenTails.get(tailHash)

			if (ownerMask != null) {
				entry.tailRepeats += 1
				// Refresh insertion order so hot administrative tails resist eviction.
				this.#seenTails.delete(tailHash)
				this.#seenTails.set(tailHash, ownerMask)
			} else {
				if (this.#seenTails.size >= this.#maxTailHashes) {
					const oldest = this.#seenTails.keys().next().value

					if (oldest != null) {
						this.#seenTails.delete(oldest)
					}
				}

				this.#seenTails.set(tailHash, mask)
			}
		}
	}

	/**
	 * Produces a deterministic, JSON-serializable snapshot of the collector's current state.
	 */
	snapshot(): MaskProfileSnapshot {
		const hashesByMask = new Map<string, string[]>()

		for (const [hash, ownerMask] of this.#seenTails) {
			if (!this.#entries.has(ownerMask)) continue

			let list = hashesByMask.get(ownerMask)

			if (!list) {
				list = []
				hashesByMask.set(ownerMask, list)
			}

			list.push(hash.toString(10))
		}

		const entries: MaskProfileEntry[] = []
		let retainedRows = 0

		for (const mask of Array.from(this.#entries.keys()).toSorted(compareStrings)) {
			const entry = this.#entries.get(mask)!

			retainedRows += entry.rows

			const stages: Record<string, MaskProfileStageTiming> = {}

			for (const stageName of Array.from(entry.stages.keys()).toSorted(compareStrings)) {
				const stage = entry.stages.get(stageName)!

				stages[stageName] = { sumMs: stage.sumMs, maxMs: stage.maxMs }
			}

			const labelSequences: MaskProfileLabelSequenceCount[] = Array.from(
				entry.labelSequences.entries(),
				([sequence, rows]) => ({ sequence, rows })
			).toSorted(compareLabelSequenceCounts)

			const tailHashes = (hashesByMask.get(mask) ?? []).toSorted(compareStrings)

			entries.push({
				mask,
				rows: entry.rows,
				totalMs: entry.totalMs,
				stages,
				histogram: [...entry.histogram],
				labelSequences,
				otherLabelSequenceRows: entry.otherLabelSequenceRows,
				tailRepeats: entry.tailRepeats,
				tailHashes,
			})
		}

		return {
			version: 1,
			shapeGeneration: this.#shapeGeneration ?? "legacy",
			maxMasks: this.#maxMasks,
			maxTailHashes: this.#maxTailHashes,
			rows: retainedRows,
			evictedRows: this.#evictedRows,
			evictedTotalMs: this.#evictedTotalMs,
			histogramUpperBoundsMs: [...MASK_PROFILE_HISTOGRAM_UPPER_BOUNDS_MS],
			entries,
		}
	}
}

function recordMergedTailHash(
	seenTails: Map<string, string>,
	hash: string,
	ownerMask: string,
	maxTailHashes: number
): boolean {
	if (maxTailHashes === 0) return false

	const existingOwner = seenTails.get(hash)

	if (existingOwner != null) {
		seenTails.delete(hash)
		seenTails.set(hash, existingOwner)

		return true
	}

	if (seenTails.size >= maxTailHashes) {
		const oldest = seenTails.keys().next().value

		if (oldest != null) {
			seenTails.delete(oldest)
		}
	}

	seenTails.set(hash, ownerMask)

	return false
}

/**
 * Merges zero or more {@link MaskProfileSnapshot}s into one snapshot.
 *
 * Entries with the same mask are summed, cross-snapshot tail repetition is counted
 * from stored hashes, and both caps are re-applied.
 * When neither cap is reached, merging partitioned snapshots equals one
 * {@link MaskProfile} that recorded those partitions in order.
 */
export function mergeMaskProfileSnapshots(
	snapshots: readonly MaskProfileSnapshot[],
	options: Omit<MaskProfileOptions, "shapeGeneration"> = {}
): MaskProfileSnapshot {
	const defaultMaxMasks = snapshots.length ? snapshots[0]!.maxMasks : DEFAULT_MASK_PROFILE_MAX_MASKS
	const defaultMaxTailHashes = snapshots.length ? snapshots[0]!.maxTailHashes : DEFAULT_MASK_PROFILE_MAX_TAIL_HASHES
	const maxMasks = resolveEntryCap(options.maxMasks, defaultMaxMasks, "maxMasks")
	const maxTailHashes = resolveEntryCap(options.maxTailHashes, defaultMaxTailHashes, "maxTailHashes")

	const mergedEntries = new Map<string, MutableEntry>()
	const seenTails = new Map<string, string>()
	let evictedRows = 0
	let evictedTotalMs = 0
	let generation: MaskProfileShapeGeneration | null = null

	for (const snap of snapshots) {
		if (snap.rows + snap.evictedRows > 0) {
			generation = mergeGeneration(generation, snap.shapeGeneration)
		} else if (generation === null) {
			generation = snap.shapeGeneration
		}

		evictedRows += snap.evictedRows
		evictedTotalMs += snap.evictedTotalMs

		for (const source of snap.entries) {
			let target = mergedEntries.get(source.mask)

			if (!target) {
				target = createMutableEntry()
				mergedEntries.set(source.mask, target)
			}

			target.rows += source.rows
			target.totalMs += source.totalMs
			target.otherLabelSequenceRows += source.otherLabelSequenceRows
			target.tailRepeats += source.tailRepeats

			for (let bucket = 0; bucket < MASK_PROFILE_HISTOGRAM_BUCKETS; bucket++) {
				target.histogram[bucket]! += source.histogram[bucket] ?? 0
			}

			for (const [stageName, stage] of Object.entries(source.stages)) {
				const existing = target.stages.get(stageName)

				if (existing) {
					existing.sumMs += stage.sumMs

					if (stage.maxMs > existing.maxMs) {
						existing.maxMs = stage.maxMs
					}
				} else {
					target.stages.set(stageName, { sumMs: stage.sumMs, maxMs: stage.maxMs })
				}
			}

			for (const { sequence, rows } of source.labelSequences) {
				target.labelSequences.set(sequence, (target.labelSequences.get(sequence) ?? 0) + rows)
			}

			for (const hash of source.tailHashes) {
				if (recordMergedTailHash(seenTails, hash, source.mask, maxTailHashes)) {
					target.tailRepeats += 1
				}
			}
		}
	}

	while (mergedEntries.size > maxMasks) {
		const evicted = evictLeastCountedMask(mergedEntries)

		if (!evicted) break

		evictedRows += evicted.rows
		evictedTotalMs += evicted.totalMs
	}

	const hashesByMask = new Map<string, string[]>()

	for (const [hash, ownerMask] of seenTails) {
		if (!mergedEntries.has(ownerMask)) continue

		let list = hashesByMask.get(ownerMask)

		if (!list) {
			list = []
			hashesByMask.set(ownerMask, list)
		}

		list.push(hash)
	}

	const entries: MaskProfileEntry[] = []
	let retainedRows = 0

	for (const mask of Array.from(mergedEntries.keys()).toSorted(compareStrings)) {
		const entry = mergedEntries.get(mask)!

		retainedRows += entry.rows

		const stages: Record<string, MaskProfileStageTiming> = {}

		for (const stageName of Array.from(entry.stages.keys()).toSorted(compareStrings)) {
			const stage = entry.stages.get(stageName)!

			stages[stageName] = { sumMs: stage.sumMs, maxMs: stage.maxMs }
		}

		const sortedSequences = Array.from(entry.labelSequences.entries(), ([sequence, rows]) => ({
			sequence,
			rows,
		})).toSorted(compareLabelSequenceCounts)

		const retainedSequences = sortedSequences.slice(0, MASK_PROFILE_MAX_LABEL_SEQUENCES)
		let otherLabelSequenceRows = entry.otherLabelSequenceRows

		for (let index = MASK_PROFILE_MAX_LABEL_SEQUENCES; index < sortedSequences.length; index++) {
			otherLabelSequenceRows += sortedSequences[index]!.rows
		}

		entries.push({
			mask,
			rows: entry.rows,
			totalMs: entry.totalMs,
			stages,
			histogram: [...entry.histogram],
			labelSequences: retainedSequences,
			otherLabelSequenceRows,
			tailRepeats: entry.tailRepeats,
			tailHashes: (hashesByMask.get(mask) ?? []).toSorted(compareStrings),
		})
	}

	return {
		version: 1,
		shapeGeneration: generation ?? "legacy",
		maxMasks,
		maxTailHashes,
		rows: retainedRows,
		evictedRows,
		evictedTotalMs,
		histogramUpperBoundsMs: [...MASK_PROFILE_HISTOGRAM_UPPER_BOUNDS_MS],
		entries,
	}
}
