// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Deterministic Unicode unitizer, case-folded fixed-window UTF-8 byte encoder, and
//! explicit boundary/case-shape markers for the v14 byte-CNN stem.
//!
//! `segment_byte_units` scans Unicode scalar values left to right and:
//! - records explicit left and right boundary transitions (`edge`, `attached`, `space`, `newline`)
//!   without inflating sequence length,
//! - strips default-ignorable code points (`U+200B`, `U+FEFF`, `U+2060`, `U+200E`, `U+200F`, `U+00AD`),
//! - emits one unit per unspaced East Asian ideograph, kana, Hangul syllable/jamo, CJK iteration
//!   mark (`々`, `〇`), or unspaced Southeast Asian grapheme cluster (Thai, Lao, Myanmar, Khmer
//!   base character plus trailing `Mn`/`Mc` combining marks),
//! - groups contiguous decimal digit runs (`python_text::is_decimal`) into one unit,
//! - groups contiguous space-using letter and combining-mark (`Mn`/`Mc`) runs into one unit,
//! - emits every remaining punctuation or symbol character as its own unit,
//! - stores deterministic Unicode-lowercased UTF-8 bytes in `bytes` alongside explicit
//!   `CaseShape` (`caseless`, `lower`, `upper`, `title`, `mixed`) and combined `(left, right)`
//!   `boundary_id` (`0..=15`, pad `16`), mirroring `packages/neural/lib/input/byte-units.ts`.

use crate::channel::Piece;
use crate::python_text;

/// Byte vocabulary size: `0..=255` are UTF-8 byte values, and `256` is padding.
pub const BYTE_VOCAB_SIZE: usize = 257;

/// Padding byte id for unused byte slots inside a unit window and padded unit positions.
pub const BYTE_PAD_ID: u32 = 256;

/// Default UTF-8 byte window width per unit (48 bytes fits 16 3-byte Indic scalars or 48 ASCII chars).
pub const DEFAULT_BYTE_WINDOW: usize = 48;

/// Number of case-shape embedding rows (`0..=4` active shapes plus `5` padding).
pub const CASE_VOCAB_SIZE: usize = 6;

/// Padding id for padded unit positions in `case_ids`.
pub const CASE_PAD_ID: u32 = 5;

/// Number of combined `(left, right)` boundary embedding rows (`4 * 4 = 16` plus `16` padding).
pub const BOUNDARY_VOCAB_SIZE: usize = 17;

/// Padding id for padded unit positions in `boundary_ids`.
pub const BOUNDARY_PAD_ID: u32 = 16;

/// Explicit capitalization class of one unit before lowercase byte folding (`arXiv:2608.08847`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum CaseShape {
	Caseless = 0,
	Lower = 1,
	Upper = 2,
	Title = 3,
	Mixed = 4,
}

impl CaseShape {
	pub const fn id(self) -> u32 {
		self as u32
	}
}

/// Boundary transition immediately preceding or following one unit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum UnitBoundary {
	/// Start (`bos`) or end (`eos`) of the input string.
	Edge = 0,
	/// Immediately adjacent to the neighboring unit with no intervening whitespace.
	Attached = 1,
	/// Separated by horizontal whitespace (`' '`, `'\t'`, `'\u{00A0}'`, `'\u{3000}'`, etc.).
	Space = 2,
	/// Separated by at least one line break (`'\n'`, `'\r'`, `'\u{0085}'`, `'\u{2028}'`, `'\u{2029}'`).
	Newline = 3,
}

impl UnitBoundary {
	pub const fn code(self) -> u32 {
		self as u32
	}
}

/// Packs `(left, right)` boundary transitions into one id in `0..=15`.
pub const fn pack_boundary_id(left: UnitBoundary, right: UnitBoundary) -> u32 {
	left.code() * 4 + right.code()
}

/// One deterministic Unicode address unit with scalar offsets into the source text,
/// lowercase-folded UTF-8 bytes, explicit case shape, and left/right boundary transitions.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ByteUnit {
	/// Inclusive Unicode scalar offset into the input string.
	pub begin: usize,
	/// Exclusive Unicode scalar offset into the input string.
	pub end: usize,
	/// Unicode-lowercased UTF-8 bytes of the unit slice (for shared convolutional filters).
	pub bytes: Vec<u8>,
	/// Explicit case class of the original slice before lowercase folding.
	pub case_shape: CaseShape,
	/// Boundary transition immediately before this unit.
	pub left_boundary: UnitBoundary,
	/// Boundary transition immediately after this unit.
	pub right_boundary: UnitBoundary,
}

impl ByteUnit {
	pub const fn boundary_id(&self) -> u32 {
		pack_boundary_id(self.left_boundary, self.right_boundary)
	}
}

/// Unicode General Category `Mn` (Nonspacing_Mark) and `Mc` (Spacing_Mark) inclusive scalar ranges.
#[rustfmt::skip]
static COMBINING_MARKS: &[(u32, u32)] = &[
	(0x0300, 0x036F), (0x0483, 0x0487), (0x0591, 0x05BD), (0x05BF, 0x05BF),
	(0x05C1, 0x05C2), (0x05C4, 0x05C5), (0x05C7, 0x05C7), (0x0610, 0x061A),
	(0x064B, 0x065F), (0x0670, 0x0670), (0x06D6, 0x06DC), (0x06DF, 0x06E4),
	(0x06E7, 0x06E8), (0x06EA, 0x06ED), (0x0711, 0x0711), (0x0730, 0x074A),
	(0x07A6, 0x07B0), (0x07EB, 0x07F3), (0x07FD, 0x07FD), (0x0816, 0x0819),
	(0x081B, 0x0823), (0x0825, 0x0827), (0x0829, 0x082D), (0x0859, 0x085B),
	(0x0897, 0x089F), (0x08CA, 0x08E1), (0x08E3, 0x0903), (0x093A, 0x093C),
	(0x093E, 0x094F), (0x0951, 0x0957), (0x0962, 0x0963), (0x0981, 0x0983),
	(0x09BC, 0x09BC), (0x09BE, 0x09C4), (0x09C7, 0x09C8), (0x09CB, 0x09CD),
	(0x09D7, 0x09D7), (0x09E2, 0x09E3), (0x09FE, 0x09FE), (0x0A01, 0x0A03),
	(0x0A3C, 0x0A3C), (0x0A3E, 0x0A42), (0x0A47, 0x0A48), (0x0A4B, 0x0A4D),
	(0x0A51, 0x0A51), (0x0A70, 0x0A71), (0x0A75, 0x0A75), (0x0A81, 0x0A83),
	(0x0ABC, 0x0ABC), (0x0ABE, 0x0AC5), (0x0AC7, 0x0AC9), (0x0ACB, 0x0ACD),
	(0x0AE2, 0x0AE3), (0x0AFA, 0x0AFF), (0x0B01, 0x0B03), (0x0B3C, 0x0B3C),
	(0x0B3E, 0x0B44), (0x0B47, 0x0B48), (0x0B4B, 0x0B4D), (0x0B55, 0x0B57),
	(0x0B62, 0x0B63), (0x0B82, 0x0B82), (0x0BBE, 0x0BC2), (0x0BC6, 0x0BC8),
	(0x0BCA, 0x0BCD), (0x0BD7, 0x0BD7), (0x0C00, 0x0C04), (0x0C3C, 0x0C3C),
	(0x0C3E, 0x0C44), (0x0C46, 0x0C48), (0x0C4A, 0x0C4D), (0x0C55, 0x0C56),
	(0x0C62, 0x0C63), (0x0C81, 0x0C83), (0x0CBC, 0x0CBC), (0x0CBE, 0x0CC4),
	(0x0CC6, 0x0CC8), (0x0CCA, 0x0CCD), (0x0CD5, 0x0CD6), (0x0CE2, 0x0CE3),
	(0x0CF3, 0x0CF3), (0x0D00, 0x0D03), (0x0D3B, 0x0D3C), (0x0D3E, 0x0D44),
	(0x0D46, 0x0D48), (0x0D4A, 0x0D4D), (0x0D57, 0x0D57), (0x0D62, 0x0D63),
	(0x0D81, 0x0D83), (0x0DCA, 0x0DCA), (0x0DCF, 0x0DD4), (0x0DD6, 0x0DD6),
	(0x0DD8, 0x0DDF), (0x0DF2, 0x0DF3), (0x0E31, 0x0E31), (0x0E34, 0x0E3A),
	(0x0E47, 0x0E4E), (0x0EB1, 0x0EB1), (0x0EB4, 0x0EBC), (0x0EC8, 0x0ECE),
	(0x0F18, 0x0F19), (0x0F35, 0x0F35), (0x0F37, 0x0F37), (0x0F39, 0x0F39),
	(0x0F3E, 0x0F3F), (0x0F71, 0x0F84), (0x0F86, 0x0F87), (0x0F8D, 0x0F97),
	(0x0F99, 0x0FBC), (0x0FC6, 0x0FC6), (0x102B, 0x103E), (0x1056, 0x1059),
	(0x105E, 0x1060), (0x1062, 0x1064), (0x1067, 0x106D), (0x1071, 0x1074),
	(0x1082, 0x108D), (0x108F, 0x108F), (0x109A, 0x109D), (0x135D, 0x135F),
	(0x1712, 0x1715), (0x1732, 0x1734), (0x1752, 0x1753), (0x1772, 0x1773),
	(0x17B4, 0x17D3), (0x17DD, 0x17DD), (0x180B, 0x180D), (0x180F, 0x180F),
	(0x1885, 0x1886), (0x18A9, 0x18A9), (0x1920, 0x192B), (0x1930, 0x193B),
	(0x1A17, 0x1A1B), (0x1A55, 0x1A5E), (0x1A60, 0x1A7C), (0x1A7F, 0x1A7F),
	(0x1AB0, 0x1ABD), (0x1ABF, 0x1ADD), (0x1AE0, 0x1AEB), (0x1B00, 0x1B04),
	(0x1B34, 0x1B44), (0x1B6B, 0x1B73), (0x1B80, 0x1B82), (0x1BA1, 0x1BAD),
	(0x1BE6, 0x1BF3), (0x1C24, 0x1C37), (0x1CD0, 0x1CD2), (0x1CD4, 0x1CE8),
	(0x1CED, 0x1CED), (0x1CF4, 0x1CF4), (0x1CF7, 0x1CF9), (0x1DC0, 0x1DFF),
	(0x20D0, 0x20DC), (0x20E1, 0x20E1), (0x20E5, 0x20F0), (0x2CEF, 0x2CF1),
	(0x2D7F, 0x2D7F), (0x2DE0, 0x2DFF), (0x302A, 0x302F), (0x3099, 0x309A),
	(0xA66F, 0xA66F), (0xA674, 0xA67D), (0xA69E, 0xA69F), (0xA6F0, 0xA6F1),
	(0xA802, 0xA802), (0xA806, 0xA806), (0xA80B, 0xA80B), (0xA823, 0xA827),
	(0xA82C, 0xA82C), (0xA880, 0xA881), (0xA8B4, 0xA8C5), (0xA8E0, 0xA8F1),
	(0xA8FF, 0xA8FF), (0xA926, 0xA92D), (0xA947, 0xA953), (0xA980, 0xA983),
	(0xA9B3, 0xA9C0), (0xA9E5, 0xA9E5), (0xAA29, 0xAA36), (0xAA43, 0xAA43),
	(0xAA4C, 0xAA4D), (0xAA7B, 0xAA7D), (0xAAB0, 0xAAB0), (0xAAB2, 0xAAB4),
	(0xAAB7, 0xAAB8), (0xAABE, 0xAABF), (0xAAC1, 0xAAC1), (0xAAEB, 0xAAEF),
	(0xAAF5, 0xAAF6), (0xABE3, 0xABEA), (0xABEC, 0xABED), (0xFB1E, 0xFB1E),
	(0xFE00, 0xFE0F), (0xFE20, 0xFE2F), (0x101FD, 0x101FD), (0x102E0, 0x102E0),
	(0x10376, 0x1037A), (0x10A01, 0x10A03), (0x10A05, 0x10A06), (0x10A0C, 0x10A0F),
	(0x10A38, 0x10A3A), (0x10A3F, 0x10A3F), (0x10AE5, 0x10AE6), (0x10D24, 0x10D27),
	(0x10D69, 0x10D6D), (0x10EAB, 0x10EAC), (0x10EFA, 0x10EFF), (0x10F46, 0x10F50),
	(0x10F82, 0x10F85), (0x11000, 0x11002), (0x11038, 0x11046), (0x11070, 0x11070),
	(0x11073, 0x11074), (0x1107F, 0x11082), (0x110B0, 0x110BA), (0x110C2, 0x110C2),
	(0x11100, 0x11102), (0x11127, 0x11134), (0x11145, 0x11146), (0x11173, 0x11173),
	(0x11180, 0x11182), (0x111B3, 0x111C0), (0x111C9, 0x111CC), (0x111CE, 0x111CF),
	(0x1122C, 0x11237), (0x1123E, 0x1123E), (0x11241, 0x11241), (0x112DF, 0x112EA),
	(0x11300, 0x11303), (0x1133B, 0x1133C), (0x1133E, 0x11344), (0x11347, 0x11348),
	(0x1134B, 0x1134D), (0x11357, 0x11357), (0x11362, 0x11363), (0x11366, 0x1136C),
	(0x11370, 0x11374), (0x113B8, 0x113C0), (0x113C2, 0x113C2), (0x113C5, 0x113C5),
	(0x113C7, 0x113CA), (0x113CC, 0x113D0), (0x113D2, 0x113D2), (0x113E1, 0x113E2),
	(0x11435, 0x11446), (0x1145E, 0x1145E), (0x114B0, 0x114C3), (0x115AF, 0x115B5),
	(0x115B8, 0x115C0), (0x115DC, 0x115DD), (0x11630, 0x11640), (0x116AB, 0x116B7),
	(0x1171D, 0x1172B), (0x1182C, 0x1183A), (0x11930, 0x11935), (0x11937, 0x11938),
	(0x1193B, 0x1193E), (0x11940, 0x11940), (0x11942, 0x11943), (0x119D1, 0x119D7),
	(0x119DA, 0x119E0), (0x119E4, 0x119E4), (0x11A01, 0x11A0A), (0x11A33, 0x11A39),
	(0x11A3B, 0x11A3E), (0x11A47, 0x11A47), (0x11A51, 0x11A5B), (0x11A8A, 0x11A99),
	(0x11B60, 0x11B67), (0x11C2F, 0x11C36), (0x11C38, 0x11C3F), (0x11C92, 0x11CA7),
	(0x11CA9, 0x11CB6), (0x11D31, 0x11D36), (0x11D3A, 0x11D3A), (0x11D3C, 0x11D3D),
	(0x11D3F, 0x11D45), (0x11D47, 0x11D47), (0x11D8A, 0x11D8E), (0x11D90, 0x11D91),
	(0x11D93, 0x11D97), (0x11EF3, 0x11EF6), (0x11F00, 0x11F01), (0x11F03, 0x11F03),
	(0x11F34, 0x11F3A), (0x11F3E, 0x11F42), (0x11F5A, 0x11F5A), (0x13440, 0x13440),
	(0x13447, 0x13455), (0x1611E, 0x1612F), (0x16AF0, 0x16AF4), (0x16B30, 0x16B36),
	(0x16F4F, 0x16F4F), (0x16F51, 0x16F87), (0x16F8F, 0x16F92), (0x16FE4, 0x16FE4),
	(0x16FF0, 0x16FF1), (0x1BC9D, 0x1BC9E), (0x1CF00, 0x1CF2D), (0x1CF30, 0x1CF46),
	(0x1D165, 0x1D169), (0x1D16D, 0x1D172), (0x1D17B, 0x1D182), (0x1D185, 0x1D18B),
	(0x1D1AA, 0x1D1AD), (0x1D242, 0x1D244), (0x1DA00, 0x1DA36), (0x1DA3B, 0x1DA6C),
	(0x1DA75, 0x1DA75), (0x1DA84, 0x1DA84), (0x1DA9B, 0x1DA9F), (0x1DAA1, 0x1DAAF),
	(0x1E000, 0x1E006), (0x1E008, 0x1E018), (0x1E01B, 0x1E021), (0x1E023, 0x1E024),
	(0x1E026, 0x1E02A), (0x1E08F, 0x1E08F), (0x1E130, 0x1E136), (0x1E2AE, 0x1E2AE),
	(0x1E2EC, 0x1E2EF), (0x1E4EC, 0x1E4EF), (0x1E5EE, 0x1E5EF), (0x1E6E3, 0x1E6E3),
	(0x1E6E6, 0x1E6E6), (0x1E6EE, 0x1E6EF), (0x1E6F5, 0x1E6F5), (0x1E8D0, 0x1E8D6),
	(0x1E944, 0x1E94A), (0xE0100, 0xE01EF),
];

/// Whether `c` is a Unicode non-spacing or spacing combining mark (`Mn` or `Mc`).
pub fn is_combining_mark(c: char) -> bool {
	let code = c as u32;
	COMBINING_MARKS
		.binary_search_by(|&(start, end)| {
			if end < code {
				std::cmp::Ordering::Less
			} else if start > code {
				std::cmp::Ordering::Greater
			} else {
				std::cmp::Ordering::Equal
			}
		})
		.is_ok()
}

/// Whether `c` is a default-ignorable formatting character stripped like `script-run.ts`
/// (`U+00AD`, `U+200B`, `U+200E`, `U+200F`, `U+2060`, `U+FEFF`, `U+034F`, `U+061C`).
pub fn is_default_ignorable(c: char) -> bool {
	matches!(
		c as u32,
		0x00AD | 0x034F | 0x061C | 0x200B | 0x200E | 0x200F | 0x2060 | 0xFEFF
	)
}

/// Whether `c` is a line-breaking whitespace character.
pub fn is_newline_char(c: char) -> bool {
	matches!(c, '\n' | '\r' | '\u{0085}' | '\u{2028}' | '\u{2029}')
}

/// Whether `c` belongs to an unspaced East Asian ideograph, kana, CJK iteration mark (`々`, `〇`),
/// or Hangul block that emits one unit per character.
pub fn is_unspaced_cjk_or_kana(c: char) -> bool {
	matches!(
		c as u32,
		0x1100..=0x11FF
			| 0x2E80..=0x2FDF
			| 0x3005
			| 0x3007
			| 0x3040..=0x309F
			| 0x30A0..=0x30FF
			| 0x3130..=0x318F
			| 0x31F0..=0x31FF
			| 0x3400..=0x4DBF
			| 0x4E00..=0x9FFF
			| 0xAC00..=0xD7A3
			| 0xF900..=0xFAFF
			| 0xFF65..=0xFF9F
			| 0x20000..=0x2FA1F
			| 0x30000..=0x323AF
	)
}

/// Whether `c` belongs to an unspaced Southeast Asian script (Thai, Lao, Myanmar, Khmer)
/// where each base character plus its immediately following combining marks emits one grapheme unit.
pub fn is_unspaced_sea_script(c: char) -> bool {
	matches!(
		c as u32,
		0x0E00..=0x0E7F // Thai
			| 0x0E80..=0x0EFF // Lao
			| 0x1000..=0x109F // Myanmar
			| 0x1780..=0x17FF // Khmer
			| 0x19E0..=0x19FF // Khmer Symbols
			| 0xA9E0..=0xA9FF // Myanmar Extended-B
			| 0xAA60..=0xAA7F // Myanmar Extended-A
	)
}

/// Classifies the explicit capitalization shape of `text` before lowercase folding.
pub fn classify_case_shape(text: &str) -> CaseShape {
	let mut upper_count = 0usize;
	let mut lower_count = 0usize;
	let mut first_is_upper = false;
	let mut seen_cased = false;

	for c in text.chars() {
		if c.is_uppercase() {
			if !seen_cased {
				first_is_upper = true;
				seen_cased = true;
			}
			upper_count += 1;
		} else if c.is_lowercase() {
			if !seen_cased {
				seen_cased = true;
			}
			lower_count += 1;
		}
	}

	if !seen_cased {
		CaseShape::Caseless
	} else if upper_count == 0 {
		CaseShape::Lower
	} else if lower_count == 0 {
		CaseShape::Upper
	} else if first_is_upper && upper_count == 1 {
		CaseShape::Title
	} else {
		CaseShape::Mixed
	}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CharKind {
	Space,
	Ignorable,
	CjkSingle,
	SeaGrapheme,
	Digit,
	Word,
	Single,
}

fn classify(c: char) -> CharKind {
	if python_text::is_space(c) {
		CharKind::Space
	} else if is_default_ignorable(c) {
		CharKind::Ignorable
	} else if is_unspaced_cjk_or_kana(c) {
		CharKind::CjkSingle
	} else if is_unspaced_sea_script(c) && !python_text::is_decimal(c) {
		CharKind::SeaGrapheme
	} else if python_text::is_decimal(c) {
		CharKind::Digit
	} else if python_text::is_alpha(c) || is_combining_mark(c) {
		CharKind::Word
	} else {
		CharKind::Single
	}
}

/// Segments `raw` into deterministic Unicode byte units with lowercase-folded UTF-8 bytes,
/// explicit case-shape classes, and explicit left/right boundary markers.
pub fn segment_byte_units(raw: &str) -> Vec<ByteUnit> {
	segment_byte_units_with_raw_case(raw, false)
}

/// Segments `raw` into deterministic Unicode byte units.
///
/// When `preserve_raw_case` is `true`, `ByteUnit::bytes` keeps raw UTF-8 bytes of each slice
/// instead of lowercase-folding (for pre-v14 models without `case_embeddings`).
/// When `false`, behaves identically to [`segment_byte_units`].
pub fn segment_byte_units_with_raw_case(raw: &str, preserve_raw_case: bool) -> Vec<ByteUnit> {
	let indexed: Vec<(usize, char)> = raw.char_indices().collect();
	let mut units: Vec<ByteUnit> = Vec::new();
	let mut i = 0usize;
	let mut pending_gap = UnitBoundary::Edge;

	while i < indexed.len() {
		let (byte_start, ch) = indexed[i];
		match classify(ch) {
			CharKind::Space => {
				let gap = if is_newline_char(ch) {
					UnitBoundary::Newline
				} else {
					UnitBoundary::Space
				};
				if !units.is_empty() && gap.code() > pending_gap.code() {
					pending_gap = gap;
				}
				i += 1;
			}
			CharKind::Ignorable => {
				i += 1;
			}
			CharKind::CjkSingle | CharKind::Single => {
				let start = i;
				let byte_end = byte_start + ch.len_utf8();
				let slice = &raw[byte_start..byte_end];
				let left = if units.is_empty() {
					UnitBoundary::Edge
				} else {
					pending_gap
				};
				if let Some(prev) = units.last_mut() {
					prev.right_boundary = left;
				}
				units.push(ByteUnit {
					begin: start,
					end: i + 1,
					bytes: if preserve_raw_case {
						slice.as_bytes().to_vec()
					} else {
						slice.to_lowercase().into_bytes()
					},
					case_shape: classify_case_shape(slice),
					left_boundary: left,
					right_boundary: UnitBoundary::Edge,
				});
				pending_gap = UnitBoundary::Attached;
				i += 1;
			}
			CharKind::SeaGrapheme => {
				let start = i;
				i += 1;
				// Attach trailing combining marks (Mn/Mc) to their base Thai/Lao/Myanmar/Khmer scalar.
				while i < indexed.len() && is_combining_mark(indexed[i].1) {
					i += 1;
				}
				let (last_byte_start, last_ch) = indexed[i - 1];
				let byte_end = last_byte_start + last_ch.len_utf8();
				let slice = &raw[byte_start..byte_end];
				let left = if units.is_empty() {
					UnitBoundary::Edge
				} else {
					pending_gap
				};
				if let Some(prev) = units.last_mut() {
					prev.right_boundary = left;
				}
				units.push(ByteUnit {
					begin: start,
					end: i,
					bytes: slice.as_bytes().to_vec(),
					case_shape: CaseShape::Caseless,
					left_boundary: left,
					right_boundary: UnitBoundary::Edge,
				});
				pending_gap = UnitBoundary::Attached;
			}
			kind @ (CharKind::Digit | CharKind::Word) => {
				let start = i;
				i += 1;
				while i < indexed.len() && classify(indexed[i].1) == kind {
					i += 1;
				}
				let (last_byte_start, last_ch) = indexed[i - 1];
				let byte_end = last_byte_start + last_ch.len_utf8();
				let slice = &raw[byte_start..byte_end];
				let left = if units.is_empty() {
					UnitBoundary::Edge
				} else {
					pending_gap
				};
				if let Some(prev) = units.last_mut() {
					prev.right_boundary = left;
				}
				let case_shape = if kind == CharKind::Digit {
					CaseShape::Caseless
				} else {
					classify_case_shape(slice)
				};
				units.push(ByteUnit {
					begin: start,
					end: i,
					bytes: if kind == CharKind::Digit || preserve_raw_case {
						slice.as_bytes().to_vec()
					} else {
						slice.to_lowercase().into_bytes()
					},
					case_shape,
					left_boundary: left,
					right_boundary: UnitBoundary::Edge,
				});
				pending_gap = UnitBoundary::Attached;
			}
		}
	}
	units
}

/// Returns the largest byte count `<= max_bytes` that ends on a valid UTF-8 scalar boundary.
///
/// Multibyte scalars such as CJK ideographs or emoji are excluded in full rather than split
/// mid-codepoint across a fixed byte window.
pub fn clamp_utf8_byte_len(bytes: &[u8], max_bytes: usize) -> usize {
	if bytes.len() <= max_bytes {
		return bytes.len();
	}
	if max_bytes == 0 {
		return 0;
	}
	let mut end = max_bytes;
	if (bytes[end] & 0xC0) == 0x80 {
		while end > 0 && (bytes[end - 1] & 0xC0) == 0x80 {
			end -= 1;
		}
		end = end.saturating_sub(1);
	}
	end
}

/// Packs `units` into a flattened `[max_length * byte_window]` buffer padded with [`BYTE_PAD_ID`].
pub fn encode_byte_window(units: &[ByteUnit], max_length: usize, byte_window: usize) -> Vec<u32> {
	let mut out = vec![BYTE_PAD_ID; max_length * byte_window];
	for (row, unit) in units.iter().take(max_length).enumerate() {
		let base = row * byte_window;
		let width = clamp_utf8_byte_len(&unit.bytes, byte_window);
		for (col, &byte) in unit.bytes[..width].iter().enumerate() {
			out[base + col] = u32::from(byte);
		}
	}
	out
}

/// Packs `units`' explicit case-shape ids into `[max_length]` padded with [`CASE_PAD_ID`].
pub fn encode_case_ids(units: &[ByteUnit], max_length: usize) -> Vec<u32> {
	let mut out = vec![CASE_PAD_ID; max_length];
	for (idx, unit) in units.iter().take(max_length).enumerate() {
		out[idx] = unit.case_shape.id();
	}
	out
}

/// Packs `units`' combined `(left, right)` boundary ids into `[max_length]` padded with [`BOUNDARY_PAD_ID`].
pub fn encode_boundary_ids(units: &[ByteUnit], max_length: usize) -> Vec<u32> {
	let mut out = vec![BOUNDARY_PAD_ID; max_length];
	for (idx, unit) in units.iter().take(max_length).enumerate() {
		out[idx] = unit.boundary_id();
	}
	out
}

/// Converts `units` into [`Piece`] records (`id = 0`, trimmed scalar offsets) for [`crate::Encoder::encode_rows`].
pub fn units_to_pieces(units: &[ByteUnit]) -> Vec<Piece> {
	units
		.iter()
		.map(|u| Piece {
			id: 0,
			begin: u.begin,
			end: u.end,
		})
		.collect()
}

#[cfg(test)]
mod tests {
	use super::*;

	fn texts(raw: &str) -> Vec<String> {
		let chars: Vec<char> = raw.chars().collect();
		segment_byte_units(raw)
			.into_iter()
			.map(|u| chars[u.begin..u.end].iter().collect())
			.collect()
	}

	#[test]
	fn latin_case_folding_and_shapes_match_spec() {
		let units = segment_byte_units("PARIS Paris paris McDonald 10A");
		assert_eq!(units.len(), 6);
		assert_eq!(units[0].bytes, b"paris");
		assert_eq!(units[1].bytes, b"paris");
		assert_eq!(units[2].bytes, b"paris");
		assert_eq!(units[0].case_shape, CaseShape::Upper);
		assert_eq!(units[1].case_shape, CaseShape::Title);
		assert_eq!(units[2].case_shape, CaseShape::Lower);
		assert_eq!(units[3].case_shape, CaseShape::Mixed);
		assert_eq!(units[4].case_shape, CaseShape::Caseless);
		assert_eq!(units[5].case_shape, CaseShape::Upper);
		assert_eq!(units[4].right_boundary, UnitBoundary::Attached);
		assert_eq!(units[5].left_boundary, UnitBoundary::Attached);
	}

	#[test]
	fn boundaries_preserve_attached_space_and_newline() {
		let units = segment_byte_units("Main-St\n10 A");
		// ["Main", "-", "St", "10", "A"]
		assert_eq!(texts("Main-St\n10 A"), vec!["Main", "-", "St", "10", "A"]);
		assert_eq!(units[0].left_boundary, UnitBoundary::Edge);
		assert_eq!(units[0].right_boundary, UnitBoundary::Attached);
		assert_eq!(units[1].left_boundary, UnitBoundary::Attached);
		assert_eq!(units[1].right_boundary, UnitBoundary::Attached);
		assert_eq!(units[2].right_boundary, UnitBoundary::Newline);
		assert_eq!(units[3].left_boundary, UnitBoundary::Newline);
		assert_eq!(units[3].right_boundary, UnitBoundary::Space);
		assert_eq!(units[4].left_boundary, UnitBoundary::Space);
		assert_eq!(units[4].right_boundary, UnitBoundary::Edge);
	}

	#[test]
	fn cjk_iteration_ignorable_korean_spaces_and_thai_graphemes() {
		// 々 and U+200B aligned with script-run.ts
		assert_eq!(texts("代々木\u{200B}1-2"), vec!["代", "々", "木", "1", "-", "2"]);
		// Korean word space preserved in boundary markers
		let kr = segment_byte_units("서울 강남");
		assert_eq!(kr.len(), 4);
		assert_eq!(kr[0].right_boundary, UnitBoundary::Attached);
		assert_eq!(kr[1].right_boundary, UnitBoundary::Space);
		assert_eq!(kr[2].left_boundary, UnitBoundary::Space);
		// Unspaced Thai clusters base + combining mark (สุ stays one grapheme unit)
		let th = texts("ถนนสุขุมวิท");
		assert_eq!(th, vec!["ถ", "น", "น", "สุ", "ขุ", "ม", "วิ", "ท"]);
		// Cyrillic, Greek final sigma, Turkish İ
		let multi = segment_byte_units("МОСКВА ΑΘΗΝΑΣ İSTANBUL");
		assert_eq!(String::from_utf8(multi[0].bytes.clone()).unwrap(), "москва");
		assert_eq!(String::from_utf8(multi[1].bytes.clone()).unwrap(), "αθηνας");
		assert_eq!(String::from_utf8(multi[2].bytes.clone()).unwrap(), "i\u{0307}stanbul");
		assert_eq!(multi[0].case_shape, CaseShape::Upper);
		assert_eq!(multi[1].case_shape, CaseShape::Upper);
		assert_eq!(multi[2].case_shape, CaseShape::Upper);
	}

	#[test]
	fn preserve_raw_case_helper_and_utf8_boundary_clamp() {
		let raw = segment_byte_units_with_raw_case("1600 Main St", true);
		assert_eq!(raw[1].bytes, b"Main");
		assert_eq!(raw[2].bytes, b"St");

		let lower = segment_byte_units("1600 Main St");
		assert_eq!(lower[1].bytes, b"main");
		assert_eq!(lower[2].bytes, b"st");

		// 1 ASCII byte + 20x 3-byte CJK chars = 61 bytes; clamping to 48 must stop at 46 bytes (1 + 15*3).
		let mixed = format!("a{}", "中".repeat(20));
		let clamped = clamp_utf8_byte_len(mixed.as_bytes(), 48);
		assert_eq!(clamped, 46);
		assert!(std::str::from_utf8(&mixed.as_bytes()[..clamped]).is_ok());

		// Pure 20x 3-byte CJK chars = 60 bytes; clamping to 48 keeps 16 full chars (48 bytes).
		let cjk = "中".repeat(20);
		let cjk_clamped = clamp_utf8_byte_len(cjk.as_bytes(), 48);
		assert_eq!(cjk_clamped, 48);
		assert!(std::str::from_utf8(&cjk.as_bytes()[..cjk_clamped]).is_ok());
	}
}
