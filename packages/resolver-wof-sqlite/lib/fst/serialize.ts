// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Binary serialization for the FST gazetteer.
 *
 *   All integers are little-endian. The writer emits the current version. The reader accepts every earlier version.
 *
 *   - Header, 32 bytes: magic `FST\0`, version u16, flags u16 (bit 0 means `crossCountryBranches` is present),
 *     The header stores five u32 counts (stateCount, edgeCount, placeCount, stringCount, stringBytes).
 *     Its provenance offset is u32. The value 0 means the trailer is absent.
 *   - The string table contains `stringCount + 1` u32 offsets, with the final offset as a sentinel, followed by the UTF-8 data.
 *   - State table, 16 bytes per state: edgeStart u32, placeStart u32, edgeCount u32, placeCount u32. Before version
 *     4 the entry is 12 bytes with u16 counts.
 *   - Edge table, 8 bytes per edge: stringIdx u32, targetState u32.
 *   - Place table, 60 bytes per place: wofID u32, placetypeIdx u8, chainLen u8, crossCountryBranches u8,
 *     placeFlags u8 (bit 0 means `encyclopedic` is present), nameIdx u32, referential f32, lat f32, lon f32,
 *     eight u32 parent ids, encyclopedic f32. From version 6 the wofID and parent-id fields are indices into
 *     the id table. Before version 5 the entry is 56 bytes with no encyclopedic score.
 *   - Id table, from version 6: a u32 count, then one f64 WOF id per distinct id, ascending.
 *   - Provenance trailer: a u32 length followed by JSON.
 *
 *   Presence bits keep a missing value distinct from a stored zero.
 */

import { tryParsingJSON, stringifyJSON } from "@mailwoman/core/values/json"

import {
	compareUTF8Slices,
	decodePlaceEntry,
	EDGE_ENTRY_SIZE,
	FST_FORMAT_VERSION,
	FST_MAGIC_BYTES,
	HEADER_FLAG_AMBIGUITY,
	HEADER_FLAG_SLIM,
	HEADER_FLAG_SORTED_EDGES,
	HEADER_SIZE,
	idTableOffset,
	loadIDTable,
	NARROW_STATE_ENTRY_SIZE,
	PARENT_CHAIN_SLOTS,
	PLACE_FLAG_HAS_ENCYCLOPEDIC,
	PLACETYPE_ORDER,
	placeEntryLayout,
	sparseParentTableOffset,
	VERSION_SLIM_DECODER,
	VERSION_WIDE_STATE_COUNTERS,
	VERSION_WITH_METADATA,
	WIDE_STATE_ENTRY_SIZE,
} from "#fst/format"
import type { FSTNode } from "#fst/matcher"
import { FSTMatcher } from "#fst/matcher"
import type { FSTProvenance, PlaceEntry } from "#fst/types"

const MAGIC = Buffer.from(FST_MAGIC_BYTES)

/**
 * Maximum count of sparse parent entries stored in the u8 `chainLength` byte of a slim v7 place row.
 */
const MAX_SLIM_PARENTS = 255

/**
 * Options for {@link serializeFST}.
 */
export interface SerializeFSTOpts {
	/**
	 * When true, writes the 16-byte slim decoder-only place layout ({@link HEADER_FLAG_SLIM}),
	 * omitting coordinates, encyclopedic scores, and unused parent-chain slots while retaining
	 * a sparse region-parent table for places co-located with a `region` at the same state.
	 *
	 * @defaultValue `false`
	 */
	slim?: boolean
}

/**
 * The id table for `nodes`: every place's id (and, for non-slim builds, its first
 * {@link PARENT_CHAIN_SLOTS} valid parent ids), distinct and ascending, with each id's index.
 *
 * @throws When an id isn't a safe integer.
 * An f64 holds only safe integers exactly.
 */
function buildIDTable(nodes: readonly FSTNode[], slim: boolean): { ids: number[]; indexOf: Map<number, number> } {
	const distinct = new Set<number>()

	for (const node of nodes) {
		for (const place of node.places) {
			distinct.add(place.wofID)

			if (!slim) {
				for (const id of validParentChain(place.parentChain)) {
					distinct.add(id)
				}
			}
		}
	}

	const ids = [...distinct].toSorted((a, b) => a - b)

	for (const id of ids) {
		if (!Number.isSafeInteger(id)) throw new RangeError(`serializeFST: WOF id ${id} is not a safe integer`)
	}

	return { ids, indexOf: new Map(ids.map((id, index) => [id, index])) }
}

/**
 * Collects `(placeIndex, parentWOFID)` pairs that slim decoder FSTs retain so the anchor-region
 * boost still detects localities sitting inside an anchored region sharing the same surface.
 */
function collectSlimRegionParents(nodes: readonly FSTNode[]): {
	pairs: Array<{ placeIdx: number; parentID: number }>
	countsByPlace: Uint8Array
} {
	let totalPlaces = 0

	for (const node of nodes) {
		totalPlaces += node.places.length
	}

	const countsByPlace = new Uint8Array(totalPlaces)
	const pairs: Array<{ placeIdx: number; parentID: number }> = []
	let placeIdx = 0

	for (const node of nodes) {
		let regionIDs: Set<number> | null = null

		for (const place of node.places) {
			if (place.placetype === "region") {
				regionIDs ??= new Set()
				regionIDs.add(place.wofID)
			}
		}

		for (const place of node.places) {
			if (regionIDs) {
				let kept = 0

				for (const id of validParentChain(place.parentChain)) {
					if (regionIDs.has(id) && kept < MAX_SLIM_PARENTS) {
						pairs.push({ placeIdx, parentID: id })

						kept++
					}
				}

				countsByPlace[placeIdx] = kept
			}

			placeIdx++
		}
	}

	return { pairs, countsByPlace }
}

/**
 * The parent ids a place entry stores: the first eight positive ids,
 * since WOF uses negative ids such as -1 as sentinels.
 */
function validParentChain(chain: readonly number[]): number[] {
	return chain.filter((id) => id > 0).slice(0, PARENT_CHAIN_SLOTS)
}

const placetypeToIdx = new Map<string, number>(PLACETYPE_ORDER.map((placetype, index) => [placetype, index]))

function writePlaceEntry(
	buf: Buffer,
	pp: number,
	place: PlaceEntry,
	placeLayout: ReturnType<typeof placeEntryLayout>,
	idIndexOf: ReadonlyMap<number, number>,
	nameIdx: number,
	hasAmbiguity: boolean,
	slimParentCount: number | null
): void {
	buf.writeUInt32LE(idIndexOf.get(place.wofID)!, pp)
	buf.writeUInt8(placetypeToIdx.get(place.placetype) ?? 0, pp + placeLayout.placetype)

	buf.writeUInt8(
		hasAmbiguity ? Math.min(place.crossCountryBranches ?? 0, MAX_SLIM_PARENTS) : 0,
		pp + placeLayout.crossCountryBranches
	)

	buf.writeUInt32LE(nameIdx, pp + placeLayout.name)
	buf.writeFloatLE(place.referential, pp + placeLayout.referential)

	if (slimParentCount !== null) {
		buf.writeUInt8(slimParentCount, pp + placeLayout.chainLength)
		buf.writeUInt8(0, pp + placeLayout.flags)

		return
	}

	const validChain = validParentChain(place.parentChain)
	const chainLen = validChain.length
	buf.writeUInt8(chainLen, pp + placeLayout.chainLength)

	// An absent encyclopedic score writes flag 0 and a 0.0 float.
	// Readers skip the float when the flag is 0.
	const hasEncyclopedic = place.encyclopedic != null
	buf.writeUInt8(hasEncyclopedic ? PLACE_FLAG_HAS_ENCYCLOPEDIC : 0, pp + placeLayout.flags)
	buf.writeFloatLE(place.lat, pp + placeLayout.latitude)
	buf.writeFloatLE(place.lon, pp + placeLayout.longitude)

	for (let ci = 0; ci < PARENT_CHAIN_SLOTS; ci++) {
		buf.writeUInt32LE(ci < chainLen ? idIndexOf.get(validChain[ci]!)! : 0, pp + placeLayout.chain + ci * 4)
	}

	buf.writeFloatLE(place.encyclopedic ?? 0, pp + placeLayout.encyclopedic!)
}

/**
 * Serializes a matcher, with optional provenance, into the current FST binary format.
 *
 * Per-state edges are sorted in UTF-8 byte order so {@link BinaryFSTMatcher}
 * binary-searches them directly without allocating hash tables.
 */
export function serializeFST(matcher: FSTMatcher, provenance?: FSTProvenance, opts: SerializeFSTOpts = {}): Buffer {
	const slim = opts.slim === true
	const placeLayout = placeEntryLayout(FST_FORMAT_VERSION, slim)
	const nodes = matcher.toNodes() as FSTNode[]

	const stringMap = new Map<string, number>()
	const strings: string[] = []

	function intern(s: string): number {
		let idx = stringMap.get(s)

		if (typeof idx !== "number") {
			idx = strings.length
			strings.push(s)
			stringMap.set(s, idx)
		}

		return idx
	}

	for (const node of nodes) {
		for (const token of node.edges.keys()) {
			intern(token)
		}

		for (const place of node.places) {
			intern(place.name)
		}
	}

	const encodedStrings = strings.map((s) => Buffer.from(s, "utf8"))
	const stringBytes = encodedStrings.reduce((sum, b) => sum + b.length, 0)

	let totalEdges = 0
	let totalPlaces = 0

	for (const node of nodes) {
		totalEdges += node.edges.size
		totalPlaces += node.places.length
	}

	const stringTableSize = (strings.length + 1) * 4 + stringBytes
	const stateTableSize = nodes.length * WIDE_STATE_ENTRY_SIZE
	const edgeTableSize = totalEdges * EDGE_ENTRY_SIZE
	const placeTableSize = totalPlaces * placeLayout.size
	const idTable = buildIDTable(nodes, slim)
	const idTableSize = 4 + idTable.ids.length * 8
	const slimParents = slim ? collectSlimRegionParents(nodes) : null
	const sparseParentTableSize = slimParents ? 4 + slimParents.pairs.length * 8 : 0
	const provenanceJson = provenance ? Buffer.from(stringifyJSON(provenance), "utf8") : null
	const provenanceSize = provenanceJson ? 4 + provenanceJson.length : 0

	const binarySize =
		HEADER_SIZE +
		stringTableSize +
		stateTableSize +
		edgeTableSize +
		placeTableSize +
		idTableSize +
		sparseParentTableSize

	const totalSize = binarySize + provenanceSize
	const buf = Buffer.alloc(totalSize)
	let pos = 0

	// Flag bit 0 marks `crossCountryBranches`, bit 1 marks slim 16-byte places, bit 2 marks UTF-8 sorted edges.
	const hasAmbiguity = nodes.some((n) => n.places.some((p) => p.crossCountryBranches != null))

	const headerFlags =
		HEADER_FLAG_SORTED_EDGES | (hasAmbiguity ? HEADER_FLAG_AMBIGUITY : 0) | (slim ? HEADER_FLAG_SLIM : 0)

	MAGIC.copy(buf, pos)
	pos += 4
	buf.writeUInt16LE(FST_FORMAT_VERSION, pos)
	pos += 2
	buf.writeUInt16LE(headerFlags, pos)
	pos += 2
	buf.writeUInt32LE(nodes.length, pos)
	pos += 4
	buf.writeUInt32LE(totalEdges, pos)
	pos += 4
	buf.writeUInt32LE(totalPlaces, pos)
	pos += 4
	buf.writeUInt32LE(strings.length, pos)
	pos += 4
	buf.writeUInt32LE(stringBytes, pos)
	pos += 4
	buf.writeUInt32LE(provenanceJson ? binarySize : 0, pos)
	pos += 4

	let strOffset = 0

	for (const encoded of encodedStrings) {
		buf.writeUInt32LE(strOffset, pos)
		pos += 4
		strOffset += encoded.length
	}

	// The final offset is the sentinel that ends the last string.
	buf.writeUInt32LE(strOffset, pos)
	pos += 4

	for (const encoded of encodedStrings) {
		encoded.copy(buf, pos)
		pos += encoded.length
	}

	const stateTableStart = pos
	const edgeTableStart = stateTableStart + stateTableSize
	const placeTableStart = edgeTableStart + edgeTableSize

	let edgeIdx = 0
	let placeIdx = 0

	for (let si = 0; si < nodes.length; si++) {
		const node = nodes[si]!
		const sp = stateTableStart + si * WIDE_STATE_ENTRY_SIZE

		buf.writeUInt32LE(edgeIdx, sp)
		buf.writeUInt32LE(placeIdx, sp + 4)
		buf.writeUInt32LE(node.edges.size, sp + 8)
		buf.writeUInt32LE(node.places.length, sp + 12)

		// Sort outgoing edges by their UTF-8 byte sequence so binary search needs no hash table.
		const sortedEdges: Array<{ strIdx: number; target: number }> = []

		for (const [token, target] of node.edges) {
			sortedEdges.push({ strIdx: intern(token), target })
		}

		if (sortedEdges.length > 1) {
			sortedEdges.sort((a, b) => {
				const bufA = encodedStrings[a.strIdx]!
				const bufB = encodedStrings[b.strIdx]!

				return compareUTF8Slices(bufA, 0, bufA.length, bufB, 0, bufB.length)
			})
		}

		for (const edge of sortedEdges) {
			const ep = edgeTableStart + edgeIdx * EDGE_ENTRY_SIZE
			buf.writeUInt32LE(edge.strIdx, ep)
			buf.writeUInt32LE(edge.target, ep + 4)

			edgeIdx++
		}

		for (const place of node.places) {
			writePlaceEntry(
				buf,
				placeTableStart + placeIdx * placeLayout.size,
				place,
				placeLayout,
				idTable.indexOf,
				intern(place.name),
				hasAmbiguity,
				slimParents ? slimParents.countsByPlace[placeIdx]! : null
			)

			placeIdx++
		}
	}

	const idTableStart = idTableOffset(placeTableStart, totalPlaces, placeLayout)
	buf.writeUInt32LE(idTable.ids.length, idTableStart)

	for (const [index, id] of idTable.ids.entries()) {
		buf.writeDoubleLE(id, idTableStart + 4 + index * 8)
	}

	if (slimParents) {
		const sparseStart = sparseParentTableOffset(idTableStart, idTable.ids.length)
		buf.writeUInt32LE(slimParents.pairs.length, sparseStart)

		for (let i = 0; i < slimParents.pairs.length; i++) {
			const pair = slimParents.pairs[i]!
			const pairOffset = sparseStart + 4 + i * 8
			buf.writeUInt32LE(pair.placeIdx, pairOffset)
			buf.writeUInt32LE(idTable.indexOf.get(pair.parentID)!, pairOffset + 4)
		}
	}

	if (provenanceJson) {
		const trailerStart = binarySize
		buf.writeUInt32LE(provenanceJson.length, trailerStart)
		provenanceJson.copy(buf, trailerStart + 4)
	}

	return buf
}

/**
 * Deserializes an FST binary of any supported version into a matcher.
 *
 * @throws When the buffer is too small, has the wrong magic, or has an unsupported version.
 */
export function deserializeFST(buf: Buffer): FSTMatcher {
	if (buf.length < HEADER_SIZE) throw new Error("FST buffer too small for header")

	if (!buf.subarray(0, 4).equals(MAGIC)) throw new Error("FST magic mismatch")
	const version = buf.readUInt16LE(4)

	if (version < 1 || version > FST_FORMAT_VERSION) {
		throw new Error(`FST version ${version} unsupported (expected 1..${FST_FORMAT_VERSION})`)
	}

	const flags = buf.readUInt16LE(6)
	const hasAmbiguity = (flags & HEADER_FLAG_AMBIGUITY) === HEADER_FLAG_AMBIGUITY
	const isSlim = version >= VERSION_SLIM_DECODER && (flags & HEADER_FLAG_SLIM) === HEADER_FLAG_SLIM
	const placeLayout = placeEntryLayout(version, isSlim)
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)

	const stateCount = buf.readUInt32LE(8)
	const edgeCount = buf.readUInt32LE(12)
	const placeCount = buf.readUInt32LE(16)
	const stringCount = buf.readUInt32LE(20)
	const stringBytes = buf.readUInt32LE(24)

	let pos = HEADER_SIZE

	const strOffsets = new Uint32Array(stringCount + 1)

	for (let i = 0; i <= stringCount; i++) {
		strOffsets[i] = buf.readUInt32LE(pos)
		pos += 4
	}

	const strDataStart = pos
	const strings: string[] = new Array(stringCount)

	for (let i = 0; i < stringCount; i++) {
		const start = strDataStart + strOffsets[i]!
		const end = strDataStart + strOffsets[i + 1]!
		strings[i] = buf.toString("utf8", start, end)
	}

	pos += stringBytes

	const stateEntrySize = version >= VERSION_WIDE_STATE_COUNTERS ? WIDE_STATE_ENTRY_SIZE : NARROW_STATE_ENTRY_SIZE
	const stateTableStart = pos
	const edgeTableStart = stateTableStart + stateCount * stateEntrySize
	const placeTableStart = edgeTableStart + edgeCount * EDGE_ENTRY_SIZE
	const idTableStart = idTableOffset(placeTableStart, placeCount, placeLayout)
	const ids = loadIDTable(view, idTableStart, placeLayout)
	const sparseParentTableStart = isSlim && ids ? sparseParentTableOffset(idTableStart, ids.length) : 0

	const nodes: FSTNode[] = new Array(stateCount)

	for (let si = 0; si < stateCount; si++) {
		const sp = stateTableStart + si * stateEntrySize
		const edgeStart = buf.readUInt32LE(sp)
		const placeStart = buf.readUInt32LE(sp + 4)

		const edgeCountForState =
			version >= VERSION_WIDE_STATE_COUNTERS ? buf.readUInt32LE(sp + 8) : buf.readUInt16LE(sp + 8)

		const placeCountForState =
			version >= VERSION_WIDE_STATE_COUNTERS ? buf.readUInt32LE(sp + 12) : buf.readUInt16LE(sp + 10)

		const edges = new Map<string, number>()

		for (let ei = 0; ei < edgeCountForState; ei++) {
			const ep = edgeTableStart + (edgeStart + ei) * EDGE_ENTRY_SIZE
			const stringIdx = buf.readUInt32LE(ep)
			const target = buf.readUInt32LE(ep + 4)
			edges.set(strings[stringIdx]!, target)
		}

		const places: PlaceEntry[] = new Array(placeCountForState)

		for (let pi = 0; pi < placeCountForState; pi++) {
			const globalPlaceIndex = placeStart + pi

			places[pi] = decodePlaceEntry(
				view,
				placeTableStart + globalPlaceIndex * placeLayout.size,
				version,
				placeLayout,
				hasAmbiguity,
				(index) => strings[index]!,
				ids,
				isSlim ? { placeIndex: globalPlaceIndex, tableStart: sparseParentTableStart } : undefined
			)
		}

		nodes[si] = { edges, places }
	}

	return FSTMatcher.fromNodes(nodes)
}

/**
 * Reads the provenance trailer from an FST binary, or returns `undefined`
 * when the file has none or it cannot be parsed.
 */
export function readFSTProvenance(buf: Buffer): FSTProvenance | null {
	if (buf.length < HEADER_SIZE) return null

	if (!buf.subarray(0, 4).equals(MAGIC)) return null
	const version = buf.readUInt16LE(4)

	if (version < VERSION_WITH_METADATA) return null
	const provenanceOffset = buf.readUInt32LE(28)

	if (provenanceOffset === 0 || provenanceOffset >= buf.length) return null

	try {
		const jsonLen = buf.readUInt32LE(provenanceOffset)
		const jsonStr = buf.toString("utf8", provenanceOffset + 4, provenanceOffset + 4 + jsonLen)

		return tryParsingJSON<FSTProvenance>(jsonStr) ?? null
	} catch {
		return null
	}
}
