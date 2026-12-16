// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Input case normalization and script classification.
//!
//! Mirrors `normalizeInputCase` (`packages/normalize/lib/case.ts` + `spliterator/casing`)
//! and `isLatinScriptText` (`packages/codex/lib/address/format.ts`).

/// Cased letters required before an input counts as uniformly all-caps or all-lowercase.
const MIN_CASED_LETTERS: usize = 3;

/// Maximum UTF-16 length of a Latin run treated as an abbreviation (`NY`, `DC`, `NW`, `ST`).
const ABBREVIATION_LENGTH: usize = 2;

/// Maximum UTF-16 length of a contraction tail after an apostrophe (`'s`, `'d`, `'ll`).
const CONTRACTION_LENGTH: usize = 2;

/// Inclusive Unicode scalar ranges for `\p{Script=Latin}` (matching V8 Unicode tables).
#[rustfmt::skip]
const LATIN_SCRIPT_RANGES: &[(u32, u32)] = &[
	(0x0041, 0x005A), (0x0061, 0x007A), (0x00AA, 0x00AA), (0x00BA, 0x00BA),
	(0x00C0, 0x00D6), (0x00D8, 0x00F6), (0x00F8, 0x02B8), (0x02E0, 0x02E4),
	(0x1D00, 0x1D25), (0x1D2C, 0x1D5C), (0x1D62, 0x1D65), (0x1D6B, 0x1D77),
	(0x1D79, 0x1DBE), (0x1E00, 0x1EFF), (0x2071, 0x2071), (0x207F, 0x207F),
	(0x2090, 0x209C), (0x212A, 0x212B), (0x2132, 0x2132), (0x214E, 0x214E),
	(0x2160, 0x2188), (0x2C60, 0x2C7F), (0xA722, 0xA787), (0xA78B, 0xA7DC),
	(0xA7F1, 0xA7FF), (0xAB30, 0xAB5A), (0xAB5C, 0xAB64), (0xAB66, 0xAB69),
	(0xFB00, 0xFB06), (0xFF21, 0xFF3A), (0xFF41, 0xFF5A), (0x10780, 0x10785),
	(0x10787, 0x107B0), (0x107B2, 0x107BA), (0x1DF00, 0x1DF1E), (0x1DF25, 0x1DF2A),
];

/// Inclusive Unicode scalar ranges for General Category `Lt` (Titlecase_Letter).
#[rustfmt::skip]
const TITLECASE_LETTER_RANGES: &[(u32, u32)] = &[
	(0x01C5, 0x01C5), (0x01C8, 0x01C8), (0x01CB, 0x01CB), (0x01F2, 0x01F2),
	(0x1F88, 0x1F8F), (0x1F98, 0x1F9F), (0x1FA8, 0x1FAF), (0x1FBC, 0x1FBC),
	(0x1FCC, 0x1FCC), (0x1FFC, 0x1FFC),
];

fn in_ranges(code: u32, ranges: &[(u32, u32)]) -> bool {
    ranges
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

/// Reports whether `c` belongs to `\p{Script=Latin}`.
pub fn is_latin_script(c: char) -> bool {
    if c.is_ascii() {
        return c.is_ascii_alphabetic();
    }
    in_ranges(c as u32, LATIN_SCRIPT_RANGES)
}

/// Reports whether `c` is a cased letter (`\p{Lu}`, `\p{Ll}`, or `\p{Lt}`).
fn is_cased_letter(c: char) -> bool {
    if c.is_ascii() {
        return c.is_ascii_alphabetic();
    }
    // Note: Rust's `is_uppercase`/`is_lowercase` include Other_Uppercase/Other_Lowercase
    // (such as circled letters and Roman numerals). Check that case conversion actually
    // differentiates or that `c` is a titlecase letter (`Lt`), matching `[\p{Lu}\p{Ll}\p{Lt}]`.
    if in_ranges(c as u32, TITLECASE_LETTER_RANGES) {
        return true;
    }
    if !c.is_alphabetic() {
        return false;
    }
    c.is_uppercase() || c.is_lowercase()
}

/// Reports whether `text` contains at least one letter and every letter it contains is Latin.
///
/// Mirrors `isLatinScriptText` in `packages/codex/lib/address/format.ts`.
pub fn is_latin_script_text(text: &str) -> bool {
    let mut has_letter = false;
    for c in text.chars() {
        if c.is_alphabetic() {
            has_letter = true;
            if !is_latin_script(c) {
                return false;
            }
        }
    }
    has_letter
}

struct CaseProfile {
    upper: usize,
    lower: usize,
    non_latin: bool,
    non_ascii: bool,
}

fn case_profile(input: &str) -> CaseProfile {
    let mut profile = CaseProfile {
        upper: 0,
        lower: 0,
        non_latin: false,
        non_ascii: false,
    };
    for c in input.chars() {
        if c.is_ascii() {
            if c.is_ascii_uppercase() {
                profile.upper += 1;
            } else if c.is_ascii_lowercase() {
                profile.lower += 1;
            }
            continue;
        }
        profile.non_ascii = true;
        if !is_cased_letter(c) {
            continue;
        }
        if !is_latin_script(c) {
            profile.non_latin = true;
        }
        let mut up = c.to_uppercase();
        if up.next() == Some(c) && up.next().is_none() {
            profile.upper += 1;
        } else {
            profile.lower += 1;
        }
    }
    profile
}

/// Reports whether `text` is Latin-script all-caps with at least 3 uppercase letters.
pub fn is_all_caps_input(text: &str) -> bool {
    let p = case_profile(text);
    p.lower == 0 && p.upper >= MIN_CASED_LETTERS && !p.non_latin
}

/// Reports whether `text` is pure-ASCII all-lowercase with at least 3 lowercase letters.
pub fn is_all_lower_input(text: &str) -> bool {
    let p = case_profile(text);
    p.upper == 0 && p.lower >= MIN_CASED_LETTERS && !p.non_ascii
}

fn title_case(input: &str, short_length: usize, uppercase_short: bool) -> String {
    let mut out = String::new();
    let mut copied = 0usize;
    let mut run_start: Option<usize> = None;
    let mut run_after_apostrophe = false;

    let close_run =
        |out: &mut String, copied: &mut usize, start: usize, end: usize, after_apos: bool| {
            let run = &input[start..end];
            let run_utf16_len = run.encode_utf16().count();
            let converted = if after_apos && run_utf16_len <= CONTRACTION_LENGTH {
                run.to_lowercase()
            } else if run_utf16_len <= short_length {
                if uppercase_short {
                    run.to_uppercase()
                } else {
                    run.to_string()
                }
            } else {
                let mut chars = run.chars();
                let first = chars.next().expect("non-empty Latin run");
                let mut s = String::with_capacity(run.len());
                for c in first.to_uppercase() {
                    s.push(c);
                }
                for c in chars {
                    for lc in c.to_lowercase() {
                        s.push(lc);
                    }
                }
                s
            };

            if converted != run && converted.encode_utf16().count() == run_utf16_len {
                out.push_str(&input[*copied..start]);
                out.push_str(&converted);
                *copied = end;
            }
        };

    let mut prev_char: Option<char> = None;
    for (byte_idx, ch) in input.char_indices() {
        if is_latin_script(ch) {
            if run_start.is_none() {
                run_start = Some(byte_idx);
                run_after_apostrophe = matches!(prev_char, Some('\'' | '\u{2019}'));
            }
        } else {
            if let Some(start) = run_start.take() {
                close_run(&mut out, &mut copied, start, byte_idx, run_after_apostrophe);
            }
            if ch == '_' {
                out.push_str(&input[copied..byte_idx]);
                out.push(' ');
                copied = byte_idx + 1;
            }
        }
        prev_char = Some(ch);
    }

    if let Some(start) = run_start {
        close_run(
            &mut out,
            &mut copied,
            start,
            input.len(),
            run_after_apostrophe,
        );
    }

    if copied == 0 {
        input.to_string()
    } else {
        out.push_str(&input[copied..]);
        out
    }
}

/// Normalizes uniformly all-caps Latin or all-lowercase ASCII input to mixed case before inference.
///
/// Mixed-case, accented-lowercase, and non-Latin inputs pass through unchanged.
/// Length-preserving in UTF-16 code units, matching `normalizeInputCase` in `@mailwoman/normalize/case`.
pub fn normalize_input_case(text: &str) -> String {
    if is_all_caps_input(text) {
        return title_case(text, ABBREVIATION_LENGTH, false);
    }
    if is_all_lower_input(text) {
        return title_case(text, ABBREVIATION_LENGTH, true);
    }
    text.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_shouting_and_whispering_inputs() {
        assert_eq!(
            normalize_input_case("1600 PENNSYLVANIA AVE NW, WASHINGTON DC 20500"),
            "1600 Pennsylvania Ave NW, Washington DC 20500"
        );
        assert_eq!(
            normalize_input_case("1600 pennsylvania ave nw, washington dc 20500"),
            "1600 Pennsylvania Ave NW, Washington DC 20500"
        );
        assert_eq!(
            normalize_input_case("RUE DU FAUBOURG SAINT-HONORÉ, 75008 PARIS"),
            "Rue DU Faubourg Saint-Honoré, 75008 Paris"
        );
        // Mixed-case passes through untouched.
        assert_eq!(
            normalize_input_case("10 Downing St, London SW1A 2AA"),
            "10 Downing St, London SW1A 2AA"
        );
        // Accented lowercase passes through untouched (non-ASCII disqualifies all-lower).
        assert_eq!(
            normalize_input_case("rue du faubourg saint-honoré, 75008 paris"),
            "rue du faubourg saint-honoré, 75008 paris"
        );
        // Non-Latin passes through untouched.
        assert_eq!(
            normalize_input_case("〒100-0005 東京都千代田区丸の内1-9-1"),
            "〒100-0005 東京都千代田区丸の内1-9-1"
        );
        // Contractions after apostrophe stay lowercase.
        assert_eq!(
            normalize_input_case("MCDONALD'S, 123 O'BRIEN ST"),
            "Mcdonald's, 123 O'Brien ST"
        );
    }

    #[test]
    fn detects_latin_script_text() {
        assert!(is_latin_script_text("1600 Pennsylvania Ave"));
        assert!(is_latin_script_text("München"));
        assert!(!is_latin_script_text("12345"));
        assert!(!is_latin_script_text("東京都千代田区"));
        assert!(!is_latin_script_text("Tokyo 東京"));
    }
}
