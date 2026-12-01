// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Edit a row's text and re-target its tokens, labels and spans.
//!
//! Every edit returns a new row. A span whose boundary falls inside an edited token cannot be re-targeted and is an
//! error naming the row.

use crate::error::{quote, Error, Result};
use crate::row::{chars, string, Row, SpanTriple};
use crate::text;
use mtf_channels::python_text;

/// Single-interval text edit `[start, end) -> replacement_len` in code-point coordinates.
///
/// Mirrors `Formal.Text.Splice.retargetSpan`: a span disjoint before the edit is unchanged, a span
/// disjoint after the edit shifts by `replacement_len - (end - start)`, a span enclosing the edit
/// stretches or shrinks its end by the same delta when `allow_enclosing` is set, and any boundary
/// falling strictly inside the edited interval is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SingleEdit {
	pub start: i64,
	pub end: i64,
	pub replacement_len: i64,
}

impl SingleEdit {
	/// Retargets `[span_start, span_end)` across this edit, matching `Formal.Text.Splice.retargetSpan`.
	///
	/// Returns `None` when a span boundary falls strictly inside `[self.start, self.end)`.
	#[must_use]
	pub fn retarget_span(&self, span_start: i64, span_end: i64) -> Option<(i64, i64)> {
		let delta = self.replacement_len - (self.end - self.start);
		if span_end <= self.start {
			Some((span_start, span_end))
		} else if span_start >= self.end {
			Some((span_start + delta, span_end + delta))
		} else if span_start <= self.start && span_end >= self.end {
			Some((span_start, span_end + delta))
		} else {
			None
		}
	}

	/// Retargets every span in `triple`, rejecting partial overlaps (and enclosing spans when
	/// `allow_enclosing` is `false`) with the error message from `on_error`.
	fn retarget_spans(
		&self,
		triple: &SpanTriple,
		allow_enclosing: bool,
		on_error: impl Fn(i64, i64) -> String,
	) -> Result<SpanTriple> {
		let mut starts = Vec::with_capacity(triple.starts.len());
		let mut ends = Vec::with_capacity(triple.ends.len());
		for (&start, &end) in triple.starts.iter().zip(&triple.ends) {
			let encloses = start <= self.start && end >= self.end && !(end <= self.start || start >= self.end);
			if encloses && !allow_enclosing {
				return Err(Error::Row(on_error(start, end)));
			}
			let Some((new_start, new_end)) = self.retarget_span(start, end) else {
				return Err(Error::Row(on_error(start, end)));
			};
			starts.push(new_start);
			ends.push(new_end);
		}
		Ok(SpanTriple {
			starts,
			ends,
			tags: triple.tags.clone(),
		})
	}
}

/// Prefix-sum coordinate map for any monotone per-character length-changing edit.
///
/// `offsets[i]` is the output code-point offset corresponding to input boundary `i`, satisfying
/// `offsets[0] == 0` and `offsets[i] <= offsets[i + 1]` for every `i < source_len`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MonotoneEditMap {
	offsets: Vec<i64>,
}

impl MonotoneEditMap {
	/// Builds a monotone offset table from the output width (in scalars) of each input scalar.
	#[must_use]
	pub fn from_char_widths(widths: impl IntoIterator<Item = usize>) -> Self {
		let iter = widths.into_iter();
		let mut offsets = Vec::with_capacity(iter.size_hint().0 + 1);
		let mut out_len = 0i64;
		offsets.push(0);
		for w in iter {
			out_len += w as i64;
			offsets.push(out_len);
		}
		Self { offsets }
	}

	/// Builds a monotone offset table for a per-character deletion mask (`true` -> width 0, `false` -> width 1).
	#[must_use]
	pub fn from_deletions(deleted: &[bool]) -> Self {
		Self::from_char_widths(deleted.iter().map(|&d| usize::from(!d)))
	}

	/// Number of input code points covered by this map.
	#[must_use]
	pub fn source_len(&self) -> usize {
		self.offsets.len().saturating_sub(1)
	}

	/// Maps a clamped input code-point boundary into the edited coordinate space.
	#[must_use]
	pub fn map_offset(&self, pos: i64) -> i64 {
		let n = self.source_len() as i64;
		self.offsets[pos.clamp(0, n) as usize]
	}

	/// Retargets every span in `triple`, returning `None` if any span end exceeds `source_len`.
	///
	/// When `drop_empty` is `true`, spans whose characters were all deleted (`new_start >= new_end`)
	/// are omitted; otherwise every span is retained.
	#[must_use]
	pub fn retarget_spans(&self, triple: &SpanTriple, drop_empty: bool) -> Option<SpanTriple> {
		let n = self.source_len() as i64;
		if triple.ends.iter().max().is_some_and(|&end| end > n) {
			return None;
		}
		let mut starts = Vec::with_capacity(triple.starts.len());
		let mut ends = Vec::with_capacity(triple.ends.len());
		let mut tags = Vec::with_capacity(triple.tags.len());
		for ((&s, &e), tag) in triple.starts.iter().zip(&triple.ends).zip(&triple.tags) {
			let ns = self.map_offset(s);
			let ne = self.map_offset(e);
			if !drop_empty || ns < ne {
				starts.push(ns);
				ends.push(ne);
				tags.push(tag.clone());
			}
		}
		Some(SpanTriple { starts, ends, tags })
	}
}

/// The `(begin, end)` code-point span of each whitespace token, each found at or after the previous token's end.
pub fn token_spans(raw: &[char], tokens: &[String]) -> Result<Vec<(usize, usize)>> {
	let tokens: Vec<Vec<char>> = tokens.iter().map(|t| chars(t)).collect();
	mtf_channels::labels::whitespace_spans(raw, &tokens).map_err(Error::from)
}

/// The row with the token at `idx` replaced by `expansion`, which may be several words.
pub fn splice_expansion(row: &Row, idx: usize, expansion: &str) -> Result<Row> {
	let raw = row.chars();
	let spans = token_spans(&raw, &row.tokens)?;
	let (s, e) = spans[idx];
	let expansion_chars = chars(expansion);
	let edit = SingleEdit {
		start: s as i64,
		end: e as i64,
		replacement_len: expansion_chars.len() as i64,
	};
	let (tokens, labels) = expand_token(&row.tokens, &row.labels, idx, expansion);
	let mut out = Row {
		raw: string(&raw[..s]) + expansion + &string(&raw[e..]),
		tokens,
		labels,
		..row.clone()
	};
	if let Some(triple) = row.span_triple()? {
		out.spans = Some(edit.retarget_spans(triple, true, |start, end| {
			format!(
				"span [{start}, {end}) has a boundary inside the expanded token {:?} at [{s}, {e}) — \
				 un-retargetable (raw={})",
				row.tokens[idx],
				quote(&row.raw)
			)
		})?);
	}
	Ok(out)
}

/// The tokens and labels with the token at `idx` replaced by the words of `expansion`. A `B-` label is followed by
/// `I-` labels of its tag, an `I-` label repeats, and `O` stays `O`.
pub fn expand_token(tokens: &[String], labels: &[String], idx: usize, expansion: &str) -> (Vec<String>, Vec<String>) {
	let words = text::split_whitespace(expansion);
	if words.len() == 1 {
		let mut out = tokens.to_vec();
		out[idx] = words[0].clone();
		return (out, labels.to_vec());
	}
	let original = &labels[idx];
	let expanded: Vec<String> = if let Some(tag) = original.strip_prefix("B-") {
		std::iter::once(original.clone())
			.chain(std::iter::repeat_n(format!("I-{tag}"), words.len() - 1))
			.collect()
	} else if original.starts_with("I-") {
		vec![original.clone(); words.len()]
	} else {
		vec!["O".to_owned(); words.len()]
	};
	let new_tokens = [&tokens[..idx], &words[..], &tokens[idx + 1..]].concat();
	let new_labels = [&labels[..idx], &expanded[..], &labels[idx + 1..]].concat();
	(new_tokens, new_labels)
}

/// The row with the whitespace between the region token at `idx` and the postcode token after it removed from `raw`.
/// The tokens and labels stay split, because the tokens are located by substring search.
///
/// Returns `row` unchanged when the gap between the two tokens is empty or holds a non-whitespace character, or when
/// any span overlaps the gap `[region_end, postcode_begin)`.
pub fn glue_region_postcode(row: &Row, idx: usize) -> Result<Row> {
	let raw = row.chars();
	let spans = token_spans(&raw, &row.tokens)?;
	let region_end = spans[idx].1;
	let postcode_begin = spans[idx + 1].0;
	if region_end >= postcode_begin
		|| raw[region_end..postcode_begin]
			.iter()
			.any(|&c| !python_text::is_space(c))
	{
		return Ok(row.clone());
	}
	let gap_start = region_end as i64;
	let gap_end = postcode_begin as i64;
	let triple = row.span_triple()?;
	if let Some(triple) = triple {
		let overlaps_gap = triple
			.starts
			.iter()
			.zip(&triple.ends)
			.any(|(&start, &end)| end > gap_start && start < gap_end);
		if overlaps_gap {
			return Ok(row.clone());
		}
	}
	let edit = SingleEdit {
		start: gap_start,
		end: gap_end,
		replacement_len: 0,
	};
	let mut out = Row {
		raw: string(&raw[..region_end]) + &string(&raw[postcode_begin..]),
		..row.clone()
	};
	if let Some(triple) = triple {
		out.spans = Some(edit.retarget_spans(triple, false, |start, end| {
			format!(
				"span [{start}, {end}) straddles the glue gap [{region_end}, {postcode_begin}) (raw={})",
				quote(&row.raw)
			)
		})?);
	}
	Ok(out)
}

/// A lowercased copy, or `None` when lowercasing a character would change the row's length.
pub fn lowercase_row(row: &Row) -> Result<Option<Row>> {
	let raw = row.chars();
	if raw.iter().any(|&c| python_text::lower(&[c]).chars().count() != 1) {
		return Ok(None);
	}
	Ok(Some(Row {
		raw: python_text::lower(&raw),
		tokens: row.tokens.iter().map(|t| python_text::lower(&chars(t))).collect(),
		..row.clone()
	}))
}

/// The separator characters the punctuation drop removes.
pub const DROP_PUNCT: [char; 3] = [',', '"', '\''];

/// A copy with every separator comma and quote outside a span removed, or `None` when the row has no span triple or
/// no such character.
pub fn drop_separator_punct(row: &Row) -> Result<Option<Row>> {
	let Some(triple) = row.span_triple()? else {
		return Ok(None);
	};
	let raw = row.chars();
	let n = raw.len() as i64;
	let mut covered = vec![false; raw.len()];
	for (&s, &e) in triple.starts.iter().zip(&triple.ends) {
		for p in s.max(0)..e.min(n) {
			covered[p as usize] = true;
		}
	}
	let deleted: Vec<bool> = (0..raw.len())
		.map(|p| DROP_PUNCT.contains(&raw[p]) && !covered[p])
		.collect();
	apply_char_edits(row, &raw, &raw, &deleted, false)
}

/// An upper-cased copy, or `None` when upper-casing a character would change the row's length or the row is already
/// upper case.
pub fn upper_case_row(row: &Row) -> Result<Option<Row>> {
	let raw = row.chars();
	if raw.iter().any(|&c| python_text::upper(&[c]).chars().count() != 1) {
		return Ok(None);
	}
	let upper = python_text::upper(&raw);
	if upper == row.raw {
		return Ok(None);
	}
	Ok(Some(Row {
		raw: upper,
		tokens: row.tokens.iter().map(|t| python_text::upper(&chars(t))).collect(),
		..row.clone()
	}))
}

/// Rebuilds a row after replacing characters with `edited_chars` and deleting indices where `deleted[p] == true`,
/// retargeting spans via [`MonotoneEditMap`] and updating tokens/labels consistently.
fn apply_char_edits(
	row: &Row,
	raw: &[char],
	edited_chars: &[char],
	deleted: &[bool],
	drop_empty_spans: bool,
) -> Result<Option<Row>> {
	if !deleted.iter().any(|&d| d) {
		return Ok(None);
	}
	let edit_map = MonotoneEditMap::from_deletions(deleted);
	let new_raw: String = edited_chars
		.iter()
		.enumerate()
		.filter(|&(i, _)| !deleted[i])
		.map(|(_, &c)| c)
		.collect();

	let spans = if let Some(triple) = row.span_triple()? {
		let Some(retargeted) = edit_map.retarget_spans(triple, drop_empty_spans) else {
			return Ok(None);
		};
		Some(retargeted)
	} else {
		None
	};

	let token_ranges = token_spans(raw, &row.tokens)?;
	if token_ranges.len() != row.labels.len() {
		return Err(Error::Row(format!(
			"tokens/labels length mismatch: {} vs {} (raw={})",
			token_ranges.len(),
			row.labels.len(),
			quote(&row.raw)
		)));
	}
	let mut tokens = Vec::with_capacity(row.tokens.len());
	let mut labels = Vec::with_capacity(row.labels.len());
	for (&(ts, te), label) in token_ranges.iter().zip(&row.labels) {
		let rebuilt: String = (ts..te).filter(|&j| !deleted[j]).map(|j| edited_chars[j]).collect();
		if !rebuilt.is_empty() {
			tokens.push(rebuilt);
			labels.push(label.clone());
		}
	}

	Ok(Some(Row {
		raw: new_raw,
		tokens,
		labels,
		spans,
		..row.clone()
	}))
}

/// Rebuilds a row after deleting the characters at indices marked `deleted[p] == true`, shifting spans and updating
/// tokens/labels consistently.
fn apply_char_deletions(row: &Row, raw: &[char], deleted: &[bool]) -> Result<Option<Row>> {
	apply_char_edits(row, raw, raw, deleted, true)
}

/// A copy with commas removed from `raw`, tokens, and spans (replacing the build-time `drop-commas` synthesizer).
///
/// Collapses an adjacent trailing space created when a comma sits between two spaces (`"a , b"` -> `"a b"`).
pub fn drop_commas_row(row: &Row) -> Result<Option<Row>> {
	if !row.raw.contains(',') {
		return Ok(None);
	}
	let raw = row.chars();
	let mut deleted = vec![false; raw.len()];
	for (i, &c) in raw.iter().enumerate() {
		if c == ',' {
			deleted[i] = true;
		}
	}
	// If a comma sat between two spaces outside any span, collapse the duplicate space.
	let mut covered = vec![false; raw.len()];
	if let Some(triple) = row.span_triple()? {
		let n = raw.len() as i64;
		for (&s, &e) in triple.starts.iter().zip(&triple.ends) {
			for p in s.max(0)..e.min(n) {
				covered[p as usize] = true;
			}
		}
	}
	for i in 1..raw.len().saturating_sub(1) {
		if deleted[i] && raw[i - 1] == ' ' && raw[i + 1] == ' ' && !covered[i + 1] {
			deleted[i + 1] = true;
		}
	}
	apply_char_deletions(row, &raw, &deleted)
}

/// A copy with every ASCII space `' '` doubled to `"  "` (replacing the build-time `double-space` synthesizer).
pub fn double_space_row(row: &Row) -> Result<Option<Row>> {
	if !row.raw.contains(' ') {
		return Ok(None);
	}
	let raw = row.chars();
	let edit_map = MonotoneEditMap::from_char_widths(raw.iter().map(|&c| if c == ' ' { 2 } else { 1 }));
	let mut new_raw = String::with_capacity(row.raw.len() + 8);
	for &c in &raw {
		if c == ' ' {
			new_raw.push_str("  ");
		} else {
			new_raw.push(c);
		}
	}

	let spans = if let Some(triple) = row.span_triple()? {
		let Some(retargeted) = edit_map.retarget_spans(triple, false) else {
			return Ok(None);
		};
		Some(retargeted)
	} else {
		None
	};

	let tokens = row.tokens.iter().map(|t| t.replace(' ', "  ")).collect();
	Ok(Some(Row {
		raw: new_raw,
		tokens,
		spans,
		..row.clone()
	}))
}

/// Envelope line group for a component tag, used by [`line_breaks_row`] to place line breaks at line boundaries.
fn envelope_line_group(tag: &str) -> u8 {
	let bare = tag.strip_prefix("B-").or_else(|| tag.strip_prefix("I-")).unwrap_or(tag);
	match bare {
		"venue" | "building_name" => 0,
		"house_number" | "street_prefix" | "street" | "street_suffix" | "unit" | "po_box" | "intersection_a"
		| "intersection_b" | "block" | "sub_block" | "building_number" => 1,
		"dependent_locality" | "locality" | "municipality" | "district" | "subregion" | "region" | "prefecture"
		| "postcode" | "cedex" | "locality_unit" => 2,
		"country" => 3,
		_ => 4,
	}
}

/// A multi-line copy with line breaks inserted at envelope line boundaries (replacing the build-time `line-breaks`
/// synthesizer), or `None` when the row already holds a line break or has no breakable separator.
pub fn line_breaks_row(row: &Row) -> Result<Option<Row>> {
	if row.raw.contains('\n') || row.raw.contains('\r') {
		return Ok(None);
	}
	let raw = row.chars();
	if raw.is_empty() {
		return Ok(None);
	}
	// Collect ordered `(start, end, group)` segments from spans if available, otherwise from tokens/labels.
	let segments: Vec<(usize, usize, u8)> = if let Some(triple) = row.span_triple()? {
		let n = raw.len() as i64;
		triple
			.starts
			.iter()
			.zip(&triple.ends)
			.zip(&triple.tags)
			.filter_map(|((&s, &e), tag)| {
				let g = envelope_line_group(tag);
				(0 <= s && s < e && e <= n && g < 4).then_some((s as usize, e as usize, g))
			})
			.collect()
	} else {
		let token_ranges = token_spans(&raw, &row.tokens)?;
		if token_ranges.len() != row.labels.len() {
			return Err(Error::Row(format!(
				"tokens/labels length mismatch: {} vs {} (raw={})",
				token_ranges.len(),
				row.labels.len(),
				quote(&row.raw)
			)));
		}
		token_ranges
			.into_iter()
			.zip(&row.labels)
			.filter_map(|((s, e), label)| {
				let g = envelope_line_group(label);
				(g < 4).then_some((s, e, g))
			})
			.collect()
	};

	let mut covered = vec![false; raw.len()];
	if let Some(triple) = row.span_triple()? {
		let n = raw.len() as i64;
		for (&s, &e) in triple.starts.iter().zip(&triple.ends) {
			for p in s.max(0)..e.min(n) {
				covered[p as usize] = true;
			}
		}
	}

	let mut replace_space_with_nl: Vec<usize> = Vec::new();
	let mut deleted = vec![false; raw.len()];

	// Prefer breaks between distinct envelope line groups (e.g. venue -> street -> locality -> country).
	for pair in segments.windows(2) {
		let (_, prev_end, prev_group) = pair[0];
		let (next_start, _, next_group) = pair[1];
		if prev_group == next_group || prev_end >= next_start {
			continue;
		}
		let gap = &raw[prev_end..next_start];
		if gap == [',', ' '] && !covered[prev_end] && !covered[prev_end + 1] {
			deleted[prev_end] = true;
			replace_space_with_nl.push(prev_end + 1);
		} else if let Some(rel) = gap.iter().position(|&c| c == ' ') {
			let pos = prev_end + rel;
			if !covered[pos] {
				replace_space_with_nl.push(pos);
			}
		}
	}

	// Fallback: break at the first comma-space separator if no line-group boundary matched.
	if replace_space_with_nl.is_empty() {
		for i in 0..raw.len().saturating_sub(1) {
			if raw[i] == ',' && raw[i + 1] == ' ' && !covered[i + 1] {
				if !covered[i] {
					deleted[i] = true;
				}
				replace_space_with_nl.push(i + 1);
				break;
			}
		}
	}

	if replace_space_with_nl.is_empty() {
		return Ok(None);
	}

	let mut edited_chars = raw.clone();
	for &pos in &replace_space_with_nl {
		edited_chars[pos] = '\n';
	}
	if deleted.iter().any(|&d| d) {
		apply_char_edits(row, &raw, &edited_chars, &deleted, false)
	} else {
		// Pure 1-to-1 `' '` -> `'\n'` replacement outside spans and tokens: offsets and tokens stay unchanged.
		Ok(Some(Row {
			raw: string(&edited_chars),
			..row.clone()
		}))
	}
}

/// Precomposed Latin letters (`U+00C0..=U+1EFF`) whose NFD decomposition minus combining marks is one character.
/// Non-Latin scripts (Devanagari, Japanese kana, Hangul, Thai, Arabic, Cyrillic) are excluded so stripping accents
/// never corrupts non-Latin writing systems.
#[rustfmt::skip]
static LATIN_ACCENT_STRIP: &[(u16, u16)] = &[
	(0x00C0, 0x0041), (0x00C1, 0x0041), (0x00C2, 0x0041), (0x00C3, 0x0041), (0x00C4, 0x0041), (0x00C5, 0x0041),
	(0x00C7, 0x0043), (0x00C8, 0x0045), (0x00C9, 0x0045), (0x00CA, 0x0045), (0x00CB, 0x0045), (0x00CC, 0x0049),
	(0x00CD, 0x0049), (0x00CE, 0x0049), (0x00CF, 0x0049), (0x00D1, 0x004E), (0x00D2, 0x004F), (0x00D3, 0x004F),
	(0x00D4, 0x004F), (0x00D5, 0x004F), (0x00D6, 0x004F), (0x00D9, 0x0055), (0x00DA, 0x0055), (0x00DB, 0x0055),
	(0x00DC, 0x0055), (0x00DD, 0x0059), (0x00E0, 0x0061), (0x00E1, 0x0061), (0x00E2, 0x0061), (0x00E3, 0x0061),
	(0x00E4, 0x0061), (0x00E5, 0x0061), (0x00E7, 0x0063), (0x00E8, 0x0065), (0x00E9, 0x0065), (0x00EA, 0x0065),
	(0x00EB, 0x0065), (0x00EC, 0x0069), (0x00ED, 0x0069), (0x00EE, 0x0069), (0x00EF, 0x0069), (0x00F1, 0x006E),
	(0x00F2, 0x006F), (0x00F3, 0x006F), (0x00F4, 0x006F), (0x00F5, 0x006F), (0x00F6, 0x006F), (0x00F9, 0x0075),
	(0x00FA, 0x0075), (0x00FB, 0x0075), (0x00FC, 0x0075), (0x00FD, 0x0079), (0x00FF, 0x0079), (0x0100, 0x0041),
	(0x0101, 0x0061), (0x0102, 0x0041), (0x0103, 0x0061), (0x0104, 0x0041), (0x0105, 0x0061), (0x0106, 0x0043),
	(0x0107, 0x0063), (0x0108, 0x0043), (0x0109, 0x0063), (0x010A, 0x0043), (0x010B, 0x0063), (0x010C, 0x0043),
	(0x010D, 0x0063), (0x010E, 0x0044), (0x010F, 0x0064), (0x0112, 0x0045), (0x0113, 0x0065), (0x0114, 0x0045),
	(0x0115, 0x0065), (0x0116, 0x0045), (0x0117, 0x0065), (0x0118, 0x0045), (0x0119, 0x0065), (0x011A, 0x0045),
	(0x011B, 0x0065), (0x011C, 0x0047), (0x011D, 0x0067), (0x011E, 0x0047), (0x011F, 0x0067), (0x0120, 0x0047),
	(0x0121, 0x0067), (0x0122, 0x0047), (0x0123, 0x0067), (0x0124, 0x0048), (0x0125, 0x0068), (0x0128, 0x0049),
	(0x0129, 0x0069), (0x012A, 0x0049), (0x012B, 0x0069), (0x012C, 0x0049), (0x012D, 0x0069), (0x012E, 0x0049),
	(0x012F, 0x0069), (0x0130, 0x0049), (0x0134, 0x004A), (0x0135, 0x006A), (0x0136, 0x004B), (0x0137, 0x006B),
	(0x0139, 0x004C), (0x013A, 0x006C), (0x013B, 0x004C), (0x013C, 0x006C), (0x013D, 0x004C), (0x013E, 0x006C),
	(0x0143, 0x004E), (0x0144, 0x006E), (0x0145, 0x004E), (0x0146, 0x006E), (0x0147, 0x004E), (0x0148, 0x006E),
	(0x014C, 0x004F), (0x014D, 0x006F), (0x014E, 0x004F), (0x014F, 0x006F), (0x0150, 0x004F), (0x0151, 0x006F),
	(0x0154, 0x0052), (0x0155, 0x0072), (0x0156, 0x0052), (0x0157, 0x0072), (0x0158, 0x0052), (0x0159, 0x0072),
	(0x015A, 0x0053), (0x015B, 0x0073), (0x015C, 0x0053), (0x015D, 0x0073), (0x015E, 0x0053), (0x015F, 0x0073),
	(0x0160, 0x0053), (0x0161, 0x0073), (0x0162, 0x0054), (0x0163, 0x0074), (0x0164, 0x0054), (0x0165, 0x0074),
	(0x0168, 0x0055), (0x0169, 0x0075), (0x016A, 0x0055), (0x016B, 0x0075), (0x016C, 0x0055), (0x016D, 0x0075),
	(0x016E, 0x0055), (0x016F, 0x0075), (0x0170, 0x0055), (0x0171, 0x0075), (0x0172, 0x0055), (0x0173, 0x0075),
	(0x0174, 0x0057), (0x0175, 0x0077), (0x0176, 0x0059), (0x0177, 0x0079), (0x0178, 0x0059), (0x0179, 0x005A),
	(0x017A, 0x007A), (0x017B, 0x005A), (0x017C, 0x007A), (0x017D, 0x005A), (0x017E, 0x007A), (0x01A0, 0x004F),
	(0x01A1, 0x006F), (0x01AF, 0x0055), (0x01B0, 0x0075), (0x01CD, 0x0041), (0x01CE, 0x0061), (0x01CF, 0x0049),
	(0x01D0, 0x0069), (0x01D1, 0x004F), (0x01D2, 0x006F), (0x01D3, 0x0055), (0x01D4, 0x0075), (0x01D5, 0x0055),
	(0x01D6, 0x0075), (0x01D7, 0x0055), (0x01D8, 0x0075), (0x01D9, 0x0055), (0x01DA, 0x0075), (0x01DB, 0x0055),
	(0x01DC, 0x0075), (0x01DE, 0x0041), (0x01DF, 0x0061), (0x01E0, 0x0041), (0x01E1, 0x0061), (0x01E2, 0x00C6),
	(0x01E3, 0x00E6), (0x01E6, 0x0047), (0x01E7, 0x0067), (0x01E8, 0x004B), (0x01E9, 0x006B), (0x01EA, 0x004F),
	(0x01EB, 0x006F), (0x01EC, 0x004F), (0x01ED, 0x006F), (0x01EE, 0x01B7), (0x01EF, 0x0292), (0x01F0, 0x006A),
	(0x01F4, 0x0047), (0x01F5, 0x0067), (0x01F8, 0x004E), (0x01F9, 0x006E), (0x01FA, 0x0041), (0x01FB, 0x0061),
	(0x01FC, 0x00C6), (0x01FD, 0x00E6), (0x01FE, 0x00D8), (0x01FF, 0x00F8), (0x0200, 0x0041), (0x0201, 0x0061),
	(0x0202, 0x0041), (0x0203, 0x0061), (0x0204, 0x0045), (0x0205, 0x0065), (0x0206, 0x0045), (0x0207, 0x0065),
	(0x0208, 0x0049), (0x0209, 0x0069), (0x020A, 0x0049), (0x020B, 0x0069), (0x020C, 0x004F), (0x020D, 0x006F),
	(0x020E, 0x004F), (0x020F, 0x006F), (0x0210, 0x0052), (0x0211, 0x0072), (0x0212, 0x0052), (0x0213, 0x0072),
	(0x0214, 0x0055), (0x0215, 0x0075), (0x0216, 0x0055), (0x0217, 0x0075), (0x0218, 0x0053), (0x0219, 0x0073),
	(0x021A, 0x0054), (0x021B, 0x0074), (0x021E, 0x0048), (0x021F, 0x0068), (0x0226, 0x0041), (0x0227, 0x0061),
	(0x0228, 0x0045), (0x0229, 0x0065), (0x022A, 0x004F), (0x022B, 0x006F), (0x022C, 0x004F), (0x022D, 0x006F),
	(0x022E, 0x004F), (0x022F, 0x006F), (0x0230, 0x004F), (0x0231, 0x006F), (0x0232, 0x0059), (0x0233, 0x0079),
	(0x1E00, 0x0041), (0x1E01, 0x0061), (0x1E02, 0x0042), (0x1E03, 0x0062), (0x1E04, 0x0042), (0x1E05, 0x0062),
	(0x1E06, 0x0042), (0x1E07, 0x0062), (0x1E08, 0x0043), (0x1E09, 0x0063), (0x1E0A, 0x0044), (0x1E0B, 0x0064),
	(0x1E0C, 0x0044), (0x1E0D, 0x0064), (0x1E0E, 0x0044), (0x1E0F, 0x0064), (0x1E10, 0x0044), (0x1E11, 0x0064),
	(0x1E12, 0x0044), (0x1E13, 0x0064), (0x1E14, 0x0045), (0x1E15, 0x0065), (0x1E16, 0x0045), (0x1E17, 0x0065),
	(0x1E18, 0x0045), (0x1E19, 0x0065), (0x1E1A, 0x0045), (0x1E1B, 0x0065), (0x1E1C, 0x0045), (0x1E1D, 0x0065),
	(0x1E1E, 0x0046), (0x1E1F, 0x0066), (0x1E20, 0x0047), (0x1E21, 0x0067), (0x1E22, 0x0048), (0x1E23, 0x0068),
	(0x1E24, 0x0048), (0x1E25, 0x0068), (0x1E26, 0x0048), (0x1E27, 0x0068), (0x1E28, 0x0048), (0x1E29, 0x0068),
	(0x1E2A, 0x0048), (0x1E2B, 0x0068), (0x1E2C, 0x0049), (0x1E2D, 0x0069), (0x1E2E, 0x0049), (0x1E2F, 0x0069),
	(0x1E30, 0x004B), (0x1E31, 0x006B), (0x1E32, 0x004B), (0x1E33, 0x006B), (0x1E34, 0x004B), (0x1E35, 0x006B),
	(0x1E36, 0x004C), (0x1E37, 0x006C), (0x1E38, 0x004C), (0x1E39, 0x006C), (0x1E3A, 0x004C), (0x1E3B, 0x006C),
	(0x1E3C, 0x004C), (0x1E3D, 0x006C), (0x1E3E, 0x004D), (0x1E3F, 0x006D), (0x1E40, 0x004D), (0x1E41, 0x006D),
	(0x1E42, 0x004D), (0x1E43, 0x006D), (0x1E44, 0x004E), (0x1E45, 0x006E), (0x1E46, 0x004E), (0x1E47, 0x006E),
	(0x1E48, 0x004E), (0x1E49, 0x006E), (0x1E4A, 0x004E), (0x1E4B, 0x006E), (0x1E4C, 0x004F), (0x1E4D, 0x006F),
	(0x1E4E, 0x004F), (0x1E4F, 0x006F), (0x1E50, 0x004F), (0x1E51, 0x006F), (0x1E52, 0x004F), (0x1E53, 0x006F),
	(0x1E54, 0x0050), (0x1E55, 0x0070), (0x1E56, 0x0050), (0x1E57, 0x0070), (0x1E58, 0x0052), (0x1E59, 0x0072),
	(0x1E5A, 0x0052), (0x1E5B, 0x0072), (0x1E5C, 0x0052), (0x1E5D, 0x0072), (0x1E5E, 0x0052), (0x1E5F, 0x0072),
	(0x1E60, 0x0053), (0x1E61, 0x0073), (0x1E62, 0x0053), (0x1E63, 0x0073), (0x1E64, 0x0053), (0x1E65, 0x0073),
	(0x1E66, 0x0053), (0x1E67, 0x0073), (0x1E68, 0x0053), (0x1E69, 0x0073), (0x1E6A, 0x0054), (0x1E6B, 0x0074),
	(0x1E6C, 0x0054), (0x1E6D, 0x0074), (0x1E6E, 0x0054), (0x1E6F, 0x0074), (0x1E70, 0x0054), (0x1E71, 0x0074),
	(0x1E72, 0x0055), (0x1E73, 0x0075), (0x1E74, 0x0055), (0x1E75, 0x0075), (0x1E76, 0x0055), (0x1E77, 0x0075),
	(0x1E78, 0x0055), (0x1E79, 0x0075), (0x1E7A, 0x0055), (0x1E7B, 0x0075), (0x1E7C, 0x0056), (0x1E7D, 0x0076),
	(0x1E7E, 0x0056), (0x1E7F, 0x0076), (0x1E80, 0x0057), (0x1E81, 0x0077), (0x1E82, 0x0057), (0x1E83, 0x0077),
	(0x1E84, 0x0057), (0x1E85, 0x0077), (0x1E86, 0x0057), (0x1E87, 0x0077), (0x1E88, 0x0057), (0x1E89, 0x0077),
	(0x1E8A, 0x0058), (0x1E8B, 0x0078), (0x1E8C, 0x0058), (0x1E8D, 0x0078), (0x1E8E, 0x0059), (0x1E8F, 0x0079),
	(0x1E90, 0x005A), (0x1E91, 0x007A), (0x1E92, 0x005A), (0x1E93, 0x007A), (0x1E94, 0x005A), (0x1E95, 0x007A),
	(0x1E96, 0x0068), (0x1E97, 0x0074), (0x1E98, 0x0077), (0x1E99, 0x0079), (0x1E9B, 0x017F), (0x1EA0, 0x0041),
	(0x1EA1, 0x0061), (0x1EA2, 0x0041), (0x1EA3, 0x0061), (0x1EA4, 0x0041), (0x1EA5, 0x0061), (0x1EA6, 0x0041),
	(0x1EA7, 0x0061), (0x1EA8, 0x0041), (0x1EA9, 0x0061), (0x1EAA, 0x0041), (0x1EAB, 0x0061), (0x1EAC, 0x0041),
	(0x1EAD, 0x0061), (0x1EAE, 0x0041), (0x1EAF, 0x0061), (0x1EB0, 0x0041), (0x1EB1, 0x0061), (0x1EB2, 0x0041),
	(0x1EB3, 0x0061), (0x1EB4, 0x0041), (0x1EB5, 0x0061), (0x1EB6, 0x0041), (0x1EB7, 0x0061), (0x1EB8, 0x0045),
	(0x1EB9, 0x0065), (0x1EBA, 0x0045), (0x1EBB, 0x0065), (0x1EBC, 0x0045), (0x1EBD, 0x0065), (0x1EBE, 0x0045),
	(0x1EBF, 0x0065), (0x1EC0, 0x0045), (0x1EC1, 0x0065), (0x1EC2, 0x0045), (0x1EC3, 0x0065), (0x1EC4, 0x0045),
	(0x1EC5, 0x0065), (0x1EC6, 0x0045), (0x1EC7, 0x0065), (0x1EC8, 0x0049), (0x1EC9, 0x0069), (0x1ECA, 0x0049),
	(0x1ECB, 0x0069), (0x1ECC, 0x004F), (0x1ECD, 0x006F), (0x1ECE, 0x004F), (0x1ECF, 0x006F), (0x1ED0, 0x004F),
	(0x1ED1, 0x006F), (0x1ED2, 0x004F), (0x1ED3, 0x006F), (0x1ED4, 0x004F), (0x1ED5, 0x006F), (0x1ED6, 0x004F),
	(0x1ED7, 0x006F), (0x1ED8, 0x004F), (0x1ED9, 0x006F), (0x1EDA, 0x004F), (0x1EDB, 0x006F), (0x1EDC, 0x004F),
	(0x1EDD, 0x006F), (0x1EDE, 0x004F), (0x1EDF, 0x006F), (0x1EE0, 0x004F), (0x1EE1, 0x006F), (0x1EE2, 0x004F),
	(0x1EE3, 0x006F), (0x1EE4, 0x0055), (0x1EE5, 0x0075), (0x1EE6, 0x0055), (0x1EE7, 0x0075), (0x1EE8, 0x0055),
	(0x1EE9, 0x0075), (0x1EEA, 0x0055), (0x1EEB, 0x0075), (0x1EEC, 0x0055), (0x1EED, 0x0075), (0x1EEE, 0x0055),
	(0x1EEF, 0x0075), (0x1EF0, 0x0055), (0x1EF1, 0x0075), (0x1EF2, 0x0059), (0x1EF3, 0x0079), (0x1EF4, 0x0059),
	(0x1EF5, 0x0079), (0x1EF6, 0x0059), (0x1EF7, 0x0079), (0x1EF8, 0x0059), (0x1EF9, 0x0079),
];

fn strip_latin_char(c: char) -> char {
	let cp = c as u32;
	if cp > u16::MAX as u32 {
		return c;
	}
	match LATIN_ACCENT_STRIP.binary_search_by_key(&(cp as u16), |&(k, _)| k) {
		Ok(idx) => char::from_u32(u32::from(LATIN_ACCENT_STRIP[idx].1)).unwrap_or(c),
		Err(_) => c,
	}
}

fn is_latin_combining_diacritic(c: char) -> bool {
	matches!(c as u32, 0x0300..=0x036F)
}

/// A copy with Latin diacritics stripped (`Hôtel` -> `Hotel`, `Île-de-France` -> `Ile-de-France`, decomposed
/// combining diacritics `U+0300..=U+036F` removed), or `None` when no Latin diacritic is present.
pub fn accent_strip_row(row: &Row) -> Result<Option<Row>> {
	let raw = row.chars();
	let mut changed = false;
	let mut has_combining = false;
	let mut mapped = Vec::with_capacity(raw.len());
	for &c in &raw {
		if is_latin_combining_diacritic(c) {
			changed = true;
			has_combining = true;
			mapped.push(c);
		} else {
			let s = strip_latin_char(c);
			if s != c {
				changed = true;
			}
			mapped.push(s);
		}
	}
	if !changed {
		return Ok(None);
	}
	if !has_combining {
		// Pure 1-to-1 scalar substitution: span offsets stay identical.
		let tokens = row
			.tokens
			.iter()
			.map(|t| t.chars().map(strip_latin_char).collect())
			.collect();
		return Ok(Some(Row {
			raw: string(&mapped),
			tokens,
			..row.clone()
		}));
	}
	// Strip decomposed combining diacritics U+0300..=U+036F with span and token retargeting.
	let deleted: Vec<bool> = raw.iter().map(|&c| is_latin_combining_diacritic(c)).collect();
	let intermediate = Row {
		raw: string(&mapped),
		tokens: row
			.tokens
			.iter()
			.map(|t| t.chars().map(strip_latin_char).collect())
			.collect(),
		..row.clone()
	};
	apply_char_deletions(&intermediate, &mapped, &deleted)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn single_edit_retarget_span_preserves_order_and_untouched_substrings() {
		let text: Vec<char> = "123 Main St, Austin TX 78701".chars().collect();
		let edit = SingleEdit {
			start: 9,
			end: 11,
			replacement_len: 6, // "St" -> "Street"
		};
		let edited: Vec<char> = text[..9]
			.iter()
			.copied()
			.chain("Street".chars())
			.chain(text[11..].iter().copied())
			.collect();

		// Disjoint before: "123" [0, 3)
		let before = edit.retarget_span(0, 3).unwrap();
		assert_eq!(before, (0, 3));
		assert_eq!(&edited[before.0 as usize..before.1 as usize], &text[0..3]);

		// Enclosing: "Main St" [4, 11) -> "Main Street" [4, 15)
		let enclosing = edit.retarget_span(4, 11).unwrap();
		assert_eq!(enclosing, (4, 15));
		assert_eq!(
			string(&edited[enclosing.0 as usize..enclosing.1 as usize]),
			"Main Street"
		);

		// Disjoint after: "Austin" [13, 19) -> [17, 23)
		let after = edit.retarget_span(13, 19).unwrap();
		assert_eq!(after, (17, 23));
		assert_eq!(&edited[after.0 as usize..after.1 as usize], &text[13..19]);

		// Partial left/right overlap is refused.
		assert_eq!(edit.retarget_span(4, 10), None);
		assert_eq!(edit.retarget_span(10, 15), None);
		assert_eq!(edit.retarget_span(10, 11), None);
	}

	#[test]
	fn monotone_edit_map_preserves_monotonicity_and_disjoint_span_order() {
		let widths = [1, 0, 2, 1, 0, 0, 3, 1];
		let map = MonotoneEditMap::from_char_widths(widths);
		assert_eq!(map.source_len(), widths.len());
		for a in 0..=widths.len() as i64 {
			for b in a..=widths.len() as i64 {
				assert!(map.map_offset(a) <= map.map_offset(b));
			}
		}

		let triple = SpanTriple {
			starts: vec![0, 3, 6],
			ends: vec![1, 6, 8],
			tags: vec!["a".into(), "b".into(), "c".into()],
		};
		let retargeted = map.retarget_spans(&triple, true).unwrap();
		assert_eq!(retargeted.starts, vec![0, 3, 4]);
		assert_eq!(retargeted.ends, vec![1, 4, 8]);
		assert_eq!(retargeted.tags, vec!["a", "b", "c"]);

		// Span over deleted-only range [4, 6) drops when `drop_empty` is true.
		let deleted_span = SpanTriple {
			starts: vec![4],
			ends: vec![6],
			tags: vec!["x".into()],
		};
		let dropped = map.retarget_spans(&deleted_span, true).unwrap();
		assert!(dropped.starts.is_empty());

		// Out-of-bounds span end is rejected rather than silently clamped.
		let oob = SpanTriple {
			starts: vec![0],
			ends: vec![99],
			tags: vec!["oob".into()],
		};
		assert!(map.retarget_spans(&oob, false).is_none());
	}
}
