// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic Unicode unitizer, lowercase-folded byte packer, and boundary/case encoder.
 *
 * Mirrors `packages/mtf/crates/mtf-channels/src/byte_units.rs` across v14 training and inference.
 *
 * Browser-safe: imports no `node:` modules.
 */

/**
 * Byte id used for padding inside a fixed-width unit byte window.
 *
 * Values `0..=255` represent UTF-8 bytes, giving a 257-entry byte vocabulary.
 */
export const BYTE_PAD_ID = 256

/**
 * Default byte window width per unit (`48` bytes covers 16 3-byte Indic scalars or 48 ASCII chars).
 */
export const DEFAULT_BYTE_WINDOW = 48

/**
 * Default maximum number of byte units fed to the encoder (`max_length`).
 */
export const DEFAULT_MAX_BYTE_UNITS = 128

/**
 * Number of explicit case-shape embedding rows (`0..=4` plus `5` padding).
 */
export const CASE_VOCAB_SIZE = 6

/**
 * Sentinel padding id for unused sequence slots in `caseIds`.
 */
export const CASE_PAD_ID = 5

/**
 * Number of combined `(left, right)` boundary embedding rows (`4 * 4 = 16` plus `16` padding).
 */
export const BOUNDARY_VOCAB_SIZE = 17

/**
 * Sentinel padding id for unused sequence slots in `boundaryIds`.
 */
export const BOUNDARY_PAD_ID = 16

/**
 * Explicit capitalization class of a unit before lowercase byte folding (`arXiv:2608.08847`).
 */
export const CaseShape = {
	Caseless: "caseless",
	Lower: "lower",
	Upper: "upper",
	Title: "title",
	Mixed: "mixed",
} as const

export type CaseShape = (typeof CaseShape)[keyof typeof CaseShape]

/**
 * Integer embedding id for each {@link CaseShape} value, matching Rust `CaseShape`.
 */
export const CASE_SHAPE_ID: Readonly<Record<CaseShape, number>> = {
	caseless: 0,
	lower: 1,
	upper: 2,
	title: 3,
	mixed: 4,
}

/**
 * Boundary transition immediately preceding or following one unit.
 */
export const UnitBoundary = {
	Edge: "edge",
	Attached: "attached",
	Space: "space",
	Newline: "newline",
} as const

export type UnitBoundary = (typeof UnitBoundary)[keyof typeof UnitBoundary]

/**
 * Integer code (`0..=3`) for each {@link UnitBoundary} transition, matching Rust `UnitBoundary`.
 */
export const UNIT_BOUNDARY_CODE: Readonly<Record<UnitBoundary, number>> = {
	edge: 0,
	attached: 1,
	space: 2,
	newline: 3,
}

/**
 * Packs `(left, right)` boundary transitions into one id in `0..=15`.
 */
export function packBoundaryID(left: UnitBoundary, right: UnitBoundary): number {
	return UNIT_BOUNDARY_CODE[left] * 4 + UNIT_BOUNDARY_CODE[right]
}

/**
 * A tokenized unit paired with its UTF-16 char-range in the original input and optional
 * explicit boundary and case-shape metadata for trace display and debugging.
 */
export interface TokenizedPiece {
	/**
	 * The unit's original substring in `raw` (preserving source casing).
	 */
	piece: string
	/**
	 * The piece id (`0` for byte-stem units).
	 */
	id: number
	/**
	 * Inclusive start UTF-16 offset in the original input.
	 */
	start: number
	/**
	 * Exclusive end UTF-16 offset in the original input.
	 */
	end: number
	/**
	 * Boundary immediately preceding this unit (`edge` at start of string).
	 */
	leftBoundary?: UnitBoundary
	/**
	 * Boundary immediately following this unit (`edge` at end of string).
	 */
	rightBoundary?: UnitBoundary
	/**
	 * Explicit case class before lowercase byte folding.
	 */
	caseShape?: CaseShape
}

/**
 * One segmented unit of raw text with UTF-16 character offsets, lowercase-folded UTF-8 bytes,
 * explicit case shape, and left/right boundary transitions.
 */
export interface ByteUnit {
	/**
	 * The unit's original substring from `raw`, carrying zero leading or trailing whitespace.
	 */
	text: string
	/**
	 * Inclusive UTF-16 start offset in `raw`.
	 */
	start: number
	/**
	 * Exclusive UTF-16 end offset in `raw`.
	 */
	end: number
	/**
	 * Unicode-lowercased UTF-8 bytes of {@link text}.
	 */
	bytes: Uint8Array
	/**
	 * Explicit capitalization shape of {@link text} before lowercase folding.
	 */
	caseShape: CaseShape
	/**
	 * Boundary transition immediately before this unit.
	 */
	leftBoundary: UnitBoundary
	/**
	 * Boundary transition immediately after this unit.
	 */
	rightBoundary: UnitBoundary
}

/**
 * Configuration of a `byte-stem` encoder read from `model-card.json`.
 */
export interface ByteStemInterface {
	byteWindow: number
	maxLength: number
}

const RE_CJK_SCRIPT = /^(?:\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana})$/u
const RE_DECIMAL = /^\p{Nd}$/u
const RE_LETTER = /^\p{L}$/u
const RE_COMBINING_MARK = /^(?:\p{Mn}|\p{Mc})$/u
const RE_UPPER = /^\p{Uppercase}$/u
const RE_LOWER = /^\p{Lowercase}$/u

let utf8Encoder: TextEncoder | null = null

function encodeUTF8(text: string): Uint8Array {
	utf8Encoder ??= new TextEncoder()

	return utf8Encoder.encode(text)
}

/**
 * Matches Python 3.12's `str.isspace` (`mtf-channels::python_text::is_space`).
 */
function isUnicodeSpace(cp: number): boolean {
	return (
		(cp >= 0x00_09 && cp <= 0x00_0d) ||
		(cp >= 0x00_1c && cp <= 0x00_20) ||
		cp === 0x00_85 ||
		cp === 0x00_a0 ||
		cp === 0x16_80 ||
		(cp >= 0x20_00 && cp <= 0x20_0a) ||
		cp === 0x20_28 ||
		cp === 0x20_29 ||
		cp === 0x20_2f ||
		cp === 0x20_5f ||
		cp === 0x30_00
	)
}

function isNewlineCodepoint(cp: number): boolean {
	return cp === 0x00_0a || cp === 0x00_0d || cp === 0x00_85 || cp === 0x20_28 || cp === 0x20_29
}

function isDefaultIgnorable(cp: number): boolean {
	return (
		cp === 0x00_ad ||
		cp === 0x03_4f ||
		cp === 0x06_1c ||
		cp === 0x20_0b ||
		cp === 0x20_0e ||
		cp === 0x20_0f ||
		cp === 0x20_60 ||
		cp === 0xfe_ff
	)
}

/**
 * Returns whether one scalar belongs to an unspaced East Asian ideograph, kana,
 * CJK iteration mark (`々`, `〇`), or Hangul block.
 */
function isUnspacedCJK(cp: number, ch: string): boolean {
	if (
		(cp >= 0x11_00 && cp <= 0x11_ff) ||
		(cp >= 0x2e_80 && cp <= 0x2f_df) ||
		cp === 0x30_05 ||
		cp === 0x30_07 ||
		(cp >= 0x30_40 && cp <= 0x30_ff) ||
		(cp >= 0x31_30 && cp <= 0x31_8f) ||
		(cp >= 0x31_f0 && cp <= 0x31_ff) ||
		(cp >= 0x34_00 && cp <= 0x4d_bf) ||
		(cp >= 0x4e_00 && cp <= 0x9f_ff) ||
		(cp >= 0xac_00 && cp <= 0xd7_a3) ||
		(cp >= 0xf9_00 && cp <= 0xfa_ff) ||
		(cp >= 0xff_65 && cp <= 0xff_9f) ||
		(cp >= 0x2_00_00 && cp <= 0x2_fa_1f) ||
		(cp >= 0x3_00_00 && cp <= 0x3_23_af)
	) {
		return true
	}

	return RE_CJK_SCRIPT.test(ch)
}

/**
 * Returns whether `cp` is in an unspaced Southeast Asian script (Thai, Lao, Myanmar, Khmer).
 *
 * Base characters plus trailing combining marks emit one grapheme unit.
 */
function isUnspacedSEAScript(cp: number): boolean {
	return (
		(cp >= 0x0e_00 && cp <= 0x0e_7f) || // Thai
		(cp >= 0x0e_80 && cp <= 0x0e_ff) || // Lao
		(cp >= 0x10_00 && cp <= 0x10_9f) || // Myanmar
		(cp >= 0x17_80 && cp <= 0x17_ff) || // Khmer
		(cp >= 0x19_e0 && cp <= 0x19_ff) || // Khmer Symbols
		(cp >= 0xa9_e0 && cp <= 0xa9_ff) || // Myanmar Extended-B
		(cp >= 0xaa_60 && cp <= 0xaa_7f) // Myanmar Extended-A
	)
}

/**
 * Classifies the explicit capitalization shape of `text` before lowercase folding.
 */
export function classifyCaseShape(text: string): CaseShape {
	let upperCount = 0
	let lowerCount = 0
	let firstIsUpper = false
	let seenCased = false

	for (const ch of text) {
		if (RE_UPPER.test(ch)) {
			if (!seenCased) {
				firstIsUpper = true
				seenCased = true
			}

			upperCount++
		} else if (RE_LOWER.test(ch)) {
			if (!seenCased) {
				seenCased = true
			}

			lowerCount++
		}
	}

	if (!seenCased) return CaseShape.Caseless

	if (upperCount === 0) return CaseShape.Lower

	if (lowerCount === 0) return CaseShape.Upper

	if (firstIsUpper && upperCount === 1) return CaseShape.Title

	return CaseShape.Mixed
}

/**
 * Segments `raw` left-to-right into deterministic {@link ByteUnit}s with lowercase-folded
 * UTF-8 bytes, explicit case shapes, and explicit left/right boundary markers.
 */
export function segmentByteUnits(raw: string): readonly ByteUnit[] {
	const units: ByteUnit[] = []
	const len = raw.length
	let pos = 0
	let pendingGap: UnitBoundary = UnitBoundary.Edge

	const pushUnit = (text: string, start: number, end: number, folded: string, caseShape: CaseShape): void => {
		const left = !units.length ? UnitBoundary.Edge : pendingGap
		const prev = units.at(-1)

		if (prev) {
			prev.rightBoundary = left
		}

		units.push({
			text,
			start,
			end,
			bytes: encodeUTF8(folded),
			caseShape,
			leftBoundary: left,
			rightBoundary: UnitBoundary.Edge,
		})

		pendingGap = UnitBoundary.Attached
	}

	while (pos < len) {
		const cp = raw.codePointAt(pos)!
		const step = cp > 0xff_ff ? 2 : 1

		if (isUnicodeSpace(cp)) {
			const gap = isNewlineCodepoint(cp) ? UnitBoundary.Newline : UnitBoundary.Space

			if (units.length && UNIT_BOUNDARY_CODE[gap] > UNIT_BOUNDARY_CODE[pendingGap]) {
				pendingGap = gap
			}

			pos += step

			continue
		}

		if (isDefaultIgnorable(cp)) {
			pos += step

			continue
		}

		const start = pos
		const ch = raw.slice(pos, pos + step)

		if (isUnspacedCJK(cp, ch)) {
			pos += step
			pushUnit(ch, start, pos, ch.toLowerCase(), classifyCaseShape(ch))

			continue
		}

		if (isUnspacedSEAScript(cp) && !RE_DECIMAL.test(ch)) {
			pos += step

			while (pos < len) {
				const nextCp = raw.codePointAt(pos)!
				const nextStep = nextCp > 0xff_ff ? 2 : 1
				const nextCh = raw.slice(pos, pos + nextStep)

				if (!RE_COMBINING_MARK.test(nextCh)) break
				pos += nextStep
			}

			const text = raw.slice(start, pos)

			pushUnit(text, start, pos, text, CaseShape.Caseless)

			continue
		}

		if (RE_DECIMAL.test(ch)) {
			pos += step

			while (pos < len) {
				const nextCp = raw.codePointAt(pos)!
				const nextStep = nextCp > 0xff_ff ? 2 : 1
				const nextCh = raw.slice(pos, pos + nextStep)

				if (!RE_DECIMAL.test(nextCh)) break
				pos += nextStep
			}

			const text = raw.slice(start, pos)

			pushUnit(text, start, pos, text, CaseShape.Caseless)

			continue
		}

		if (RE_LETTER.test(ch) || RE_COMBINING_MARK.test(ch)) {
			pos += step

			while (pos < len) {
				const nextCp = raw.codePointAt(pos)!
				const nextStep = nextCp > 0xff_ff ? 2 : 1
				const nextCh = raw.slice(pos, pos + nextStep)

				if (isUnspacedCJK(nextCp, nextCh) || (isUnspacedSEAScript(nextCp) && !RE_DECIMAL.test(nextCh))) break

				if (isDefaultIgnorable(nextCp)) break

				if (!RE_LETTER.test(nextCh) && !RE_COMBINING_MARK.test(nextCh)) break
				pos += nextStep
			}

			const text = raw.slice(start, pos)

			pushUnit(text, start, pos, text.toLowerCase(), classifyCaseShape(text))

			continue
		}

		pos += step
		pushUnit(ch, start, pos, ch.toLowerCase(), classifyCaseShape(ch))
	}

	return units
}

/**
 * Converts segmented {@link ByteUnit}s into {@link TokenizedPiece}s with boundary metadata.
 */
export function byteUnitsToPieces(units: readonly ByteUnit[]): TokenizedPiece[] {
	return units.map((unit) => ({
		piece: unit.text,
		id: 0,
		start: unit.start,
		end: unit.end,
		leftBoundary: unit.leftBoundary,
		rightBoundary: unit.rightBoundary,
		caseShape: unit.caseShape,
	}))
}

/**
 * Returns the raw-case UTF-8 bytes of `unit.text` for pre-v14 byte-stem graphs
 * that declare no `case_ids` input.
 */
export function rawByteUnitBytes(unit: ByteUnit): Uint8Array {
	return encodeUTF8(unit.text)
}

/**
 * Returns the largest byte length `<= maxBytes` on a UTF-8 scalar boundary.
 *
 * Multibyte scalars are excluded in full rather than split mid-codepoint.
 */
export function clampUTF8ByteLength(bytes: Uint8Array, maxBytes: number): number {
	if (bytes.length <= maxBytes) return bytes.length

	if (maxBytes <= 0) return 0

	let end = maxBytes

	if ((bytes[end]! & 0xc0) === 0x80) {
		while (end > 0 && (bytes[end - 1]! & 0xc0) === 0x80) {
			end--
		}

		if (end > 0) {
			end--
		}
	}

	return end
}

/**
 * Packs `units` into a row-major `Int64[1, seqLen, byteWindow]` tensor buffer.
 *
 * Unused byte slots and trailing positions are filled with {@linkcode BYTE_PAD_ID}.
 * Pass `preserveRawCase: true` for pre-v14 graphs without a `case_ids` input.
 */
export function packByteUnitsToWindow(
	units: readonly ByteUnit[],
	seqLen: number,
	byteWindow: number = DEFAULT_BYTE_WINDOW,
	preserveRawCase = false
): BigInt64Array {
	const out = new BigInt64Array(seqLen * byteWindow)

	out.fill(BigInt(BYTE_PAD_ID))

	const limit = Math.min(units.length, seqLen)

	for (let u = 0; u < limit; u++) {
		const unit = units[u]!
		const bytes = preserveRawCase ? encodeUTF8(unit.text) : unit.bytes
		const width = clampUTF8ByteLength(bytes, byteWindow)
		const base = u * byteWindow

		for (let b = 0; b < width; b++) {
			out[base + b] = BigInt(bytes[b]!)
		}
	}

	return out
}

/**
 * Packs `units`' explicit case-shape ids into `Int64[1, seqLen]` padded with {@linkcode CASE_PAD_ID}.
 */
export function packCaseShapeIDs(units: readonly ByteUnit[], seqLen: number): BigInt64Array {
	const out = new BigInt64Array(seqLen)

	out.fill(BigInt(CASE_PAD_ID))

	const limit = Math.min(units.length, seqLen)

	for (let u = 0; u < limit; u++) {
		out[u] = BigInt(CASE_SHAPE_ID[units[u]!.caseShape])
	}

	return out
}

/**
 * Packs `(left, right)` boundary ids into `Int64[1, seqLen]` padded with {@linkcode BOUNDARY_PAD_ID}.
 */
export function packBoundaryIDs(units: readonly ByteUnit[], seqLen: number): BigInt64Array {
	const out = new BigInt64Array(seqLen)

	out.fill(BigInt(BOUNDARY_PAD_ID))

	const limit = Math.min(units.length, seqLen)

	for (let u = 0; u < limit; u++) {
		const unit = units[u]!

		out[u] = BigInt(packBoundaryID(unit.leftBoundary, unit.rightBoundary))
	}

	return out
}
