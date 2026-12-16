// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Model-card parsing (`model-card.json`), address-system locale hints, and outcome hints.
//!
//! Mirrors `packages/neural/lib/weights/channels.ts`, `packages/neural/lib/labels/address-system.ts`,
//! and `packages/neural/lib/outcome/table.ts`.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{Error, Result};
use crate::normalize::is_latin_script_text;
use crate::viterbi::softmax_f64;

/// Index-pinned locale-head and postcode-anchor country order (`packages/neural/lib/labels.ts`).
pub const LOCALE_COUNTRIES: [&str; 9] = ["US", "FR", "DE", "CA", "GB", "JP", "ES", "IT", "NL"];

/// Default `locale_hint` value when a model has no `address_systems` table (`NO_LOCALE_HINT` in `feeds.ts`).
pub const NO_LOCALE_HINT: i32 = -1;

/// Default `outcome_hint` value when no outcome hint is given (`NO_OUTCOME_HINT` in `outcome/table.ts`).
pub const NO_OUTCOME_HINT: i32 = -1;

/// Minimum softmax probability required to report `locale_country` (`confidentLocaleCountry`).
pub const LOCALE_CONFIDENCE_THRESHOLD: f64 = 0.8;

/// Address-system lookup table parsed from `model-card.json`'s `address_systems` block.
#[derive(Debug, Clone)]
pub struct AddressSystemTable {
    pub count: Option<usize>,
    pub no_hint: i32,
    pub members: HashMap<String, i32>,
}

impl AddressSystemTable {
    /// Resolves a caller country or BCP-47 locale tag (`"US"`, `"en-US"`, `"ja-JP"`) to a
    /// `locale_hint` id, matching `localeHintID` in `packages/neural/lib/labels/address-system.ts`.
    pub fn locale_hint_id(&self, locale: Option<&str>, text: &str) -> i32 {
        let Some(country) = extract_country_code(locale) else {
            return self.no_hint;
        };
        if is_latin_script_text(text) {
            let latin_key = format!("{country}/latin");
            if let Some(&id) = self.members.get(&latin_key) {
                // Matches JS `if (latin) return latin` (all `*/latin` entries are non-zero).
                if id != 0 {
                    return id;
                }
            }
        }
        let local_key = format!("{country}/local");
        self.members
            .get(&local_key)
            .copied()
            .unwrap_or(self.no_hint)
    }
}

/// Extracts an uppercased ISO 3166-1 alpha-2 country code from `"US"`, `"us"`, `"en-US"`, `"en_GB"`, etc.
pub fn extract_country_code(locale: Option<&str>) -> Option<String> {
    let raw = locale?.trim();
    if raw.is_empty() {
        return None;
    }
    // Exact two-letter ISO 3166-1 alpha-2 country code.
    if raw.len() == 2 && raw.bytes().all(|b| b.is_ascii_alphabetic()) {
        return Some(raw.to_ascii_uppercase());
    }
    // BCP-47 / POSIX locale such as `en-US`, `fr_FR`, `zh-Hans-TW`: pick the last 2-letter region subtag
    // after the primary language subtag.
    let mut parts = raw.split(['-', '_']);
    let _lang = parts.next()?;
    for subtag in parts {
        if subtag.len() == 2 && subtag.bytes().all(|b| b.is_ascii_alphabetic()) {
            return Some(subtag.to_ascii_uppercase());
        }
    }
    None
}

/// Outcome hint lookup mode declared by `outcomes.hint_mode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutcomeHintMode {
    Parent,
    Exact,
}

/// Outcome head metadata parsed from `model-card.json`'s `outcomes` block.
#[derive(Debug, Clone)]
pub struct OutcomeTable {
    pub hint_classes: Vec<String>,
    pub head_classes: Vec<String>,
    pub hint_mode: Option<OutcomeHintMode>,
    pub temperature: f64,
}

impl OutcomeTable {
    /// Maps an outcome hint string (e.g. `"address"`, `"natural.mountain"`) to an embedding row id,
    /// matching `outcomeHintID` in `packages/neural/lib/outcome/table.ts`.
    pub fn outcome_hint_id(&self, outcome: Option<&str>) -> i32 {
        let Some(outcome) = outcome.filter(|s| !s.is_empty()) else {
            return NO_OUTCOME_HINT;
        };
        let parent_key = outcome.split('.').next().unwrap_or(outcome);
        let use_parent = matches!(self.hint_mode, Some(OutcomeHintMode::Parent))
            || (self.hint_mode.is_none() && self.hint_classes.len() == self.head_classes.len());

        if use_parent {
            if let Some(idx) = self.head_classes.iter().position(|c| c == parent_key) {
                return idx as i32;
            }
            return self
                .hint_classes
                .iter()
                .position(|c| c == parent_key)
                .map_or(NO_OUTCOME_HINT, |i| i as i32);
        }

        if let Some(idx) = self.hint_classes.iter().position(|c| c == outcome) {
            return idx as i32;
        }
        if !outcome.contains('.') {
            return NO_OUTCOME_HINT;
        }
        self.hint_classes
            .iter()
            .position(|c| c == parent_key)
            .map_or(NO_OUTCOME_HINT, |i| i as i32)
    }

    /// Computes the outcome head's calibrated probability distribution.
    pub fn distribution(&self, logits: &[f32]) -> Result<Vec<OutcomeProbability>> {
        if logits.len() != self.head_classes.len() {
            return Err(Error::Inference(format!(
                "outcome_logits width {} does not match outcomes.head_classes length {}",
                logits.len(),
                self.head_classes.len()
            )));
        }
        let scaled: Vec<f32> = if (self.temperature - 1.0).abs() < f64::EPSILON {
            logits.to_vec()
        } else {
            logits
                .iter()
                .map(|&v| (f64::from(v) / self.temperature) as f32)
                .collect()
        };
        let probs = softmax_f64(&scaled);
        Ok(self
            .head_classes
            .iter()
            .zip(probs)
            .map(|(outcome, probability)| OutcomeProbability {
                outcome: outcome.clone(),
                probability,
            })
            .collect())
    }
}

/// One outcome class probability emitted by the model's outcome head.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OutcomeProbability {
    pub outcome: String,
    pub probability: f64,
}

/// Confident country prediction from the model's locale head.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocaleCountry {
    pub country: String,
    pub confidence: f64,
}

/// Returns the locale head's argmax country when its softmax probability is `>= 0.8`.
pub fn confident_locale_country(locale_logits: Option<&[f32]>) -> Option<LocaleCountry> {
    let logits = locale_logits?;
    if logits.len() != LOCALE_COUNTRIES.len() {
        return None;
    }
    let probs = softmax_f64(logits);
    let mut best = 0usize;
    for i in 1..probs.len() {
        if probs[i] > probs[best] {
            best = i;
        }
    }
    let confidence = probs[best];
    if confidence < LOCALE_CONFIDENCE_THRESHOLD {
        return None;
    }
    Some(LocaleCountry {
        country: LOCALE_COUNTRIES[best].to_string(),
        confidence,
    })
}

/// Required channel flags and declared filenames parsed from `model-card.json`.
#[derive(Debug, Clone, Default)]
pub struct RequiredChannels {
    pub anchor_required: bool,
    pub anchor_span_mode: String,
    pub gazetteer_required: bool,
    pub country_required: bool,
    pub suppress_gazetteer_near_postcode: bool,
    pub street_type_required: bool,
    pub street_type_lexicon: Option<String>,
    pub locality_surface_required: bool,
    pub locality_surface_lexicon: Option<String>,
    pub input_mode_suppression: Option<bool>,
    pub code_unit_required: bool,
    pub route_required: bool,
    pub outcome_hint_required: bool,
}

/// Declared filenames under `model-card.json`'s `files` block.
#[derive(Debug, Clone, Default)]
pub struct DeclaredFiles {
    pub crf_transitions: Option<String>,
    pub street_type_lexicon: Option<String>,
    pub locality_surface_lexicon: Option<String>,
    pub postcode_anchor: Option<String>,
    pub anchor_lookup: Option<String>,
}

/// Parsed subset of `model-card.json` needed by `mailwoman-parse`.
#[derive(Debug, Clone)]
pub struct ModelCard {
    pub name: Option<String>,
    pub version: Option<String>,
    pub encoder: Option<String>,
    pub byte_window: usize,
    pub max_length: usize,
    pub labels: Vec<String>,
    pub address_systems: Option<AddressSystemTable>,
    pub outcomes: Option<OutcomeTable>,
    pub requires: RequiredChannels,
    pub files: DeclaredFiles,
}

fn opt_string(obj: &serde_json::Map<String, Value>, key: &str) -> Option<String> {
    obj.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && !s.starts_with('$'))
        .map(String::from)
}

impl ModelCard {
    /// Parses a `model-card.json` document.
    pub fn from_json(text: &str, source: &str) -> Result<Self> {
        let doc: Value =
            serde_json::from_str(text).map_err(|e| Error::ModelCard(format!("{source}: {e}")))?;
        let obj = doc
            .as_object()
            .ok_or_else(|| Error::ModelCard(format!("{source}: root must be a JSON object")))?;

        let name = opt_string(obj, "name");
        let version = opt_string(obj, "version");
        let encoder = obj.get("encoder").and_then(|v| {
            v.as_str()
                .map(String::from)
                .or_else(|| v.get("kind").and_then(Value::as_str).map(String::from))
        });
        let byte_window = obj
            .get("byte_window")
            .and_then(Value::as_u64)
            .or_else(|| {
                obj.get("architecture")
                    .and_then(|a| a.get("byte_window"))
                    .and_then(Value::as_u64)
            })
            .unwrap_or(mtf_channels::DEFAULT_BYTE_WINDOW as u64) as usize;
        let max_length = obj
            .get("max_length")
            .and_then(Value::as_u64)
            .or_else(|| {
                obj.get("architecture")
                    .and_then(|a| a.get("max_position_embeddings"))
                    .and_then(Value::as_u64)
            })
            .unwrap_or(128) as usize;

        let labels = match obj.get("labels").and_then(Value::as_array) {
            Some(arr) if !arr.is_empty() => arr
                .iter()
                .map(|v| {
                    v.as_str().map(String::from).ok_or_else(|| {
                        Error::ModelCard(format!("{source}: non-string entry in labels"))
                    })
                })
                .collect::<Result<Vec<_>>>()?,
            _ => {
                return Err(Error::ModelCard(format!(
                    "{source}: missing non-empty `labels` array"
                )))
            }
        };

        let address_systems = match obj.get("address_systems") {
            None | Some(Value::Null) => None,
            Some(val) => {
                let tbl = val.as_object().ok_or_else(|| {
                    Error::ModelCard(format!("{source}: address_systems must be an object"))
                })?;
                let no_hint = tbl.get("no_hint").and_then(Value::as_i64).ok_or_else(|| {
                    Error::ModelCard(format!(
                        "{source}: address_systems.no_hint must be an integer"
                    ))
                })? as i32;
                let count = tbl.get("count").and_then(Value::as_u64).map(|c| c as usize);
                let members_obj =
                    tbl.get("members")
                        .and_then(Value::as_object)
                        .ok_or_else(|| {
                            Error::ModelCard(format!(
                                "{source}: address_systems.members must be an object"
                            ))
                        })?;
                let mut members = HashMap::with_capacity(members_obj.len());
                for (k, v) in members_obj {
                    let id = v.as_i64().ok_or_else(|| {
                        Error::ModelCard(format!(
                            "{source}: address_systems.members[{k:?}] must be an integer"
                        ))
                    })? as i32;
                    members.insert(k.clone(), id);
                }
                Some(AddressSystemTable {
                    count,
                    no_hint,
                    members,
                })
            }
        };

        let outcomes = match obj.get("outcomes") {
            None | Some(Value::Null) => None,
            Some(val) => {
                let blk = val.as_object().ok_or_else(|| {
                    Error::ModelCard(format!("{source}: outcomes must be an object"))
                })?;
                let read_str_array = |field: &str| -> Result<Vec<String>> {
                    let arr = blk.get(field).and_then(Value::as_array).ok_or_else(|| {
                        Error::ModelCard(format!("{source}: outcomes.{field} must be an array"))
                    })?;
                    arr.iter()
                        .map(|v| {
                            v.as_str().map(String::from).ok_or_else(|| {
                                Error::ModelCard(format!(
                                    "{source}: outcomes.{field} must contain strings"
                                ))
                            })
                        })
                        .collect()
                };
                let hint_classes = read_str_array("hint_classes")?;
                let head_classes = read_str_array("head_classes")?;
                let hint_mode = match blk.get("hint_mode") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(s)) if s == "parent" => Some(OutcomeHintMode::Parent),
                    Some(Value::String(s)) if s == "exact" => Some(OutcomeHintMode::Exact),
                    Some(other) => {
                        return Err(Error::ModelCard(format!(
                            "{source}: unsupported outcomes.hint_mode {other}"
                        )))
                    }
                };
                let temperature = match blk.get("temperature") {
                    None | Some(Value::Null) => 1.0,
                    Some(v) => {
                        let t = v.as_f64().ok_or_else(|| {
                            Error::ModelCard(format!(
                                "{source}: outcomes.temperature must be a number"
                            ))
                        })?;
                        if !t.is_finite() || t <= 0.0 {
                            return Err(Error::ModelCard(format!(
                                "{source}: outcomes.temperature must be positive finite"
                            )));
                        }
                        t
                    }
                };
                Some(OutcomeTable {
                    hint_classes,
                    head_classes,
                    hint_mode,
                    temperature,
                })
            }
        };

        let mut requires = RequiredChannels {
            anchor_span_mode: "postal".to_string(),
            ..Default::default()
        };
        if let Some(req) = obj.get("requires").and_then(Value::as_object) {
            let flag = |key: &str| -> bool {
                req.get(key)
                    .and_then(|v| v.get("required"))
                    .and_then(Value::as_bool)
                    .unwrap_or(false)
            };
            requires.anchor_required = flag("anchor");
            if let Some(mode) = req
                .get("anchor")
                .and_then(|v| v.get("span_mode"))
                .and_then(Value::as_str)
            {
                requires.anchor_span_mode = mode.to_string();
            }
            requires.gazetteer_required = flag("gazetteer");
            requires.country_required = flag("country");
            requires.suppress_gazetteer_near_postcode = req
                .get("suppress_gazetteer_near_postcode")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            requires.street_type_required = flag("street_type");
            requires.street_type_lexicon = req
                .get("street_type")
                .and_then(|v| v.get("lexicon"))
                .and_then(Value::as_str)
                .map(String::from);
            requires.locality_surface_required = flag("locality_surface");
            requires.locality_surface_lexicon = req
                .get("locality_surface")
                .and_then(|v| v.get("lexicon"))
                .and_then(Value::as_str)
                .map(String::from);
            requires.input_mode_suppression =
                req.get("input_mode_suppression").and_then(Value::as_bool);
            requires.code_unit_required = flag("code_unit");
            requires.route_required = flag("route");
            requires.outcome_hint_required = flag("outcome_hint");
        }

        let mut files = DeclaredFiles::default();
        if let Some(f) = obj.get("files").and_then(Value::as_object) {
            files.crf_transitions = opt_string(f, "crf_transitions");
            files.street_type_lexicon = opt_string(f, "street_type_lexicon");
            files.locality_surface_lexicon = opt_string(f, "locality_surface_lexicon");
            files.postcode_anchor = opt_string(f, "postcode_anchor");
            files.anchor_lookup = opt_string(f, "anchor_lookup");
        }

        Ok(Self {
            name,
            version,
            encoder,
            byte_window,
            max_length,
            labels,
            address_systems,
            outcomes,
            requires,
            files,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_country_codes_from_iso2_and_bcp47() {
        assert_eq!(extract_country_code(None), None);
        assert_eq!(extract_country_code(Some("")), None);
        assert_eq!(extract_country_code(Some("us")), Some("US".into()));
        assert_eq!(extract_country_code(Some("en-US")), Some("US".into()));
        assert_eq!(extract_country_code(Some("fr_FR")), Some("FR".into()));
        assert_eq!(extract_country_code(Some("zh-Hans-TW")), Some("TW".into()));
    }
}
