// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Structured address components, span assembly, boundary trimming, and flat projection.
//!
//! Mirrors `emitSpans` and `trimBoundary` (`packages/core/lib/decoder/build-tree.ts`),
//! `slotNodes` (`packages/core/lib/decoder/tree/walk.ts`), and `decodeAsJSON`
//! (`packages/core/lib/decoder/serialize/json.ts`).

use std::collections::BTreeMap;
use std::fmt;
use std::str::FromStr;

use mtf_channels::byte_units::is_combining_mark;
use serde::{Deserialize, Serialize};

/// Canonical address component tags matching `COMPONENT_TAGS` in `@mailwoman/codex/component`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ComponentTag {
    Country,
    Region,
    Locality,
    DependentLocality,
    Postcode,
    Subregion,
    HouseNumber,
    Street,
    StreetPrefix,
    StreetPrefixParticle,
    StreetSuffix,
    IntersectionA,
    IntersectionB,
    Unit,
    Venue,
    Attention,
    PoBox,
    Cedex,
    Prefecture,
    Municipality,
    District,
    Block,
    SubBlock,
    BuildingNumber,
    BuildingName,
    LocalityUnit,
}

impl ComponentTag {
    /// Returns the canonical snake_case tag string.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Country => "country",
            Self::Region => "region",
            Self::Locality => "locality",
            Self::DependentLocality => "dependent_locality",
            Self::Postcode => "postcode",
            Self::Subregion => "subregion",
            Self::HouseNumber => "house_number",
            Self::Street => "street",
            Self::StreetPrefix => "street_prefix",
            Self::StreetPrefixParticle => "street_prefix_particle",
            Self::StreetSuffix => "street_suffix",
            Self::IntersectionA => "intersection_a",
            Self::IntersectionB => "intersection_b",
            Self::Unit => "unit",
            Self::Venue => "venue",
            Self::Attention => "attention",
            Self::PoBox => "po_box",
            Self::Cedex => "cedex",
            Self::Prefecture => "prefecture",
            Self::Municipality => "municipality",
            Self::District => "district",
            Self::Block => "block",
            Self::SubBlock => "sub_block",
            Self::BuildingNumber => "building_number",
            Self::BuildingName => "building_name",
            Self::LocalityUnit => "locality_unit",
        }
    }

    /// Reports whether this tag is an administrative or postal hierarchy rung
    /// (`ADMIN_HIERARCHY_TAGS` in `@mailwoman/codex/component`).
    pub const fn is_admin_hierarchy(self) -> bool {
        matches!(
            self,
            Self::Country
                | Self::Region
                | Self::Subregion
                | Self::Prefecture
                | Self::District
                | Self::Municipality
                | Self::Locality
                | Self::DependentLocality
                | Self::Postcode
                | Self::Block
                | Self::SubBlock
                | Self::LocalityUnit
        )
    }
}

impl fmt::Display for ComponentTag {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for ComponentTag {
    type Err = String;

    fn from_str(s: &str) -> std::result::Result<Self, Self::Err> {
        match s {
            "country" => Ok(Self::Country),
            "region" => Ok(Self::Region),
            "locality" => Ok(Self::Locality),
            "dependent_locality" => Ok(Self::DependentLocality),
            "postcode" => Ok(Self::Postcode),
            "subregion" => Ok(Self::Subregion),
            "house_number" => Ok(Self::HouseNumber),
            "street" => Ok(Self::Street),
            "street_prefix" => Ok(Self::StreetPrefix),
            "street_prefix_particle" => Ok(Self::StreetPrefixParticle),
            "street_suffix" => Ok(Self::StreetSuffix),
            "intersection_a" => Ok(Self::IntersectionA),
            "intersection_b" => Ok(Self::IntersectionB),
            "unit" => Ok(Self::Unit),
            "venue" => Ok(Self::Venue),
            "attention" => Ok(Self::Attention),
            "po_box" => Ok(Self::PoBox),
            "cedex" => Ok(Self::Cedex),
            "prefecture" => Ok(Self::Prefecture),
            "municipality" => Ok(Self::Municipality),
            "district" => Ok(Self::District),
            "block" => Ok(Self::Block),
            "sub_block" => Ok(Self::SubBlock),
            "building_number" => Ok(Self::BuildingNumber),
            "building_name" => Ok(Self::BuildingName),
            "locality_unit" => Ok(Self::LocalityUnit),
            other => Err(format!("unknown component tag {other:?}")),
        }
    }
}

/// One decoded byte-stem unit with its predicted BIO label and softmax probability.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TokenTag {
    /// Slice of `normalized_text` covered by this unit.
    pub text: String,
    /// Predicted BIO label (for example, `"B-house_number"`, `"I-street"`, `"O"`).
    pub label: String,
    /// Inclusive UTF-8 byte offset into `normalized_text`.
    pub start: usize,
    /// Exclusive UTF-8 byte offset into `normalized_text`.
    pub end: usize,
    /// Inclusive Unicode scalar offset into `normalized_text`.
    pub char_start: usize,
    /// Exclusive Unicode scalar offset into `normalized_text`.
    pub char_end: usize,
    /// Softmax probability of `label` from the raw emission logits.
    pub confidence: f64,
}

/// One assembled, boundary-trimmed component span.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ComponentSpan {
    pub tag: ComponentTag,
    pub value: String,
    /// Inclusive UTF-8 byte offset into `normalized_text`.
    pub start: usize,
    /// Exclusive UTF-8 byte offset into `normalized_text`.
    pub end: usize,
    /// Inclusive Unicode scalar offset into `normalized_text`.
    pub char_start: usize,
    /// Exclusive Unicode scalar offset into `normalized_text`.
    pub char_end: usize,
    /// Mean token softmax probability across the span's pieces.
    pub confidence: f64,
}

/// Flat libpostal-style map of parsed address components (one value per tag, matching `decodeAsJSON`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedComponents {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub house_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub street_prefix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub street_prefix_particle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub street: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub street_suffix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub po_box: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub intersection_a: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub intersection_b: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub venue: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attention: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dependent_locality: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locality: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subregion: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub postcode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cedex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prefecture: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub municipality: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub district: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub_block: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub building_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub building_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locality_unit: Option<String>,
}

impl ParsedComponents {
    /// Looks up one component value by [`ComponentTag`].
    pub fn get(&self, tag: ComponentTag) -> Option<&str> {
        match tag {
            ComponentTag::HouseNumber => self.house_number.as_deref(),
            ComponentTag::StreetPrefix => self.street_prefix.as_deref(),
            ComponentTag::StreetPrefixParticle => self.street_prefix_particle.as_deref(),
            ComponentTag::Street => self.street.as_deref(),
            ComponentTag::StreetSuffix => self.street_suffix.as_deref(),
            ComponentTag::Unit => self.unit.as_deref(),
            ComponentTag::PoBox => self.po_box.as_deref(),
            ComponentTag::IntersectionA => self.intersection_a.as_deref(),
            ComponentTag::IntersectionB => self.intersection_b.as_deref(),
            ComponentTag::Venue => self.venue.as_deref(),
            ComponentTag::Attention => self.attention.as_deref(),
            ComponentTag::DependentLocality => self.dependent_locality.as_deref(),
            ComponentTag::Locality => self.locality.as_deref(),
            ComponentTag::Subregion => self.subregion.as_deref(),
            ComponentTag::Region => self.region.as_deref(),
            ComponentTag::Postcode => self.postcode.as_deref(),
            ComponentTag::Cedex => self.cedex.as_deref(),
            ComponentTag::Country => self.country.as_deref(),
            ComponentTag::Prefecture => self.prefecture.as_deref(),
            ComponentTag::Municipality => self.municipality.as_deref(),
            ComponentTag::District => self.district.as_deref(),
            ComponentTag::Block => self.block.as_deref(),
            ComponentTag::SubBlock => self.sub_block.as_deref(),
            ComponentTag::BuildingNumber => self.building_number.as_deref(),
            ComponentTag::BuildingName => self.building_name.as_deref(),
            ComponentTag::LocalityUnit => self.locality_unit.as_deref(),
        }
    }

    fn set_if_absent(&mut self, tag: ComponentTag, value: String) {
        let slot = match tag {
            ComponentTag::HouseNumber => &mut self.house_number,
            ComponentTag::StreetPrefix => &mut self.street_prefix,
            ComponentTag::StreetPrefixParticle => &mut self.street_prefix_particle,
            ComponentTag::Street => &mut self.street,
            ComponentTag::StreetSuffix => &mut self.street_suffix,
            ComponentTag::Unit => &mut self.unit,
            ComponentTag::PoBox => &mut self.po_box,
            ComponentTag::IntersectionA => &mut self.intersection_a,
            ComponentTag::IntersectionB => &mut self.intersection_b,
            ComponentTag::Venue => &mut self.venue,
            ComponentTag::Attention => &mut self.attention,
            ComponentTag::DependentLocality => &mut self.dependent_locality,
            ComponentTag::Locality => &mut self.locality,
            ComponentTag::Subregion => &mut self.subregion,
            ComponentTag::Region => &mut self.region,
            ComponentTag::Postcode => &mut self.postcode,
            ComponentTag::Cedex => &mut self.cedex,
            ComponentTag::Country => &mut self.country,
            ComponentTag::Prefecture => &mut self.prefecture,
            ComponentTag::Municipality => &mut self.municipality,
            ComponentTag::District => &mut self.district,
            ComponentTag::Block => &mut self.block,
            ComponentTag::SubBlock => &mut self.sub_block,
            ComponentTag::BuildingNumber => &mut self.building_number,
            ComponentTag::BuildingName => &mut self.building_name,
            ComponentTag::LocalityUnit => &mut self.locality_unit,
        };
        if slot.is_none() {
            *slot = Some(value);
        }
    }

    /// Projects present fields into an ordered `BTreeMap<ComponentTag, String>`.
    pub fn to_map(&self) -> BTreeMap<ComponentTag, String> {
        let all = [
            ComponentTag::Country,
            ComponentTag::Region,
            ComponentTag::Locality,
            ComponentTag::DependentLocality,
            ComponentTag::Postcode,
            ComponentTag::Subregion,
            ComponentTag::HouseNumber,
            ComponentTag::Street,
            ComponentTag::StreetPrefix,
            ComponentTag::StreetPrefixParticle,
            ComponentTag::StreetSuffix,
            ComponentTag::IntersectionA,
            ComponentTag::IntersectionB,
            ComponentTag::Unit,
            ComponentTag::Venue,
            ComponentTag::Attention,
            ComponentTag::PoBox,
            ComponentTag::Cedex,
            ComponentTag::Prefecture,
            ComponentTag::Municipality,
            ComponentTag::District,
            ComponentTag::Block,
            ComponentTag::SubBlock,
            ComponentTag::BuildingNumber,
            ComponentTag::BuildingName,
            ComponentTag::LocalityUnit,
        ];
        let mut out = BTreeMap::new();
        for tag in all {
            if let Some(val) = self.get(tag) {
                out.insert(tag, val.to_string());
            }
        }
        out
    }
}

/// Unicode General Category `Me` (Enclosing_Mark) inclusive scalar ranges.
const ENCLOSING_MARKS: &[(u32, u32)] = &[
    (0x0488, 0x0489),
    (0x1ABE, 0x1ABE),
    (0x20DD, 0x20E0),
    (0x20E2, 0x20E4),
    (0xA670, 0xA672),
];

fn is_enclosing_mark(c: char) -> bool {
    let code = c as u32;
    ENCLOSING_MARKS.iter().any(|&(s, e)| code >= s && code <= e)
}

/// Matches `/[\p{L}\p{M}\p{N}]/u` from `trimBoundary` in `packages/core/lib/decoder/build-tree.ts`.
fn is_word_char(c: char) -> bool {
    c.is_alphabetic() || c.is_numeric() || is_combining_mark(c) || is_enclosing_mark(c)
}

fn closer_opener(c: char) -> Option<char> {
    match c {
        ')' => Some('('),
        ']' => Some('['),
        '"' => Some('"'),
        '\u{201D}' => Some('\u{201C}'),
        '\u{00BB}' => Some('\u{00AB}'),
        _ => None,
    }
}

fn is_apostrophe(c: char) -> bool {
    matches!(c, '\'' | '\u{2019}')
}

/// JavaScript `\s` whitespace predicate (`trimBoundary` / `emitSpans`).
fn is_js_space(c: char) -> bool {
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

/// Trims leading and trailing non-word punctuation from `[start, end)` in Unicode scalar indices,
/// preserving abbreviation periods (`St.`, `Ave.`), matched brackets/quotes (`Lübben (Spreewald)`),
/// and possessive apostrophes (`Bojangles'`).
fn trim_boundary(chars: &[char], start: usize, end: usize) -> (usize, usize) {
    let mut s = start;
    let mut e = end;

    while s < e && !is_word_char(chars[s]) {
        if chars[s] == '.' && s + 1 < e && is_word_char(chars[s + 1]) {
            break;
        }
        s += 1;
    }

    while e > s && !is_word_char(chars[e - 1]) {
        let last = chars[e - 1];
        if last == '.' && e >= s + 2 && is_word_char(chars[e - 2]) {
            break;
        }
        if let Some(opener) = closer_opener(last) {
            if chars[s..e - 1].contains(&opener) {
                break;
            }
        }
        if is_apostrophe(last)
            && e >= s + 2
            && is_word_char(chars[e - 2])
            && (s == 0 || chars[s - 1] != last)
        {
            break;
        }
        e -= 1;
    }

    (s, e)
}

struct OpenSpan {
    tag: ComponentTag,
    char_start: usize,
    char_end: usize,
    confidences: Vec<f64>,
}

fn parse_bio(label: &str) -> (char, Option<ComponentTag>) {
    if label == "O" {
        return ('O', None);
    }
    if let Some(rest) = label.strip_prefix("B-") {
        return ('B', ComponentTag::from_str(rest).ok());
    }
    if let Some(rest) = label.strip_prefix("I-") {
        return ('I', ComponentTag::from_str(rest).ok());
    }
    ('O', None)
}

/// Assembles and trims BIO spans from `tokens` over `normalized_text`, matching `emitSpans`
/// in `packages/core/lib/decoder/build-tree.ts`.
pub fn emit_spans(normalized_text: &str, tokens: &[TokenTag]) -> Vec<ComponentSpan> {
    let chars: Vec<char> = normalized_text.chars().collect();
    let mut char_to_byte: Vec<usize> = Vec::with_capacity(chars.len() + 1);
    for (byte_idx, _) in normalized_text.char_indices() {
        char_to_byte.push(byte_idx);
    }
    char_to_byte.push(normalized_text.len());

    let mut out = Vec::new();
    let mut open: Option<OpenSpan> = None;

    let flush = |open: &mut Option<OpenSpan>, out: &mut Vec<ComponentSpan>| {
        let Some(span) = open.take() else {
            return;
        };
        let (cs, ce) = trim_boundary(&chars, span.char_start, span.char_end);
        if cs >= ce {
            return;
        }
        let start = char_to_byte[cs];
        let end = char_to_byte[ce];
        let value = normalized_text[start..end].to_string();
        let confidence = span.confidences.iter().sum::<f64>() / span.confidences.len() as f64;
        out.push(ComponentSpan {
            tag: span.tag,
            value,
            start,
            end,
            char_start: cs,
            char_end: ce,
            confidence,
        });
    };

    for tok in tokens {
        let (prefix, maybe_tag) = parse_bio(&tok.label);
        if prefix == 'O' || maybe_tag.is_none() {
            if open.is_some()
                && chars[tok.char_start..tok.char_end]
                    .iter()
                    .all(|&c| is_js_space(c))
            {
                continue;
            }
            flush(&mut open, &mut out);
            continue;
        }
        let tag = maybe_tag.unwrap();

        let should_open_or_merge = match &open {
            None => true,
            Some(cur) => prefix == 'B' || cur.tag != tag,
        };

        if should_open_or_merge {
            let merge_spurious_b = match &open {
                Some(cur) if prefix == 'B' && cur.tag == tag && cur.char_end <= tok.char_start => {
                    chars[cur.char_end..tok.char_start]
                        .iter()
                        .all(|&c| is_js_space(c))
                }
                _ => false,
            };
            if merge_spurious_b {
                let cur = open.as_mut().unwrap();
                cur.char_end = tok.char_end;
                cur.confidences.push(tok.confidence);
                continue;
            }
            flush(&mut open, &mut out);
            open = Some(OpenSpan {
                tag,
                char_start: tok.char_start,
                char_end: tok.char_end,
                confidences: vec![tok.confidence],
            });
            continue;
        }

        let cur = open.as_mut().unwrap();
        cur.char_end = tok.char_end;
        cur.confidences.push(tok.confidence);
    }

    flush(&mut open, &mut out);
    out
}

/// Projects `spans` into a flat [`ParsedComponents`] map using the exact `slotNodes` precedence
/// from `packages/core/lib/decoder/tree/walk.ts`:
/// - admin hierarchy tags keep document order (first occurrence wins);
/// - non-hierarchy tags rank by descending confidence, breaking ties by document order.
pub fn project_flat_components(spans: &[ComponentSpan]) -> ParsedComponents {
    let mut indices: Vec<usize> = (0..spans.len()).collect();
    // Rust's `sort_by` is stable, matching JS `toSorted`.
    indices.sort_by(|&a, &b| {
        let sa = &spans[a];
        let sb = &spans[b];
        let ah = sa.tag.is_admin_hierarchy();
        let bh = sb.tag.is_admin_hierarchy();
        if ah != bh {
            return bh.cmp(&ah);
        }
        if ah {
            return std::cmp::Ordering::Equal;
        }
        sb.confidence
            .partial_cmp(&sa.confidence)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let mut out = ParsedComponents::default();
    for idx in indices {
        let span = &spans[idx];
        out.set_if_absent(span.tag, span.value.clone());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_punctuation_while_preserving_abbreviations_and_brackets() {
        let raw = "123 Main St., Lübben (Spreewald),";
        let tokens = vec![
            TokenTag {
                text: "123".into(),
                label: "B-house_number".into(),
                start: 0,
                end: 3,
                char_start: 0,
                char_end: 3,
                confidence: 0.99,
            },
            TokenTag {
                text: "Main".into(),
                label: "B-street".into(),
                start: 4,
                end: 8,
                char_start: 4,
                char_end: 8,
                confidence: 0.95,
            },
            TokenTag {
                text: "St".into(),
                label: "B-street_suffix".into(),
                start: 9,
                end: 11,
                char_start: 9,
                char_end: 11,
                confidence: 0.97,
            },
            TokenTag {
                text: ".".into(),
                label: "I-street_suffix".into(),
                start: 11,
                end: 12,
                char_start: 11,
                char_end: 12,
                confidence: 0.91,
            },
            TokenTag {
                text: ",".into(),
                label: "O".into(),
                start: 12,
                end: 13,
                char_start: 12,
                char_end: 13,
                confidence: 0.99,
            },
            TokenTag {
                text: "Lübben".into(),
                label: "B-locality".into(),
                start: 14,
                end: 21,
                char_start: 14,
                char_end: 20,
                confidence: 0.96,
            },
            TokenTag {
                text: "(".into(),
                label: "I-locality".into(),
                start: 22,
                end: 23,
                char_start: 21,
                char_end: 22,
                confidence: 0.92,
            },
            TokenTag {
                text: "Spreewald".into(),
                label: "I-locality".into(),
                start: 23,
                end: 32,
                char_start: 22,
                char_end: 31,
                confidence: 0.95,
            },
            TokenTag {
                text: ")".into(),
                label: "I-locality".into(),
                start: 32,
                end: 33,
                char_start: 31,
                char_end: 32,
                confidence: 0.93,
            },
            TokenTag {
                text: ",".into(),
                label: "I-locality".into(),
                start: 33,
                end: 34,
                char_start: 32,
                char_end: 33,
                confidence: 0.50,
            },
        ];
        let spans = emit_spans(raw, &tokens);
        assert_eq!(spans.len(), 4);
        assert_eq!(spans[0].value, "123");
        assert_eq!(spans[1].value, "Main");
        assert_eq!(spans[2].value, "St.");
        assert_eq!(spans[3].value, "Lübben (Spreewald)");
        let flat = project_flat_components(&spans);
        assert_eq!(flat.street_suffix.as_deref(), Some("St."));
        assert_eq!(flat.locality.as_deref(), Some("Lübben (Spreewald)"));
    }
}
