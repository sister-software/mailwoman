// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Deterministic Unicode unitizer and byte-window packer for the v9 byte-CNN stem.
 *
 *   Mirrors `packages/mtf/crates/mtf-channels/src/byte_units.rs`: skips Unicode whitespace,
 *   splits unspaced East Asian ideographs, kana, and Hangul syllables/jamo into single-scalar units,
 *   groups decimal digit runs and non-CJK letter+combining-mark runs into single units,
 *   and emits every other punctuation or symbol scalar as its own unit.
 *
 *   Browser-safe: imports no `node:` modules.
 */

/**
 * Byte id used for padding inside a fixed-width unit byte window.
 *
 * Values `0..=255` represent raw UTF-8 bytes, giving a 257-entry byte vocabulary.
 */
export const BYTE_PAD_ID = 256

/**
 * Default byte window width per unit (`data.byte_window`).
 */
export const DEFAULT_BYTE_WINDOW = 32

/**
 * Default maximum number of byte units fed to the encoder (`max_length`).
 */
export const DEFAULT_MAX_BYTE_UNITS = 128

/**
 * One segmented unit of raw text with UTF-16 character offsets and UTF-8 bytes.
 */
export interface ByteUnit {
	/**
	 * The unit's substring from `raw`, carrying zero leading or trailing whitespace.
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
	 * Raw UTF-8 bytes of {@link text}.
	 */
	bytes: Uint8Array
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

/**
 * Returns whether one scalar belongs to an unspaced East Asian ideograph, kana, or Hangul block.
 *
 * Covers the same Han, Hiragana, Katakana, CJK Radicals/Kangxi, and Hangul ranges
 * (`U+1100..=U+11FF`, `U+3130..=U+318F`, `U+AC00..=U+D7A3`) as `is_unspaced_cjk_or_kana` in Rust.
 */
function isUnspacedCJK(cp: number, ch: string): boolean {
	if (
		(cp >= 0x11_00 && cp <= 0x11_ff) ||
		(cp >= 0x2e_80 && cp <= 0x2f_df) ||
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
 * Segments `raw` left-to-right into deterministic {@link ByteUnit}s.
 *
 * Rules:
 * 1. Skip Unicode whitespace.
 * 2. Emit each Han / Hiragana / Katakana / Hangul / CJK ideograph scalar as a 1-character unit.
 * 3. Group contiguous `\p{Nd}` decimal digits into one unit.
 * 4. Group contiguous non-CJK `\p{L}` letters and attached `\p{Mn}|\p{Mc}` combining marks into one unit.
 * 5. Emit every remaining punctuation or symbol scalar as a 1-character unit.
 */
export function segmentByteUnits(raw: string): readonly ByteUnit[] {
	const units: ByteUnit[] = []
	const len = raw.length
	let pos = 0

	while (pos < len) {
		const cp = raw.codePointAt(pos)!
		const step = cp > 0xff_ff ? 2 : 1

		if (isUnicodeSpace(cp)) {
			pos += step

			continue
		}

		const start = pos
		const ch = raw.slice(pos, pos + step)

		if (isUnspacedCJK(cp, ch)) {
			pos += step
			units.push({ text: ch, start, end: pos, bytes: encodeUTF8(ch) })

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

			units.push({ text, start, end: pos, bytes: encodeUTF8(text) })

			continue
		}

		if (RE_LETTER.test(ch) || RE_COMBINING_MARK.test(ch)) {
			pos += step

			while (pos < len) {
				const nextCp = raw.codePointAt(pos)!
				const nextStep = nextCp > 0xff_ff ? 2 : 1
				const nextCh = raw.slice(pos, pos + nextStep)

				if (isUnspacedCJK(nextCp, nextCh)) break

				if (!RE_LETTER.test(nextCh) && !RE_COMBINING_MARK.test(nextCh)) break
				pos += nextStep
			}

			const text = raw.slice(start, pos)

			units.push({ text, start, end: pos, bytes: encodeUTF8(text) })

			continue
		}

		pos += step
		units.push({ text: ch, start, end: pos, bytes: encodeUTF8(ch) })
	}

	return units
}

/**
 * Packs `units` into a row-major `Int64[1, seqLen, byteWindow]` buffer, copying each
 * unit's first `min(bytes.length, byteWindow)` UTF-8 bytes and padding unused slots
 * and trailing sequence positions with {@linkcode BYTE_PAD_ID}.
 */
export function packByteUnitsToWindow(
	units: readonly ByteUnit[],
	seqLen: number,
	byteWindow: number = DEFAULT_BYTE_WINDOW
): BigInt64Array {
	const out = new BigInt64Array(seqLen * byteWindow)

	out.fill(BigInt(BYTE_PAD_ID))

	const limit = Math.min(units.length, seqLen)

	for (let u = 0; u < limit; u++) {
		const bytes = units[u]!.bytes
		const width = Math.min(bytes.length, byteWindow)
		const base = u * byteWindow

		for (let b = 0; b < width; b++) {
			out[base + b] = BigInt(bytes[b]!)
		}
	}

	return out
}
