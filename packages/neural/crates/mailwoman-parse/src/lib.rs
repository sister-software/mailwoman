// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Pure-Rust neural postal-address parser (`mailwoman-parse`).
//!
//! Executes Mailwoman's unified `v9.4.0` byte-stem neural pipeline with zero Node.js dependency:
//! - Case normalization (`normalize_input_case`)
//! - Deterministic Unicode byte-stem segmentation (`mtf-channels`)
//! - All 7 soft-feed evidence channels (`anchor`, `gazetteer` with near-postcode suppression,
//!   `country`, `street_type`, `locality_surface`, `code_unit`, and `route`)
//! - `locale_hint` and `outcome_hint` conditioning
//! - Packed `MWN1` dynamic-int8 transformer inference (`neural-infer`)
//! - Learned `crf-transitions.json` BIO Viterbi decoding
//! - Structured `ComponentTag` span assembly and flat component projection.
//!
//! Model weights (`model.mwn1`) and runtime lexicons are loaded from an explicit filesystem
//! directory via [`Parser::from_dir`] or from `MAILWOMAN_DATA_ROOT` via [`Parser::from_data_root`].

pub mod anchor;
pub mod artifacts;
pub mod error;
pub mod lexicon;
pub mod model_card;
pub mod normalize;
pub mod parser;
pub mod spans;
pub mod viterbi;

pub use artifacts::{
    ModelArtifacts, DEFAULT_WEIGHTS_LOCALE, ENV_DATA_ROOT, ENV_WEIGHTS_OVERLAY_ROOT,
};
pub use error::{Error, Result};
pub use model_card::{LocaleCountry, ModelCard, OutcomeProbability, LOCALE_COUNTRIES};
pub use normalize::{
    is_all_caps_input, is_all_lower_input, is_latin_script_text, normalize_input_case,
};
pub use parser::{ParseOptions, ParseOutput, Parser};
pub use spans::{ComponentSpan, ComponentTag, ParsedComponents, TokenTag};
pub use viterbi::{RawCrfTransitions, ViterbiGrammar};
