// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build side of the ancestrie: accumulate entries into a token trie, then seal —
 *   compute pre/post interval labels over the primary-parent forest and serialize
 *   to the versioned binary described in `format.ts`.
 *
 *   The output is canonical: sealing the same entry set yields identical bytes
 *   regardless of add order (see the canonical output note in the format doc),
 *   so artifact diffs mean data changed, never that a build iterated differently.
 *
 *   No Node imports — the builder runs anywhere the reader does.
 *   Serialization is a build-time operation all the same. the reader (`reader.ts`) is the runtime surface.
 */

import type { AncestrieHeader } from "#format"
import {
	ANCESTRIE_FORMAT_VERSION,
	ancestrieLayout,
	computeSections,
	EDGE_ENTRY_SIZE,
	ENTRY_FLAG_HAS_PAYLOAD,
	ENTRY_FLAG_PAYLOAD_JSON,
	ENTRY_REF_SIZE,
	STATE_MAX_SUBTREE_RANK_OFFSET,
	writeHeader,
	writeID,
} from "#format"
import type { AncestrieBuilderOptions, AncestrieEntry, JSONValue, SealOptions, TokenNormalizer } from "#types"

/**
 * The record layout this builder writes.
 */
const LAYOUT = ancestrieLayout(ANCESTRIE_FORMAT_VERSION)

/**
 * Upper bound for an entry's parent count — the format stores it as u16.
 */
const U16_MAX = 0xff_ff

const UTF8_ENCODER = new TextEncoder()

interface TrieNode {
	edges: Map<string, TrieNode>
	entryIDs: number[]
}

interface EntryMeta {
	rank: number
	parentIDs: number[]
	payload?: { bytes: Uint8Array; isJSON: boolean }
}

/**
 * A trie state after canonical renumbering.
 *
 * It stores token-sorted edges, ascending entry ids, and the subtree maximum f32 rank.
 */
interface CanonicalState {
	edges: Array<[token: string, target: number]>
	entryIDs: number[]
	maxSubtreeRank: number
}

/**
 * The interval forest labels: pre/post per entry id, plus the pre-order entry
 * sequence (`ordinals`) and its inverse.
 */
interface IntervalForest {
	preOf: Map<number, number>
	postOf: Map<number, number>
	ordinals: number[]
	ordinalOf: Map<number, number>
}

/**
 * Refuses an id outside what the format's f64 id fields hold exactly: a non-negative safe integer.
 */
function assertID(value: number, label: string): void {
	if (!Number.isSafeInteger(value) || value < 0) {
		throw new TypeError(`${label} must be an integer in [0, 2^53), got ${value}`)
	}
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false

	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false
	}

	return true
}

function encodePayload(payload: Uint8Array | JSONValue | undefined): EntryMeta["payload"] {
	if (!payload) return undefined

	if (payload instanceof Uint8Array) {
		// Copied so a caller mutating its buffer after `add` cannot change what seals.
		return { bytes: new Uint8Array(payload), isJSON: false }
	}

	const json = JSON.stringify(payload)

	if (!json) {
		throw new TypeError("payload must be a Uint8Array or JSON-serializable")
	}

	return { bytes: UTF8_ENCODER.encode(json), isJSON: true }
}

/**
 * Renumber the trie canonically: a pre-order DFS that visits edges in sorted-token
 * order assigns every state its index (root = 0), independent of add order.
 */
function canonicalizeTrie(root: TrieNode, entriesByID: ReadonlyMap<number, EntryMeta>): CanonicalState[] {
	const indexOfNode = new Map<TrieNode, number>()
	const order: TrieNode[] = []
	const stack: TrieNode[] = [root]

	while (stack.length) {
		const node = stack.pop()!
		indexOfNode.set(node, order.length)
		order.push(node)
		const sortedTokens = [...node.edges.keys()].toSorted()

		// Pushed in reverse so the pop order — and therefore the numbering — follows sorted-token order.
		for (let i = sortedTokens.length - 1; i >= 0; i--) {
			stack.push(node.edges.get(sortedTokens[i]!)!)
		}
	}

	const states: CanonicalState[] = order.map((node) => {
		let maxRank = Number.NEGATIVE_INFINITY

		for (const id of node.entryIDs) {
			const rank = Math.fround(entriesByID.get(id)!.rank)

			if (rank > maxRank) {
				maxRank = rank
			}
		}

		return {
			edges: [...node.edges.keys()].toSorted().map((token): [string, number] => {
				return [token, indexOfNode.get(node.edges.get(token)!)!]
			}),
			entryIDs: node.entryIDs.toSorted((a, b) => a - b),
			maxSubtreeRank: maxRank,
		}
	})

	// Pre-order DFS numbering places every child at a higher index than its parent,
	// so a single reverse pass propagates `maxSubtreeRank` bottom-up in O(states + edges).
	for (let si = states.length - 1; si >= 0; si--) {
		const state = states[si]!
		let best = state.maxSubtreeRank

		for (const [, target] of state.edges) {
			const childRank = states[target]!.maxSubtreeRank

			if (childRank > best) {
				best = childRank
			}
		}

		state.maxSubtreeRank = best
	}

	return states
}

/**
 * Label the primary-parent forest with pre/post intervals from a single counter,
 * visiting roots and sibling lists in ascending-id order.
 *
 * @throws on a primary-parent cycle — an entry a root cannot reach.
 */
function labelForest(entriesByID: ReadonlyMap<number, EntryMeta>): IntervalForest {
	const childrenOf = new Map<number, number[]>()
	const rootIDs: number[] = []

	for (const [id, meta] of entriesByID) {
		const primary = meta.parentIDs[0]

		if (!primary || !entriesByID.has(primary)) {
			// No parents, or a declared parent absent from this build: a forest root.
			// The declared id is still stored in the parent table.
			rootIDs.push(id)
		} else {
			let siblings = childrenOf.get(primary)

			if (!siblings) {
				childrenOf.set(primary, (siblings = []))
			}

			siblings.push(id)
		}
	}

	const roots = rootIDs.toSorted((a, b) => a - b)

	for (const [primary, siblings] of childrenOf) {
		childrenOf.set(
			primary,
			siblings.toSorted((a, b) => a - b)
		)
	}

	const preOf = new Map<number, number>()
	const postOf = new Map<number, number>()
	const ordinalOf = new Map<number, number>()
	const ordinals: number[] = []
	let counter = 0

	const discover = (id: number): void => {
		preOf.set(id, counter++)
		ordinalOf.set(id, ordinals.length)
		ordinals.push(id)
	}

	for (const rootID of roots) {
		discover(rootID)
		const frames: Array<{ id: number; nextChild: number }> = [{ id: rootID, nextChild: 0 }]

		while (frames.length) {
			const frame = frames.at(-1)!
			const children = childrenOf.get(frame.id) ?? []

			if (frame.nextChild < children.length) {
				const childID = children[frame.nextChild]!

				frame.nextChild++
				discover(childID)
				frames.push({ id: childID, nextChild: 0 })
			} else {
				postOf.set(frame.id, counter++)
				frames.pop()
			}
		}
	}

	if (ordinals.length !== entriesByID.size) {
		const stranded = [...entriesByID.keys()].find((id) => !preOf.has(id))

		throw new Error(`primary-parent cycle: entry ${stranded} is not reachable from any forest root`)
	}

	return { preOf, postOf, ordinals, ordinalOf }
}

export class AncestrieBuilder {
	private readonly root: TrieNode = { edges: new Map(), entryIDs: [] }
	private readonly entriesByID = new Map<number, EntryMeta>()
	private readonly normalizeToken: TokenNormalizer | undefined

	constructor(options: AncestrieBuilderOptions = {}) {
		this.normalizeToken = options.normalizeToken
	}

	/**
	 * Number of unique entry ids added so far.
	 */
	get entryCount(): number {
		return this.entriesByID.size
	}

	/**
	 * Add one entry.
	 *
	 * The same `id` can appear under multiple token sequences (aliases).
	 * Its rank must match on every call.
	 *
	 * Parent ids and payload must also match.
	 * A divergence throws instead of silently keeping one value.
	 */
	add(entry: AncestrieEntry): void {
		const normalize = this.normalizeToken
		const tokens = normalize ? entry.tokens.map(normalize) : [...entry.tokens]

		if (!tokens.length) {
			throw new TypeError("an entry requires at least one token")
		}

		for (const token of tokens) {
			if (typeof token !== "string" || !token) {
				throw new TypeError(`entry ${entry.id} has an empty token after normalization`)
			}
		}

		assertID(entry.id, "entry id")

		if (typeof entry.rank !== "number" || !Number.isFinite(entry.rank)) {
			throw new TypeError(`entry ${entry.id} rank must be a finite number`)
		}

		if (entry.parentIDs.length > U16_MAX) {
			throw new RangeError(`entry ${entry.id} declares more than ${U16_MAX} parents`)
		}

		for (const parentID of entry.parentIDs) {
			assertID(parentID, `entry ${entry.id} parent id`)
		}

		this.registerMeta(entry)

		let node = this.root

		for (const token of tokens) {
			let next = node.edges.get(token)

			if (!next) {
				next = { edges: new Map(), entryIDs: [] }
				node.edges.set(token, next)
			}

			node = next
		}

		if (!node.entryIDs.includes(entry.id)) {
			node.entryIDs.push(entry.id)
		}
	}

	/**
	 * Seal into the versioned binary.
	 *
	 * This canonicalizes the trie and labels the primary-parent forest with pre/post intervals.
	 * It then serializes the result.
	 *
	 * @throws on a primary-parent cycle.
	 * Doesn't consume the builder — sealing twice yields identical bytes.
	 */
	seal(options: SealOptions = {}): Uint8Array {
		const states = canonicalizeTrie(this.root, this.entriesByID)
		const forest = labelForest(this.entriesByID)

		// Intern the sorted unique edge tokens before writing the string table.
		const tokenSet = new Set<string>()

		for (const state of states) {
			for (const [token] of state.edges) {
				tokenSet.add(token)
			}
		}

		const strings = [...tokenSet].toSorted()
		const stringIndex = new Map<string, number>()

		for (let i = 0; i < strings.length; i++) {
			stringIndex.set(strings[i]!, i)
		}

		const encodedStrings = strings.map((s) => UTF8_ENCODER.encode(s))
		const stringBytes = encodedStrings.reduce((sum, b) => sum + b.length, 0)

		// Count every record and byte range before computing section offsets.
		let edgeCount = 0
		let entryRefCount = 0

		for (const state of states) {
			edgeCount += state.edges.length
			entryRefCount += state.entryIDs.length
		}

		let parentIDCount = 0
		let payloadBytes = 0

		for (const id of forest.ordinals) {
			const meta = this.entriesByID.get(id)!
			parentIDCount += meta.parentIDs.length
			payloadBytes += meta.payload?.bytes.length ?? 0
		}

		const header: AncestrieHeader = {
			version: ANCESTRIE_FORMAT_VERSION,
			stateCount: states.length,
			edgeCount,
			entryRefCount,
			entryCount: forest.ordinals.length,
			parentIDCount,
			stringCount: strings.length,
			stringBytes,
			payloadBytes,
			metadataOffset: 0,
		}

		const sections = computeSections(header, LAYOUT)

		const metadataJSON = !options.metadata ? undefined : UTF8_ENCODER.encode(JSON.stringify(options.metadata))

		if (metadataJSON) {
			header.metadataOffset = sections.end
		}

		const totalSize = sections.end + (metadataJSON ? 4 + metadataJSON.length : 0)
		const bytes = new Uint8Array(totalSize)
		const view = new DataView(bytes.buffer)

		writeHeader(view, header)

		// Write the string offsets followed by the UTF-8 token bytes.
		let stringOffset = 0

		for (let i = 0; i < encodedStrings.length; i++) {
			view.setUint32(sections.stringOffsets + i * 4, stringOffset, true)
			bytes.set(encodedStrings[i]!, sections.stringData + stringOffset)
			stringOffset += encodedStrings[i]!.length
		}

		view.setUint32(sections.stringOffsets + encodedStrings.length * 4, stringOffset, true)

		// Write state records and edge records in state order.
		// Then write entry references in that order.
		let edgeIdx = 0
		let entryRefIdx = 0

		for (let si = 0; si < states.length; si++) {
			const state = states[si]!
			const statePos = sections.stateTable + si * LAYOUT.stateEntrySize

			view.setUint32(statePos, edgeIdx, true)
			view.setUint32(statePos + 4, state.edges.length, true)
			view.setUint32(statePos + 8, entryRefIdx, true)
			view.setUint32(statePos + 12, state.entryIDs.length, true)

			if (LAYOUT.hasSubtreeRank) {
				view.setFloat32(statePos + STATE_MAX_SUBTREE_RANK_OFFSET, state.maxSubtreeRank, true)
			}

			for (const [token, target] of state.edges) {
				const edgePos = sections.edgeTable + edgeIdx * EDGE_ENTRY_SIZE
				view.setUint32(edgePos, stringIndex.get(token)!, true)
				view.setUint32(edgePos + 4, target, true)

				edgeIdx++
			}

			// Rank-descending then id-ascending, so a reader's top-k at a state is its first k refs.
			// Ranks compare at f32 precision — the precision the artifact stores.
			const refs = state.entryIDs.toSorted((a, b) => {
				const rankA = Math.fround(this.entriesByID.get(a)!.rank)
				const rankB = Math.fround(this.entriesByID.get(b)!.rank)

				return rankB - rankA || a - b
			})

			for (const id of refs) {
				view.setUint32(sections.entryRefTable + entryRefIdx * ENTRY_REF_SIZE, forest.ordinalOf.get(id)!, true)

				entryRefIdx++
			}
		}

		// Write entries and parent IDs in forest pre-order.
		// Write payload bytes in the same order.
		let parentIdx = 0
		let payloadOffset = 0

		for (let ordinal = 0; ordinal < forest.ordinals.length; ordinal++) {
			const id = forest.ordinals[ordinal]!
			const meta = this.entriesByID.get(id)!
			const recordPos = sections.entryTable + ordinal * LAYOUT.recordSize
			const payload = meta.payload

			let flags = 0

			if (payload) {
				flags |= ENTRY_FLAG_HAS_PAYLOAD

				if (payload.isJSON) {
					flags |= ENTRY_FLAG_PAYLOAD_JSON
				}
			}

			writeID(view, recordPos, id, LAYOUT)
			view.setUint32(recordPos + LAYOUT.pre, forest.preOf.get(id)!, true)
			view.setUint32(recordPos + LAYOUT.post, forest.postOf.get(id)!, true)
			view.setFloat32(recordPos + LAYOUT.rank, meta.rank, true)
			view.setUint32(recordPos + LAYOUT.parentStart, parentIdx, true)
			view.setUint16(recordPos + LAYOUT.parentCount, meta.parentIDs.length, true)
			view.setUint16(recordPos + LAYOUT.flags, flags, true)
			view.setUint32(recordPos + LAYOUT.payloadStart, payloadOffset, true)
			view.setUint32(recordPos + LAYOUT.payloadLength, payload?.bytes.length ?? 0, true)

			for (const parentID of meta.parentIDs) {
				writeID(view, sections.parentTable + parentIdx * LAYOUT.idBytes, parentID, LAYOUT)

				parentIdx++
			}

			if (payload) {
				bytes.set(payload.bytes, sections.payloadBlob + payloadOffset)
				payloadOffset += payload.bytes.length
			}
		}

		// Write the ID index in ascending entry-ID order.
		const sortedIDs = forest.ordinals.toSorted((a, b) => a - b)

		for (let i = 0; i < sortedIDs.length; i++) {
			const indexPos = sections.idIndex + i * LAYOUT.idIndexEntrySize
			writeID(view, indexPos, sortedIDs[i]!, LAYOUT)
			view.setUint32(indexPos + LAYOUT.idIndexOrdinal, forest.ordinalOf.get(sortedIDs[i]!)!, true)
		}

		// Append optional metadata after all fixed-format sections.
		if (metadataJSON) {
			view.setUint32(sections.end, metadataJSON.length, true)
			bytes.set(metadataJSON, sections.end + 4)
		}

		return bytes
	}

	/**
	 * Record (or verify) the fields of an entry that depend on its id.
	 * The alias interface: every add of the same id must agree.
	 */
	private registerMeta(entry: AncestrieEntry): void {
		const payload = encodePayload(entry.payload)
		const existing = this.entriesByID.get(entry.id)

		if (!existing) {
			this.entriesByID.set(entry.id, {
				rank: entry.rank,
				parentIDs: [...entry.parentIDs],
				...(payload ? { payload } : {}),
			})

			return
		}

		const sameParents =
			existing.parentIDs.length === entry.parentIDs.length &&
			existing.parentIDs.every((p, i) => p === entry.parentIDs[i])

		const samePayload = existing.payload
			? payload && existing.payload.isJSON === payload.isJSON && bytesEqual(existing.payload.bytes, payload.bytes)
			: !payload

		// Math.fround: the artifact stores rank as f32, so two adds that agree at f32 precision agree.
		if (Math.fround(existing.rank) !== Math.fround(entry.rank) || !sameParents || !samePayload) {
			throw new Error(`entry ${entry.id} was added twice with diverging rank, parents, or payload`)
		}
	}
}
