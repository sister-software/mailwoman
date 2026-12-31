// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The gazetteer channel: per-piece features painted from a lexicon of place,
 *   street-type and locality surfaces.
 */

import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"

import type { TokenizedPiece } from "#input/byte-units"
import { PackedStringMap } from "#latn/packed-string-map"

/**
 * The GLX1 binary lexicon envelope magic (`"GLX1"` read as a little-endian u32).
 */
const GLX1_MAGIC = 0x31_58_4c_47

const GLX1_VERSION = 1

const GLX1_HEADER_BYTES = 20

function align4(offset: number): number {
	return (offset + 3) & ~3
}

/**
 * The width of the gazetteer candidate-tag channel.
 *
 * It must match the lexicon's `feature_dim` and the model's `gazetteer_feature_dim`.
 */
export const GAZETTEER_FEATURE_DIM = 5

/**
 * The width of the street-type evidence channel, checked against the lexicon's `feature_dim`.
 */
export const STREET_TYPE_FEATURE_DIM = 1

/**
 * Locality-surface evidence channel width (locality + locality_homograph).
 */
export const LOCALITY_SURFACE_FEATURE_DIM = 2

/**
 * The loaded lexicon — the JSON shape from build-gazetteer-anchor-lexicon.mjs.
 */
export interface GazetteerLexicon {
	featureDim: number
	slots: readonly string[]
	bits: Record<string, number>
	maxNgram: number

	/**
	 * Maps a lowercased n-gram to its slot bitmask for case-insensitive matching.
	 *
	 * {@link parseGazetteerLexicon} fills it with a {@link PackedStringMap};
	 * the painter reads it only through `get`.
	 */
	entries: Pick<ReadonlyMap<string, number>, "get">

	/**
	 * Maps an uppercase single-word code to its slot bitmask, matched case-sensitively against the surface.
	 */
	codeEntries: Pick<ReadonlyMap<string, number>, "get">

	/**
	 * Whether a matched span paints no tag when a span word or its nearest non-empty
	 * neighbor contains a decimal digit, read from the artifact's `rules.digit_guard`
	 * so training and inference apply the same rule.
	 */
	digitGuard: boolean
}

/**
 * Validates an already-parsed gazetteer lexicon object into a {@link GazetteerLexicon},
 * taking parsed JSON rather than a path so the module stays browser-safe.
 */
export function parseGazetteerLexicon(raw: {
	feature_dim: number
	slots: string[]
	bits: Record<string, number>
	max_ngram: number
	entries: Record<string, number>
	code_entries: Record<string, number>
	rules?: { digit_guard?: boolean }
}): GazetteerLexicon {
	if (typeof raw?.feature_dim !== "number" || raw.feature_dim <= 0) {
		throw new Error(`gazetteer lexicon: feature_dim must be a positive number, got ${raw?.feature_dim}`)
	}

	if (!Array.isArray(raw.slots) || !raw.slots.length) {
		throw new Error("gazetteer lexicon: slots must be a non-empty array")
	}

	if (typeof raw.max_ngram !== "number" || raw.max_ngram < 1) {
		throw new Error(`gazetteer lexicon: max_ngram must be >= 1, got ${raw.max_ngram}`)
	}

	for (const field of ["bits", "entries", "code_entries"] as const) {
		if (typeof raw[field] !== "object" || !raw[field]) {
			throw new Error(`gazetteer lexicon: ${field} must be an object`)
		}
	}

	return {
		featureDim: raw.feature_dim,
		slots: raw.slots,
		bits: raw.bits,
		maxNgram: raw.max_ngram,
		entries: PackedStringMap.from(raw.entries),
		codeEntries: PackedStringMap.from(raw.code_entries),
		digitGuard: raw.rules?.digit_guard === true,
	}
}

/**
 * Returns the sibling `.bin` path or URL for a `.json` lexicon path.
 * Returns `null` when `jsonPath` doesn't end with `.json`.
 */
export function binaryLexiconPathFor(jsonPath: string): string | null {
	if (!jsonPath.toLowerCase().endsWith(".json")) return null

	return `${jsonPath.slice(0, -5)}.bin`
}

/**
 * Reports whether `bytes` opens with the `GLX1` binary lexicon magic.
 */
export function isGazetteerLexiconBinary(bytes: Uint8Array): boolean {
	if (bytes.byteLength < GLX1_HEADER_BYTES) return false

	return new DataView(bytes.buffer, bytes.byteOffset, GLX1_HEADER_BYTES).getUint32(0, true) === GLX1_MAGIC
}

function toPackedStringMap(map: Pick<ReadonlyMap<string, number>, "get">, label: string): PackedStringMap {
	if (map instanceof PackedStringMap) return map

	if (Symbol.iterator in map) {
		return PackedStringMap.from(map as Iterable<readonly [string, number]>)
	}

	throw new Error(`serializeGazetteerLexiconBinary: ${label} must be a PackedStringMap or iterable map`)
}

/**
 * Serializes a {@link GazetteerLexicon} into a 4-byte-aligned `GLX1` binary envelope
 * containing the metadata block plus `PSM1` blobs for `entries` and `codeEntries`.
 */
export function serializeGazetteerLexiconBinary(lexicon: GazetteerLexicon): Uint8Array {
	const encoder = new TextEncoder()

	const metaBytes = encoder.encode(
		stringifyJSON({
			feature_dim: lexicon.featureDim,
			slots: lexicon.slots,
			bits: lexicon.bits,
			max_ngram: lexicon.maxNgram,
			digit_guard: lexicon.digitGuard,
		})
	)

	const entriesBytes = toPackedStringMap(lexicon.entries, "entries").toBinary()
	const codeEntriesBytes = toPackedStringMap(lexicon.codeEntries, "codeEntries").toBinary()

	const metaStart = GLX1_HEADER_BYTES
	const entriesStart = align4(metaStart + metaBytes.byteLength)
	const codeEntriesStart = align4(entriesStart + entriesBytes.byteLength)
	const totalBytes = codeEntriesStart + codeEntriesBytes.byteLength

	const out = new Uint8Array(totalBytes)
	const view = new DataView(out.buffer)

	view.setUint32(0, GLX1_MAGIC, true)
	view.setUint16(4, GLX1_VERSION, true)
	view.setUint16(6, 0, true)
	view.setUint32(8, metaBytes.byteLength, true)
	view.setUint32(12, entriesBytes.byteLength, true)
	view.setUint32(16, codeEntriesBytes.byteLength, true)

	out.set(metaBytes, metaStart)
	out.set(entriesBytes, entriesStart)
	out.set(codeEntriesBytes, codeEntriesStart)

	return out
}

interface BinaryLexiconMeta {
	feature_dim: number
	slots: string[]
	bits: Record<string, number>
	max_ngram: number
	digit_guard?: boolean
}

/**
 * Parses a `GLX1` binary lexicon directly into a {@link GazetteerLexicon} without
 * materializing a JavaScript object for the `entries` or `codeEntries` tables.
 */
export function parseGazetteerLexiconBinary(bytes: Uint8Array): GazetteerLexicon {
	if (bytes.byteLength < GLX1_HEADER_BYTES) {
		throw new Error(`gazetteer lexicon binary: buffer too small for GLX1 header (${bytes.byteLength} bytes)`)
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

	if (view.getUint32(0, true) !== GLX1_MAGIC) {
		throw new Error("gazetteer lexicon binary: bad GLX1 magic")
	}

	const version = view.getUint16(4, true)

	if (version !== GLX1_VERSION) {
		throw new Error(`gazetteer lexicon binary: unsupported GLX1 version ${version} (expected ${GLX1_VERSION})`)
	}

	const metaLen = view.getUint32(8, true)
	const entriesLen = view.getUint32(12, true)
	const codeEntriesLen = view.getUint32(16, true)

	const metaStart = GLX1_HEADER_BYTES
	const entriesStart = align4(metaStart + metaLen)
	const codeEntriesStart = align4(entriesStart + entriesLen)
	const totalBytes = codeEntriesStart + codeEntriesLen

	if (bytes.byteLength < totalBytes) {
		throw new Error(
			`gazetteer lexicon binary: truncated GLX1 buffer (need ${totalBytes} bytes, got ${bytes.byteLength})`
		)
	}

	const metaText = new TextDecoder().decode(bytes.subarray(metaStart, metaStart + metaLen))
	const meta = parseJSONStrict<BinaryLexiconMeta>(metaText)

	if (typeof meta?.feature_dim !== "number" || meta.feature_dim <= 0) {
		throw new Error(`gazetteer lexicon binary: feature_dim must be a positive number, got ${meta?.feature_dim}`)
	}

	if (!Array.isArray(meta.slots) || !meta.slots.length) {
		throw new Error("gazetteer lexicon binary: slots must be a non-empty array")
	}

	if (typeof meta.max_ngram !== "number" || meta.max_ngram < 1) {
		throw new Error(`gazetteer lexicon binary: max_ngram must be >= 1, got ${meta.max_ngram}`)
	}

	if (typeof meta.bits !== "object" || !meta.bits) {
		throw new Error("gazetteer lexicon binary: bits must be an object")
	}

	return {
		featureDim: meta.feature_dim,
		slots: meta.slots,
		bits: meta.bits,
		maxNgram: meta.max_ngram,
		entries: PackedStringMap.fromBinary(bytes.subarray(entriesStart, entriesStart + entriesLen)),
		codeEntries: PackedStringMap.fromBinary(bytes.subarray(codeEntriesStart, codeEntriesStart + codeEntriesLen)),
		digitGuard: meta.digit_guard === true,
	}
}

const hasDecimal = (word: string): boolean => /\p{Nd}/u.test(word)

function digitAdjacent(words: readonly NormWord[], i: number, matchedN: number): boolean {
	for (let k = i; k < i + matchedN; k++) {
		if (hasDecimal(words[k]!.text)) return true
	}

	let k = i - 1

	while (k >= 0 && !words[k]!.text) {
		k--
	}

	if (k >= 0 && hasDecimal(words[k]!.text)) return true
	k = i + matchedN

	while (k < words.length && !words[k]!.text) {
		k++
	}

	return k < words.length && hasDecimal(words[k]!.text)
}

function stripWord(word: string): string {
	let start = 0
	let end = word.length
	const alnum = (c: string) => /[\p{L}\p{N}]/u.test(c)

	while (start < end && !alnum(word[start]!)) {
		start++
	}

	while (end > start && !alnum(word[end - 1]!)) {
		end--
	}

	return word.slice(start, end)
}

function bitsToRow(bits: number, lexicon: GazetteerLexicon): number[] {
	return lexicon.slots.map((slot) => (bits & lexicon.bits[slot]! ? 1 : 0))
}

interface NormWord {
	begin: number
	end: number
	text: string
}

/**
 * Scan the raw surface and paint each char with its candidate-tag bitmask (mirrors the training encoder).
 */
export function gazetteerCharPaint(text: string, lexicon: GazetteerLexicon): number[] {
	const charBits = new Array<number>(text.length).fill(0)
	const wordRe = /\S+/g
	const words: NormWord[] = []
	let m: RegExpExecArray | null

	while ((m = wordRe.exec(text))) {
		const surface = m[0]
		const stripped = stripWord(surface)

		if (!stripped) {
			words.push({ begin: m.index, end: m.index, text: "" })

			continue
		}

		let head = 0
		const alnum = (c: string) => /[\p{L}\p{N}]/u.test(c)

		while (head < surface.length && !alnum(surface[head]!)) {
			head++
		}

		words.push({ begin: m.index + head, end: m.index + head + stripped.length, text: stripped })
	}

	let i = 0

	while (i < words.length) {
		if (!words[i]!.text) {
			i++

			continue
		}

		let matchedN = 0
		let matchedBits = 0
		const maxN = Math.min(lexicon.maxNgram, words.length - i)

		for (let n = maxN; n >= 1; n--) {
			const parts: string[] = []
			let ok = true

			for (let k = i; k < i + n; k++) {
				if (!words[k]!.text) {
					ok = false

					break
				}

				parts.push(words[k]!.text)
			}

			if (!ok) continue
			const key = parts.join(" ").toLowerCase()
			let bits = lexicon.entries.get(key) ?? 0

			if (n === 1) {
				// oxlint-disable-next-line oxc/bad-bitwise-operator -- intended bitmask accumulation rather than a mistyped logical or
				bits |= lexicon.codeEntries.get(parts[0]!) ?? 0
			}

			if (bits) {
				matchedN = n
				matchedBits = bits

				break
			}
		}

		if (matchedN) {
			if (lexicon.digitGuard && digitAdjacent(words, i, matchedN)) {
				i += matchedN

				continue
			}

			const begin = words[i]!.begin
			const end = words[i + matchedN - 1]!.end

			for (let c = begin; c < Math.min(end, text.length); c++) {
				charBits[c] = matchedBits
			}

			i += matchedN
		} else {
			i++
		}
	}

	return charBits
}

/**
 * Returns a copy of the gazetteer features with clues in the suppression window zeroed.
 *
 * Pieces within `window` of any piece with `anchorConfidence > 0` lose their clues.
 * A region clue before a US postcode otherwise strengthens `B-region` enough to change the postcode tag.
 */
export function suppressGazetteerNearPostcode(
	gazetteer: { features: number[][]; confidence: number[] },
	anchorConfidence: ReadonlyArray<number>,
	window = 1
): { features: number[][]; confidence: number[] } {
	const n = gazetteer.confidence.length
	const suppress = new Array<boolean>(n).fill(false)

	for (let i = 0; i < n; i++) {
		if ((anchorConfidence[i] ?? 0) > 0) {
			for (let d = -window; d <= window; d++) {
				const j = i + d

				if (j >= 0 && j < n && d !== 0) {
					suppress[j] = true
				}
			}
		}
	}

	const dim = gazetteer.features[0]?.length ?? 0

	return {
		features: gazetteer.features.map((row, i) => (suppress[i] ? new Array<number>(dim).fill(0) : row)),
		confidence: gazetteer.confidence.map((c, i) => (suppress[i] ? 0 : c)),
	}
}

/**
 * Projects per-character bitmasks onto `pieces`, giving each piece the bits of its
 * first non-whitespace character or `0` if it has none, so every channel built on
 * {@link gazetteerCharPaint} matches the label projection.
 */
export function projectCharBitsToPieces(
	text: string,
	pieces: ReadonlyArray<TokenizedPiece>,
	charBits: ReadonlyArray<number>
): number[] {
	return pieces.map((p) => {
		for (let c = p.start; c < p.end; c++) {
			if (c < text.length && !/\s/.test(text[c]!)) {
				return charBits[c]!
			}
		}

		return 0
	})
}

/**
 * Builds per-piece gazetteer features and confidences for `text`, with confidence
 * `1` wherever any lexicon bit fires.
 */
export function buildGazetteerFeatures(
	text: string,
	pieces: ReadonlyArray<TokenizedPiece>,
	lexicon: GazetteerLexicon
): { features: number[][]; confidence: number[] } {
	const pieceBits = projectCharBitsToPieces(text, pieces, gazetteerCharPaint(text, lexicon))
	const zero = () => new Array<number>(lexicon.featureDim).fill(0)
	const features: number[][] = []
	const confidence: number[] = []

	for (const bits of pieceBits) {
		features.push(bits ? bitsToRow(bits, lexicon) : zero())
		confidence.push(bits ? 1 : 0)
	}

	return { features, confidence }
}
