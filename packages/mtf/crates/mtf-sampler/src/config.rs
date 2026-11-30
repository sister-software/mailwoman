// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The settings a sampler opens a corpus with.
//!
//! The Python trainer builds this from its `DataConfig` until the TypeScript config resolver writes the resolved
//! configuration the sampler reads directly. Every path is absolute or relative to the working directory.

use crate::error::{Error, Result};
use serde::de::{Deserializer, MapAccess, Visitor};
use serde::Deserialize;
use std::fmt;
use std::path::PathBuf;

/// A weight per key in the order the configuration lists them.
///
/// The order is kept because a sum over the weights is order-dependent in floating point, and `source_reps` sums
/// the configured weights in their listed order.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Weights(pub Vec<(String, f64)>);

impl Weights {
	pub fn get(&self, key: &str) -> Option<f64> {
		self.0.iter().find(|(k, _)| k == key).map(|&(_, w)| w)
	}

	pub fn contains(&self, key: &str) -> bool {
		self.0.iter().any(|(k, _)| k == key)
	}

	pub fn keys(&self) -> impl Iterator<Item = &str> {
		self.0.iter().map(|(k, _)| k.as_str())
	}

	pub fn is_empty(&self) -> bool {
		self.0.is_empty()
	}
}

impl<'de> Deserialize<'de> for Weights {
	fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
		struct OrderedVisitor;
		impl<'de> Visitor<'de> for OrderedVisitor {
			type Value = Weights;
			fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
				f.write_str("an object of numeric weights")
			}
			fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Weights, A::Error> {
				let mut out = Vec::new();
				while let Some((key, value)) = map.next_entry::<String, f64>()? {
					if out.iter().any(|(k, _): &(String, f64)| *k == key) {
						return Err(serde::de::Error::custom(format!("weight {key:?} is listed twice")));
					}
					out.push((key, value));
				}
				Ok(Weights(out))
			}
		}
		deserializer.deserialize_map(OrderedVisitor)
	}
}

/// The probability of each augmentation, in `augment_row`'s draw order.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AugmentProbabilities {
	#[serde(default)]
	pub directional: f64,
	#[serde(default)]
	pub region: f64,
	#[serde(default)]
	pub glue: f64,
	#[serde(default)]
	pub case: f64,
	#[serde(default)]
	pub punct_drop: f64,
	#[serde(default)]
	pub upper_case: f64,
	#[serde(default)]
	pub ordinal: f64,
	#[serde(default)]
	pub postcode_move: f64,
	#[serde(default)]
	pub grouping: f64,
	#[serde(default, alias = "augment_drop_commas_prob")]
	pub drop_commas: f64,
	#[serde(default, alias = "augment_double_space_prob")]
	pub double_space: f64,
	#[serde(default, alias = "augment_line_breaks_prob")]
	pub line_breaks: f64,
	#[serde(default, alias = "augment_accent_strip_prob")]
	pub accent_strip: f64,
}

impl AugmentProbabilities {
	/// Whether any augmentation can fire. All zero means every row passes through and draws nothing.
	pub fn any(&self) -> bool {
		[
			self.directional,
			self.region,
			self.glue,
			self.case,
			self.punct_drop,
			self.upper_case,
			self.ordinal,
			self.postcode_move,
			self.grouping,
			self.drop_commas,
			self.double_space,
			self.line_breaks,
			self.accent_strip,
		]
		.iter()
		.any(|&p| p > 0.0)
	}
}

/// How many rows the run reads, which `source_reps` divides by to turn a reps target into a weight.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunLength {
	pub max_steps: u64,
	pub batch_size: u64,
	#[serde(default = "one")]
	pub grad_accum_steps: u64,
}

fn one() -> u64 {
	1
}

/// The character path's settings. `mode` is `word` (a unit per whitespace token) or `char` (a unit per character).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CharConfig {
	pub mode: String,
	pub vocab_path: PathBuf,
	pub max_units: usize,
	pub max_unit_width: usize,
	#[serde(default)]
	pub char_ctx: usize,
	pub label_set: String,
}

fn default_true() -> bool {
	true
}

fn default_shuffle_buffer() -> usize {
	131_072
}

fn default_volume_mount() -> PathBuf {
	PathBuf::from("/data")
}

fn default_tier1_share() -> f64 {
	0.5
}

fn default_temperature_alpha() -> f64 {
	0.4
}

/// How runtime augmentation applies to sampled rows.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AugmentMode {
	/// Legacy v8 mode: emit the original row followed by additive augmented copies using the shared RNG.
	#[default]
	LegacyCopy,
	/// v9 mode: apply stochastic transforms 1-to-1 in place after popping from the shuffle buffer on an isolated RNG.
	InPlace,
}

/// The order the train split's rows are read in.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReadOrder {
	/// Each row draws its source from the weight multinomial; files, row groups and rows are shuffled; the country
	/// acceptance test draws; and a shuffle buffer mixes the rows. An epoch ends once every source completed a pass.
	#[default]
	Mixture,
	/// The manifest's train files in listed order, each file's row groups ascending and each group's rows as stored,
	/// every admitted row once, with no draw before the emit step. The run ends when the files end.
	Stored,
	/// Two-tier temperature-balanced sampling: Tier 1 sources perform exact globally-shuffled finite-epoch passes
	/// mixed at `tier1_share` with Tier 2 sources weighted by temperature smoothing `p(s) ∝ N_s^temperature_alpha`.
	Stratified,
}

/// Everything that decides the rows a split yields.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SamplerConfig {
	pub corpus_dir: PathBuf,
	pub country_weights: Weights,
	/// The train mixture's weight per source. `None` gives every source weight 1.
	#[serde(default)]
	pub source_weights: Option<Weights>,
	/// A reps-per-row target per source, turned into a weight once the corpus's row counts are read.
	#[serde(default)]
	pub source_reps: Option<Weights>,
	/// Each `source_reps` source's emitted rows per draw, relative to the run's mean, as the epoch-mixture audit
	/// measures it (`distortion_vs_draw_share`). A reps target counts emitted rows, and the emit step's augmented
	/// copies make some sources emit more rows per draw than others, so a target is divided by its factor before it
	/// becomes a weight. A source without a factor reads 1.
	#[serde(default)]
	pub source_emit_factors: Option<Weights>,
	/// The run length `source_reps` needs; required when `source_reps` is set.
	#[serde(default)]
	pub run_length: Option<RunLength>,
	#[serde(default = "default_true")]
	pub coarse_filter: bool,
	/// The tags the coarse filter accepts: a row is kept when one of its labels names one of them.
	pub active_tags: Vec<String>,
	#[serde(default)]
	pub augment: AugmentProbabilities,
	/// Whether augmentation emits additive copies (`legacy_copy`) or transforms rows 1-to-1 in place (`in_place`).
	#[serde(default)]
	pub augment_mode: AugmentMode,
	#[serde(default)]
	pub augment_exclude_sources: Vec<String>,
	#[serde(default)]
	pub affix_relabel_lexicon_path: Option<PathBuf>,
	/// `postcode-layouts.json`, which the postcode move reads.
	#[serde(default)]
	pub postcode_layouts_path: Option<PathBuf>,
	#[serde(default = "default_shuffle_buffer")]
	pub shuffle_buffer: usize,
	/// How the train split is read. A held-out split reads the same way under any order.
	#[serde(default)]
	pub read_order: ReadOrder,
	/// Sources assigned to Tier 1 (exact shuffled finite-epoch passes) under `read_order: stratified`.
	#[serde(default)]
	pub tier1_sources: Vec<String>,
	/// Share of draws allocated to Tier 1 under `read_order: stratified` (default `0.5`).
	#[serde(default = "default_tier1_share")]
	pub tier1_share: f64,
	/// Temperature smoothing exponent `alpha` (`p(s) ∝ N_s^alpha`) for Tier 2 sources under `read_order: stratified`.
	#[serde(default = "default_temperature_alpha")]
	pub temperature_alpha: f64,
	/// Optional override for the spread row-group visit floor (defaults to `MIN_VISIT_ROWS = 256`).
	#[serde(default)]
	pub spread_visit_rows: Option<usize>,
	/// Use Walker/Vose $O(1)$ alias tables for `draw_weight` row groups instead of rejection sampling.
	/// Defaults to `false` for legacy v8 parity; always active under `read_order: stratified`.
	#[serde(default)]
	pub use_alias_draw_weights: bool,
	/// Remove each row's span triple before the astral check, so the encoder takes the token-label path. The
	/// encoder-parity token arm sets it.
	#[serde(default)]
	pub drop_spans: bool,
	/// The host directory that mirrors the volume mount, `MAILWOMAN_DATA_ROOT`.
	#[serde(default)]
	pub data_root: Option<PathBuf>,
	/// The mount a manifest built on Modal lists its paths under, `MAILWOMAN_VOLUME_MOUNT`.
	#[serde(default = "default_volume_mount")]
	pub volume_mount: PathBuf,
	/// `MAILWOMAN_SHA256_CACHE`: the sidecar that remembers each file's measured sha256 across processes.
	#[serde(default)]
	pub sha256_cache_path: Option<PathBuf>,
	/// The character path. `None` is the SentencePiece path.
	#[serde(default)]
	pub char: Option<CharConfig>,
}

impl SamplerConfig {
	pub fn from_json(text: &str) -> Result<Self> {
		let config: Self = serde_json::from_str(text).map_err(|e| Error::Input(format!("sampler config: {e}")))?;
		config.validate()?;
		Ok(config)
	}

	/// Validates numeric bounds and invariants on the sampler settings.
	pub fn validate(&self) -> Result<()> {
		if self.country_weights.is_empty() {
			return Err(Error::Input("country_weights must be non-empty".into()));
		}
		// The shuffle draws a buffer slot for every upstream row, and an empty buffer has no slot to draw.
		if self.shuffle_buffer == 0 {
			return Err(Error::Input("shuffle_buffer must hold at least one row".into()));
		}
		if !self.tier1_share.is_finite() || !(0.0..=1.0).contains(&self.tier1_share) {
			return Err(Error::Input(format!(
				"tier1_share must be finite and in [0.0, 1.0], got {}",
				self.tier1_share
			)));
		}
		if !self.temperature_alpha.is_finite() || self.temperature_alpha < 0.0 {
			return Err(Error::Input(format!(
				"temperature_alpha must be finite and non-negative, got {}",
				self.temperature_alpha
			)));
		}
		if self.spread_visit_rows == Some(0) {
			return Err(Error::Input("spread_visit_rows must be positive".into()));
		}
		Ok(())
	}

	/// Whether Walker/Vose $O(1)$ alias draw weights are active for this config.
	pub fn effective_use_alias_draw_weights(&self) -> bool {
		self.use_alias_draw_weights || self.read_order == ReadOrder::Stratified
	}

	/// The host copy of a path under the volume mount, when a data root is configured.
	pub fn volume_path_on_host(&self, path: &std::path::Path) -> Option<PathBuf> {
		let root = self.data_root.as_ref()?;
		path.strip_prefix(&self.volume_mount).ok().map(|rest| root.join(rest))
	}
}
