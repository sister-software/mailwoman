// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The route-designator channel: per-piece binary indicators for recognized highway and road
//! designators (`Highway 54`, `I-95`, `SP49a`, `RN 7`, `A40`, `B10`, `D940`).
//!
//! A piece overlapping a resolved non-overlapping [`RouteSpan`] carries two features with
//! confidence `1.0`:
//!
//! 1. `1.0` when the span is an unambiguous multi-character or multi-word explicit designator (`RouteForm::Explicit`);
//! 2. `1.0` when the span is a compact single-letter + digits route code (`RouteForm::Code`).
//!
//! Every other piece receives `[0.0, 0.0]` with confidence `0.0`.
//!
//! `packages/neural/lib/channels/route-features.ts` computes the same two features at serving time,
//! and `test/fixtures/route-parity.json` locks the two sides together.

use crate::channel::Channel;

/// Number of features emitted per piece by the route-designator channel.
pub const ROUTE_FEATURE_DIM: usize = 2;

/// Form of a recognized route designator, ordered `Explicit` before `Code` for tie-breaking.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RouteForm {
	Explicit,
	Code,
}

/// One resolved, non-overlapping route designator span in Unicode scalar offsets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RouteSpan {
	pub start: usize,
	pub end: usize,
	pub form: RouteForm,
}

/// Lowercase unit-leader tokens that suppress a following compact `Code` route match
/// (`Apt B2`, `Unit A4`, `Porte D4`, `Whg. L12`).
///
/// Mirrors `ROUTE_UNIT_LEADER_TOKENS` in `packages/recognizer/lib/route/readers.ts` verbatim.
pub const ROUTE_UNIT_LEADER_TOKENS: &[&str] = &[
	"apt",
	"apartment",
	"ste",
	"suite",
	"unit",
	"flat",
	"fl",
	"floor",
	"rm",
	"room",
	"bldg",
	"building",
	"lot",
	"box",
	"no",
	"num",
	"door",
	"porte",
	"étage",
	"etage",
	"whg",
	"tür",
	"tur",
	"piso",
	"bloque",
	"int",
	"esc",
];

/// JavaScript's `\s` character class, matching `SPACE_CHAR` in `packages/recognizer/lib/route/readers.ts`.
pub(crate) fn is_js_space(c: char) -> bool {
	matches!(
		c,
		'\u{9}'..='\u{d}'
			| '\u{20}'
			| '\u{a0}'
			| '\u{1680}'
			| '\u{2000}'..='\u{200a}'
			| '\u{2028}'
			| '\u{2029}'
			| '\u{202f}'
			| '\u{205f}'
			| '\u{3000}'
			| '\u{feff}'
	)
}

/// Reports whether character offset `start` in `chars` is immediately preceded (ignoring JS
/// whitespace and an optional `.` or `:` separator) by `#`, `№`, or a token in
/// [`ROUTE_UNIT_LEADER_TOKENS`].
///
/// Mirrors `isPrecededByUnitLeader` in `packages/recognizer/lib/route/readers.ts`.
pub fn is_preceded_by_unit_leader(chars: &[char], start: usize) -> bool {
	let mut cursor = start.min(chars.len());
	while cursor > 0 && is_js_space(chars[cursor - 1]) {
		cursor -= 1;
	}
	if cursor == 0 {
		return false;
	}
	let prev = chars[cursor - 1];
	if prev == '#' || prev == '\u{2116}' {
		return true;
	}
	if prev == '.' || prev == ':' {
		cursor -= 1;
	}
	let word_end = cursor;
	while cursor > 0 && chars[cursor - 1].is_alphabetic() {
		cursor -= 1;
	}
	if cursor == word_end {
		return false;
	}
	// Reject a suffix of a longer alphanumeric token (for example, `12no` before `A4`).
	if cursor > 0 && (chars[cursor - 1].is_alphabetic() || chars[cursor - 1].is_numeric()) {
		return false;
	}
	let word: String = chars[cursor..word_end].iter().flat_map(|c| c.to_lowercase()).collect();
	ROUTE_UNIT_LEADER_TOKENS.contains(&word.as_str())
}

/// The two features of one route span: `[is_explicit, is_code]`.
pub fn route_features(form: RouteForm) -> [f64; ROUTE_FEATURE_DIM] {
	match form {
		RouteForm::Explicit => [1.0, 0.0],
		RouteForm::Code => [0.0, 1.0],
	}
}

/// Paints the route-designator channel onto `pieces`: each piece overlapping a resolved
/// [`RouteSpan`] takes that span's features with confidence `1.0`.
pub fn channel(pieces: &[(usize, usize)], spans: &[RouteSpan]) -> Channel {
	let mut out = Channel::zeros(ROUTE_FEATURE_DIM, pieces.len());
	if spans.is_empty() {
		return out;
	}
	for (i, &(begin, end)) in pieces.iter().enumerate() {
		if let Some(span) = spans.iter().find(|s| begin < s.end && s.start < end) {
			out.set(i, &route_features(span.form), 1.0);
		}
	}
	out
}

#[cfg(test)]
mod tests {
	use super::*;

	fn check_leader(text: &str, needle: &str) -> bool {
		let chars: Vec<char> = text.chars().collect();
		let byte_start = text.find(needle).expect("needle in text");
		let char_start = text[..byte_start].chars().count();
		is_preceded_by_unit_leader(&chars, char_start)
	}

	#[test]
	fn detects_unit_leaders_and_hash_prefixes() {
		assert!(check_leader("100 Main St Apt B2", "B2"));
		assert!(check_leader("100 Main St Apt. B2", "B2"));
		assert!(check_leader("100 Main St Unit: A4", "A4"));
		assert!(check_leader("100 Main St #A4", "A4"));
		assert!(check_leader("100 Main St № B10", "B10"));
		assert!(check_leader("Rue de la Paix, Étage B2", "B2"));
		assert!(check_leader("Hauptstraße 5, Whg. L12", "L12"));
		assert!(!check_leader("12no A4", "A4"));
		assert!(!check_leader("A40 Westway", "A40"));
		assert!(!check_leader("London A40", "A40"));
	}

	#[test]
	fn paints_explicit_and_code_features_onto_overlapping_pieces() {
		let pieces = [(0, 5), (6, 10), (12, 16)];
		let spans = [
			RouteSpan {
				start: 0,
				end: 5,
				form: RouteForm::Explicit,
			},
			RouteSpan {
				start: 12,
				end: 15,
				form: RouteForm::Code,
			},
		];
		let painted = channel(&pieces, &spans);
		assert_eq!(painted.row(0), &[1.0, 0.0]);
		assert_eq!(painted.confidence[0], 1.0);
		assert_eq!(painted.row(1), &[0.0, 0.0]);
		assert_eq!(painted.confidence[1], 0.0);
		assert_eq!(painted.row(2), &[0.0, 1.0]);
		assert_eq!(painted.confidence[2], 1.0);
	}
}
