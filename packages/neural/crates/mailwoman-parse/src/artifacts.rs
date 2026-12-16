// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Explicit runtime artifact discovery (`ModelArtifacts`).
//!
//! Model weights (`model.mwn1`, 22+ MB) and runtime lexicons are always loaded from an explicit
//! filesystem directory or `MAILWOMAN_DATA_ROOT` and are never embedded in the crate binary.
//! The small compiled recognizer DFAs (`postal.rca1` and `route.rca1`, ~496 KB total) are bundled
//! as defaults so standard weights directories work without extra copies, while still allowing
//! per-directory file overrides.

use std::path::{Path, PathBuf};

use crate::error::{Error, Result};
use crate::model_card::ModelCard;

/// Default compiled `postal` recognizer artifact (`packages/postcode/data/artifacts/postal.rca1`).
pub(crate) const DEFAULT_POSTAL_ARTIFACT: &[u8] =
    include_bytes!("../../../../postcode/data/artifacts/postal.rca1");
/// Default `postal` recognizer definition (`packages/postcode/data/definitions/postal.definition.json`).
pub(crate) const DEFAULT_POSTAL_DEFINITION: &str =
    include_str!("../../../../postcode/data/definitions/postal.definition.json");
/// Default compiled `route` recognizer artifact (`packages/recognizer/data/artifacts/route.rca1`).
pub(crate) const DEFAULT_ROUTE_ARTIFACT: &[u8] =
    include_bytes!("../../../../recognizer/data/artifacts/route.rca1");
/// Default `route` recognizer definition (`packages/recognizer/data/definitions/route.definition.json`).
pub(crate) const DEFAULT_ROUTE_DEFINITION: &str =
    include_str!("../../../../recognizer/data/definitions/route.definition.json");

/// Default weights locale subdirectory under `$MAILWOMAN_DATA_ROOT/weights/`.
pub const DEFAULT_WEIGHTS_LOCALE: &str = "en-us";

/// Environment variable pointing to Mailwoman's local data root.
pub const ENV_DATA_ROOT: &str = "MAILWOMAN_DATA_ROOT";

/// Optional environment variable overriding `$MAILWOMAN_DATA_ROOT/weights`.
pub const ENV_WEIGHTS_OVERLAY_ROOT: &str = "MAILWOMAN_WEIGHTS_OVERLAY_ROOT";

/// Resolved filesystem paths to one model directory's runtime artifacts.
#[derive(Debug, Clone)]
pub struct ModelArtifacts {
    /// Base directory the artifacts were resolved from.
    pub dir: PathBuf,
    /// Path to packed int8 `MWN1` weights (`model.mwn1`).
    pub model_path: PathBuf,
    /// Path to `model-card.json`.
    pub model_card_path: PathBuf,
    /// Path to learned CRF transitions (`crf-transitions.json`), if present.
    pub crf_transitions_path: Option<PathBuf>,
    /// Path to postcode anchor lookup (`postcode-<cc>.bin` or `anchor-lookup.json`), if present.
    pub anchor_lookup_path: Option<PathBuf>,
    /// Path to gazetteer lexicon (`anchor-lexicon-v1.{bin,json}`), if present.
    pub gazetteer_lexicon_path: Option<PathBuf>,
    /// Path to country-surface lexicon (`country-surface-lexicon-v1.{bin,json}`), if present.
    pub country_lexicon_path: Option<PathBuf>,
    /// Path to street-type lexicon (e.g. `street-type-lexicon-v4.{bin,json}`), if present.
    pub street_type_lexicon_path: Option<PathBuf>,
    /// Path to locality-surface lexicon (e.g. `locality-surface-lexicon-v7.{bin,json}`), if present.
    pub locality_surface_lexicon_path: Option<PathBuf>,
    /// Optional filesystem override for `postal.rca1` (uses bundled default when `None`).
    pub postal_artifact_path: Option<PathBuf>,
    /// Optional filesystem override for `postal.definition.json` (uses bundled default when `None`).
    pub postal_definition_path: Option<PathBuf>,
    /// Optional filesystem override for `route.rca1` (uses bundled default when `None`).
    pub route_artifact_path: Option<PathBuf>,
    /// Optional filesystem override for `route.definition.json` (uses bundled default when `None`).
    pub route_definition_path: Option<PathBuf>,
}

fn first_existing(candidates: &[PathBuf]) -> Option<PathBuf> {
    candidates.iter().find(|p| p.is_file()).cloned()
}

fn lexicon_candidates(dirs: &[&Path], filename: &str) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let bin_sibling = filename
        .strip_suffix(".json")
        .or_else(|| filename.strip_suffix(".JSON"))
        .map(|stem| format!("{stem}.bin"));
    for dir in dirs {
        // Prefer compact binary `GLX1` sibling when present, matching Node/browser loaders.
        if let Some(bin_name) = &bin_sibling {
            out.push(dir.join(bin_name));
        }
        out.push(dir.join(filename));
    }
    out
}

fn find_postcode_binary_in_dir(dir: &Path) -> Option<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return None;
    };
    let mut matches: Vec<PathBuf> = entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.file_name().and_then(|n| n.to_str()).is_some_and(|name| {
                    name.starts_with("postcode-")
                        && name.ends_with(".bin")
                        && !name.starts_with("postcode-prefix-")
                })
        })
        .collect();
    matches.sort();
    matches.into_iter().next()
}

impl ModelArtifacts {
    /// Resolves model artifacts from an explicit directory containing `model.mwn1` and `model-card.json`.
    pub fn from_dir(dir: impl AsRef<Path>) -> Result<Self> {
        Self::from_dir_with_fallback(dir.as_ref(), None)
    }

    /// Resolves model artifacts from `$MAILWOMAN_WEIGHTS_OVERLAY_ROOT/<locale>` or
    /// `$MAILWOMAN_DATA_ROOT/weights/<locale>` (defaulting `locale` to `"en-us"`).
    pub fn from_data_root(locale: Option<&str>) -> Result<Self> {
        let locale_dir = locale
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_WEIGHTS_LOCALE)
            .to_ascii_lowercase();

        let data_root = std::env::var_os(ENV_DATA_ROOT).map(PathBuf::from);
        let weights_dir = if let Some(overlay) = std::env::var_os(ENV_WEIGHTS_OVERLAY_ROOT) {
            PathBuf::from(overlay).join(&locale_dir)
        } else if let Some(root) = &data_root {
            root.join("weights").join(&locale_dir)
        } else {
            return Err(Error::MissingArtifact(format!(
				"environment variable {ENV_DATA_ROOT} is not set; set {ENV_DATA_ROOT} or call Parser::from_dir(path)"
			)));
        };

        let gazetteer_fallback = data_root.map(|r| r.join("gazetteer"));
        Self::from_dir_with_fallback(&weights_dir, gazetteer_fallback.as_deref())
    }

    fn from_dir_with_fallback(dir: &Path, gazetteer_fallback: Option<&Path>) -> Result<Self> {
        if !dir.is_dir() {
            return Err(Error::MissingArtifact(format!(
                "model directory does not exist: {}",
                dir.display()
            )));
        }

        let model_path = dir.join("model.mwn1");
        if !model_path.is_file() {
            return Err(Error::MissingArtifact(format!(
                "expected packed MWN1 weights at {} (weights are never embedded in the binary)",
                model_path.display()
            )));
        }

        let model_card_path = dir.join("model-card.json");
        if !model_card_path.is_file() {
            return Err(Error::MissingArtifact(format!(
                "expected model-card.json at {}",
                model_card_path.display()
            )));
        }

        let card_text = std::fs::read_to_string(&model_card_path).map_err(|source| Error::Io {
            path: model_card_path.clone(),
            source,
        })?;
        let card = ModelCard::from_json(&card_text, &model_card_path.display().to_string())?;

        let mut search_dirs: Vec<&Path> = vec![dir];
        if let Some(fb) = gazetteer_fallback {
            if fb.is_dir() {
                search_dirs.push(fb);
            }
        }

        let crf_name = card
            .files
            .crf_transitions
            .as_deref()
            .unwrap_or("crf-transitions.json");
        let crf_transitions_path =
            first_existing(&[dir.join(crf_name), dir.join("crf-transitions.json")]);

        let mut anchor_candidates = Vec::new();
        if let Some(f) = &card.files.postcode_anchor {
            anchor_candidates.push(dir.join(f));
        }
        if let Some(f) = &card.files.anchor_lookup {
            anchor_candidates.push(dir.join(f));
        }
        if let Some(found) = find_postcode_binary_in_dir(dir) {
            anchor_candidates.push(found);
        }
        anchor_candidates.push(dir.join("anchor-lookup.json"));
        let anchor_lookup_path = first_existing(&anchor_candidates);

        let gazetteer_lexicon_path =
            first_existing(&lexicon_candidates(&search_dirs, "anchor-lexicon-v1.json"));
        let country_lexicon_path = first_existing(&lexicon_candidates(
            &search_dirs,
            "country-surface-lexicon-v1.json",
        ));

        let street_name = card
            .requires
            .street_type_lexicon
            .as_deref()
            .or(card.files.street_type_lexicon.as_deref())
            .unwrap_or("street-type-lexicon-v4.json");
        let street_type_lexicon_path =
            first_existing(&lexicon_candidates(&search_dirs, street_name));

        let locality_name = card
            .requires
            .locality_surface_lexicon
            .as_deref()
            .or(card.files.locality_surface_lexicon.as_deref())
            .unwrap_or("locality-surface-lexicon-v7.json");
        let locality_surface_lexicon_path =
            first_existing(&lexicon_candidates(&search_dirs, locality_name));

        let postal_artifact_path = first_existing(&[dir.join("postal.rca1")]);
        let postal_definition_path = first_existing(&[dir.join("postal.definition.json")]);
        let route_artifact_path = first_existing(&[dir.join("route.rca1")]);
        let route_definition_path = first_existing(&[dir.join("route.definition.json")]);

        Ok(Self {
            dir: dir.to_path_buf(),
            model_path,
            model_card_path,
            crf_transitions_path,
            anchor_lookup_path,
            gazetteer_lexicon_path,
            country_lexicon_path,
            street_type_lexicon_path,
            locality_surface_lexicon_path,
            postal_artifact_path,
            postal_definition_path,
            route_artifact_path,
            route_definition_path,
        })
    }

    /// Overrides the `model.mwn1` path.
    pub fn with_model_path(mut self, path: impl Into<PathBuf>) -> Self {
        self.model_path = path.into();
        self
    }

    /// Overrides the postcode anchor lookup path (`postcode-<cc>.bin` or JSON).
    pub fn with_anchor_lookup_path(mut self, path: impl Into<PathBuf>) -> Self {
        self.anchor_lookup_path = Some(path.into());
        self
    }

    /// Overrides the CRF transitions path (`crf-transitions.json`).
    pub fn with_crf_transitions_path(mut self, path: impl Into<PathBuf>) -> Self {
        self.crf_transitions_path = Some(path.into());
        self
    }
}
