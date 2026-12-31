// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Contrastive bi-encoder training loop for `span-embed.mwn1`.
//!
//! Trains a fresh byte-stem `SpanEmbedEncoder` strictly from scratch on zero-ODbL span-to-record
//! pairs using Matryoshka symmetric contrastive loss with in-batch negatives and mined hard negatives.
//! Tokenization calls `mtf_channels::byte_units` directly so training and runtime (`segmentByteUnits`)
//! produce identical UTF-8 byte windows.

use crate::optim::{clip_grad_norm, AdamW, Group};
use crate::schedules::{LambdaLr, Schedule};
use crate::{fail, Result};
use mtf_channels::byte_units::{encode_byte_window, segment_byte_units};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::io::BufRead;
use std::path::{Path, PathBuf};
use tch::{Device, Kind, Tensor};
use trainer_model::autocast::Autocast;
use trainer_model::layers::Mode;
use trainer_model::span_embed::{SpanEmbedEncoder, SpanEmbedSpec};
use trainer_model::sphere2vec::{encode_sphere2vec_batch, Sphere2VecMLP, Sphere2VecMLPSpec, SPHERE2VEC_FULL_DIM};
use trainer_model::store::Store;

fn default_max_seq_len() -> usize {
	64
}

fn default_max_hard_negatives() -> usize {
	4
}

fn default_batch_size() -> usize {
	128
}

fn default_max_steps() -> usize {
	20_000
}

fn default_learning_rate() -> f64 {
	3e-4
}

fn default_warmup_steps() -> usize {
	1_000
}

fn default_weight_decay() -> f64 {
	0.01
}

fn default_temperature() -> f64 {
	0.05
}

fn default_max_grad_norm() -> f64 {
	1.0
}

fn default_seed() -> u64 {
	42
}

fn default_save_every_steps() -> usize {
	2_000
}

fn default_log_every_steps() -> usize {
	50
}

fn default_bf16() -> bool {
	true
}

fn default_spatial_hidden_dim() -> i64 {
	128
}

fn default_spatial_hard_neg_radius_km() -> f64 {
	1.0
}

const EARTH_RADIUS_KM: f64 = 6_371.008_8;
const SPATIAL_GRID_CELL_DEG: f64 = 0.01;
const DUPLICATE_COORD_RADIUS_KM: f64 = 0.01; // 10 m

/// Data configuration for `trainer train-embed`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpanEmbedDataConfig {
	pub pairs_path: String,
	#[serde(default)]
	pub manifest_path: Option<String>,
	#[serde(default = "default_max_seq_len")]
	pub max_seq_len: usize,
	#[serde(default = "default_max_hard_negatives")]
	pub max_hard_negatives: usize,
}

/// Optimizer and loop configuration for `trainer train-embed`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpanEmbedTrainConfig {
	pub output_dir: String,
	#[serde(default = "default_max_steps")]
	pub max_steps: usize,
	#[serde(default = "default_batch_size")]
	pub batch_size: usize,
	#[serde(default = "default_learning_rate")]
	pub learning_rate: f64,
	#[serde(default = "default_warmup_steps")]
	pub warmup_steps: usize,
	#[serde(default = "default_weight_decay")]
	pub weight_decay: f64,
	#[serde(default = "default_temperature")]
	pub temperature: f64,
	#[serde(default = "default_max_grad_norm")]
	pub max_grad_norm: f64,
	#[serde(default = "default_seed")]
	pub seed: u64,
	#[serde(default = "default_save_every_steps")]
	pub save_every_steps: usize,
	#[serde(default = "default_log_every_steps")]
	pub log_every_steps: usize,
	#[serde(default = "default_bf16")]
	pub bf16: bool,
	/// Explicitly refused if set: `span-embed` trains strictly from scratch on zero-ODbL pairs
	/// and must never initialize from `model.mwn1` or any ODbL-derived parser checkpoint.
	#[serde(default)]
	pub init_from: Option<String>,
	/// Weight on the AddressBind masked symmetric Matryoshka text↔Sphere2Vec InfoNCE loss (`0.0` disables it).
	#[serde(default)]
	pub spatial_loss_weight: f64,
	/// Hidden dimension of the auxiliary training-only `Sphere2VecMLP` coordinate encoder.
	#[serde(default = "default_spatial_hidden_dim")]
	pub spatial_hidden_dim: i64,
	/// Radius in kilometers for coarse spatial-grid hard-negative mining at batch assembly (`0.0` disables it).
	#[serde(default = "default_spatial_hard_neg_radius_km")]
	pub spatial_hard_neg_radius_km: f64,
}

/// Complete JSON run configuration consumed by `trainer train-embed <config.json>`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpanEmbedRunConfig {
	#[serde(default)]
	pub model: SpanEmbedSpec,
	pub data: SpanEmbedDataConfig,
	pub train: SpanEmbedTrainConfig,
}

impl SpanEmbedRunConfig {
	/// Reads and validates a JSON run configuration file.
	pub fn read(path: &Path) -> Result<Self> {
		let text = std::fs::read_to_string(path).map_err(|e| fail!("{}: {e}", path.display()))?;
		let cfg: Self = serde_json::from_str(&text).map_err(|e| fail!("{}: {e}", path.display()))?;
		cfg.checked()?;
		Ok(cfg)
	}

	/// Validates zero-ODbL from-scratch invariants and numeric bounds.
	pub fn checked(&self) -> Result<()> {
		if self.train.init_from.as_deref().is_some_and(|s| !s.trim().is_empty()) {
			return Err(fail!(
				"span-embed must train strictly from scratch on zero-ODbL pairs; train.init_from is forbidden"
			));
		}
		self.model.clone().checked()?;
		if self.train.max_steps == 0 {
			return Err(fail!("train.max_steps must be >= 1"));
		}
		if self.train.batch_size == 0 {
			return Err(fail!("train.batch_size must be >= 1"));
		}
		if !(self.train.temperature > 0.0 && self.train.temperature.is_finite()) {
			return Err(fail!(
				"train.temperature must be finite and positive, got {}",
				self.train.temperature
			));
		}
		if self.data.max_seq_len == 0 || self.data.max_seq_len as i64 > self.model.max_position_embeddings {
			return Err(fail!(
				"data.max_seq_len ({}) must lie in 1..={}",
				self.data.max_seq_len,
				self.model.max_position_embeddings
			));
		}
		if !(self.train.spatial_loss_weight.is_finite() && self.train.spatial_loss_weight >= 0.0) {
			return Err(fail!(
				"train.spatial_loss_weight must be finite and >= 0.0, got {}",
				self.train.spatial_loss_weight
			));
		}
		if self.train.spatial_hidden_dim < 1 {
			return Err(fail!(
				"train.spatial_hidden_dim must be >= 1, got {}",
				self.train.spatial_hidden_dim
			));
		}
		if !(self.train.spatial_hard_neg_radius_km.is_finite() && self.train.spatial_hard_neg_radius_km >= 0.0) {
			return Err(fail!(
				"train.spatial_hard_neg_radius_km must be finite and >= 0.0, got {}",
				self.train.spatial_hard_neg_radius_km
			));
		}
		Ok(())
	}
}

/// One contrastive training pair emitted by `packages/mailwoman/tools/training/span-embed/pairs.run.ts`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpanPairRecord {
	#[serde(default, alias = "pair_id", alias = "pairID")]
	pub pair_id: String,
	#[serde(default, alias = "group_id", alias = "groupID")]
	pub group_id: String,
	pub query: String,
	pub positive: String,
	#[serde(default)]
	pub negatives: Vec<String>,
	#[serde(default)]
	pub source: String,
	#[serde(default)]
	pub license: String,
	#[serde(default)]
	pub country: String,
	#[serde(default)]
	pub script: String,
	#[serde(default)]
	pub lat: Option<f64>,
	#[serde(default)]
	pub lon: Option<f64>,
}

impl SpanPairRecord {
	/// Returns the validated `(lat, lon)` coordinate pair when present.
	pub fn coord(&self) -> Option<(f64, f64)> {
		match (self.lat, self.lon) {
			(Some(lat), Some(lon)) => Some((lat, lon)),
			_ => None,
		}
	}
}

/// Summary returned when `train_embed` completes.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpanEmbedTrainSummary {
	pub steps: usize,
	pub pair_count: usize,
	#[serde(default)]
	pub pairs_with_coordinates: usize,
	#[serde(default)]
	pub spatial_hard_negs_mined: usize,
	pub parameter_count: i64,
	pub initial_loss: f64,
	pub final_loss: f64,
	pub final_checkpoint_dir: PathBuf,
}

/// Reads a JSONL file of [`SpanPairRecord`] entries, rejecting blank queries, blank positives,
/// or partial/out-of-range coordinates.
pub fn read_span_pairs(path: &Path) -> Result<Vec<SpanPairRecord>> {
	let file = std::fs::File::open(path).map_err(|e| fail!("{}: {e}", path.display()))?;
	let reader = std::io::BufReader::new(file);
	let mut pairs = Vec::new();
	for (idx, line) in reader.lines().enumerate() {
		let line = line.map_err(|e| fail!("{}: line {}: {e}", path.display(), idx + 1))?;
		let trimmed = line.trim();
		if trimmed.is_empty() {
			continue;
		}
		let rec: SpanPairRecord =
			serde_json::from_str(trimmed).map_err(|e| fail!("{}: line {}: {e}", path.display(), idx + 1))?;
		if rec.query.trim().is_empty() || rec.positive.trim().is_empty() {
			return Err(fail!(
				"{}: line {} has empty query or positive",
				path.display(),
				idx + 1
			));
		}
		match (rec.lat, rec.lon) {
			(None, None) => {}
			(Some(lat), Some(lon)) => {
				if !lat.is_finite()
					|| !lon.is_finite()
					|| !(-90.0..=90.0).contains(&lat)
					|| !(-180.0..=180.0).contains(&lon)
				{
					return Err(fail!(
						"{}: line {} has out-of-range or non-finite coordinates ({lat}, {lon})",
						path.display(),
						idx + 1
					));
				}
			}
			(lat, lon) => {
				return Err(fail!(
					"{}: line {} has partial coordinates (lat={lat:?}, lon={lon:?})",
					path.display(),
					idx + 1
				));
			}
		}
		pairs.push(rec);
	}
	if pairs.is_empty() {
		return Err(fail!("{}: pairs file contains zero rows", path.display()));
	}
	Ok(pairs)
}

/// Packs a slice of raw texts into `(byte_ids: [B, S, W], attention_mask: [B, S])` tensors using
/// `mtf_channels::byte_units::segment_byte_units`, matching TypeScript `segmentByteUnits` byte for byte.
pub fn encode_texts_to_tensors(
	texts: &[&str],
	max_seq_len: usize,
	byte_window: usize,
	device: Device,
) -> (Tensor, Tensor) {
	let bsz = texts.len();
	let mut unit_lists = Vec::with_capacity(bsz);
	let mut seq_len = 1usize;
	for &text in texts {
		let units = segment_byte_units(text);
		let clamped = units.len().min(max_seq_len);
		if clamped > seq_len {
			seq_len = clamped;
		}
		unit_lists.push(units);
	}

	let mut byte_buf = Vec::with_capacity(bsz * seq_len * byte_window);
	let mut mask_buf = vec![0i64; bsz * seq_len];
	for (row, units) in unit_lists.iter().enumerate() {
		let packed = encode_byte_window(units, seq_len, byte_window);
		for v in packed {
			byte_buf.push(i64::from(v));
		}
		let valid = units.len().min(seq_len).max(1);
		for col in 0..valid {
			mask_buf[row * seq_len + col] = 1;
		}
	}

	let byte_ids = Tensor::from_slice(&byte_buf)
		.view([bsz as i64, seq_len as i64, byte_window as i64])
		.to_device(device);
	let attention_mask = Tensor::from_slice(&mask_buf)
		.view([bsz as i64, seq_len as i64])
		.to_device(device);
	(byte_ids, attention_mask)
}

/// L2-normalizes the leading `dim` slice of `x` along the last axis.
fn slice_and_l2_norm(x: &Tensor, dim: i64) -> Tensor {
	let sub = x.narrow(-1, 0, dim).to_kind(Kind::Float);
	let norm = sub
		.pow_tensor_scalar(2.0)
		.sum_dim_intlist(&[-1i64][..], true, None)
		.clamp_min(1e-24)
		.sqrt();
	sub / norm
}

/// Symmetric Matryoshka contrastive loss combining in-batch negatives and per-query mined hard negatives.
///
/// - `queries`: `[B, D]`
/// - `positives`: `[B, D]`
/// - `hard_negatives`: optional `([B, H, D], [B, H])` tensor and boolean validity mask (`1` valid, `0` padded).
pub fn matryoshka_infonce_loss(
	queries: &Tensor,
	positives: &Tensor,
	hard_negatives: Option<(&Tensor, &Tensor)>,
	matryoshka_dims: &[i64],
	temperature: f64,
) -> Tensor {
	let bsz = queries.size()[0];
	let device = queries.device();
	let targets = Tensor::arange(bsz, (Kind::Int64, device));
	let inv_temp = 1.0 / temperature;
	let dims: Vec<i64> = if matryoshka_dims.is_empty() {
		vec![queries.size()[1]]
	} else {
		matryoshka_dims.to_vec()
	};

	let mut total: Option<Tensor> = None;
	for &m in &dims {
		let q = slice_and_l2_norm(queries, m);
		let p = slice_and_l2_norm(positives, m);
		let in_batch = q.matmul(&p.transpose(0, 1)) * inv_temp;

		let loss_q2p = if let Some((negs, neg_mask)) = hard_negatives {
			let n = slice_and_l2_norm(negs, m);
			let hard_scores = q.unsqueeze(1).bmm(&n.transpose(1, 2)).squeeze_dim(1) * inv_temp;
			let pad = neg_mask.eq(0);
			let masked_hard = hard_scores.masked_fill(&pad, -1e9);
			let logits = Tensor::cat(&[in_batch.shallow_clone(), masked_hard], 1);
			logits.cross_entropy_for_logits(&targets)
		} else {
			in_batch.cross_entropy_for_logits(&targets)
		};

		let loss_p2q = in_batch.transpose(0, 1).cross_entropy_for_logits(&targets);
		let term = (loss_q2p + loss_p2q) * 0.5;
		total = Some(match total {
			None => term,
			Some(acc) => acc + term,
		});
	}

	total.expect("at least one matryoshka dim") / (dims.len() as f64)
}

/// Great-circle distance in kilometers between two WGS84 points.
fn haversine_km(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
	let dlat = (lat2 - lat1).to_radians();
	let dlon = (lon2 - lon1).to_radians();
	let phi1 = lat1.to_radians();
	let phi2 = lat2.to_radians();
	let sin_lat = (dlat * 0.5).sin();
	let sin_lon = (dlon * 0.5).sin();
	let a = (sin_lat * sin_lat + phi1.cos() * phi2.cos() * sin_lon * sin_lon).clamp(0.0, 1.0);
	2.0 * EARTH_RADIUS_KM * a.sqrt().asin()
}

/// Masked symmetric Matryoshka InfoNCE loss aligning text embeddings to Sphere2Vec coordinate embeddings.
///
/// Off-diagonal pairs marked `true` in `false_neg_mask` (same `group_id` or `< 10 m` duplicates) are
/// filled with `-1e9` so duplicate locations are never penalized as negatives.
pub fn masked_spatial_matryoshka_infonce_loss(
	text_emb: &Tensor,
	geo_emb: &Tensor,
	false_neg_mask: &Tensor,
	matryoshka_dims: &[i64],
	temperature: f64,
) -> Tensor {
	let n = text_emb.size()[0];
	let device = text_emb.device();
	let targets = Tensor::arange(n, (Kind::Int64, device));
	let inv_temp = 1.0 / temperature;
	let dims: Vec<i64> = if matryoshka_dims.is_empty() {
		vec![text_emb.size()[1]]
	} else {
		matryoshka_dims.to_vec()
	};
	let mask_t = false_neg_mask.transpose(0, 1);

	let mut total: Option<Tensor> = None;
	for &m in &dims {
		let t = slice_and_l2_norm(text_emb, m);
		let g = slice_and_l2_norm(geo_emb, m);
		let sim = t.matmul(&g.transpose(0, 1)) * inv_temp;
		let logits_t2g = sim.masked_fill(false_neg_mask, -1e9);
		let logits_g2t = sim.transpose(0, 1).masked_fill(&mask_t, -1e9);
		let term =
			(logits_t2g.cross_entropy_for_logits(&targets) + logits_g2t.cross_entropy_for_logits(&targets)) * 0.5;
		total = Some(match total {
			None => term,
			Some(acc) => acc + term,
		});
	}

	total.expect("at least one matryoshka dim") / (dims.len() as f64)
}

/// Coarse `~0.01°` spatial grid indexing coordinate-bearing pairs for `< radius_km` hard-negative lookup.
struct SpatialGrid {
	cells: HashMap<(i32, i32), Vec<usize>>,
}

impl SpatialGrid {
	fn cell_of(lat: f64, lon: f64) -> (i32, i32) {
		(
			(lat / SPATIAL_GRID_CELL_DEG).floor() as i32,
			(lon / SPATIAL_GRID_CELL_DEG).floor() as i32,
		)
	}

	fn build(pairs: &[SpanPairRecord]) -> Self {
		let mut cells: HashMap<(i32, i32), Vec<usize>> = HashMap::new();
		for (idx, rec) in pairs.iter().enumerate() {
			if let Some((lat, lon)) = rec.coord() {
				cells.entry(Self::cell_of(lat, lon)).or_default().push(idx);
			}
		}
		Self { cells }
	}

	/// Returns up to `limit` nearby distinct-`group_id` positive texts within `radius_km` of `rec`.
	fn mine_nearby<'a>(
		&self,
		rec: &SpanPairRecord,
		pairs: &'a [SpanPairRecord],
		radius_km: f64,
		seen: &mut HashSet<String>,
		limit: usize,
		rng: &mut SplitMix64,
	) -> Vec<&'a str> {
		if limit == 0 || radius_km <= 0.0 {
			return Vec::new();
		}
		let Some((lat, lon)) = rec.coord() else {
			return Vec::new();
		};
		let (clat, clon) = Self::cell_of(lat, lon);
		let dlat = (radius_km / 1.11).ceil().max(1.0) as i32;
		let cos_lat = lat.to_radians().cos().abs().max(0.05);
		let dlon = ((radius_km / (1.11 * cos_lat)).ceil().max(1.0) as i32).min(50);

		let mut candidates: Vec<(f64, usize)> = Vec::new();
		for dy in -dlat..=dlat {
			for dx in -dlon..=dlon {
				let Some(bucket) = self.cells.get(&(clat + dy, clon + dx)) else {
					continue;
				};
				for &idx in bucket {
					let peer = &pairs[idx];
					if !rec.group_id.is_empty() && peer.group_id == rec.group_id {
						continue;
					}
					let Some((plat, plon)) = peer.coord() else {
						continue;
					};
					let dist = haversine_km(lat, lon, plat, plon);
					if dist <= radius_km {
						candidates.push((dist, idx));
					}
				}
			}
		}

		if candidates.is_empty() {
			return Vec::new();
		}

		// Sort closest first with deterministic tie-breaking so nearby entities enforce Proximity != Identity.
		if candidates.len() > 1 {
			let rotate = (rng.next_u64() as usize) % candidates.len();
			candidates.rotate_left(rotate);
			candidates.sort_by(|a, b| a.0.total_cmp(&b.0));
		}

		let mut out = Vec::with_capacity(limit);
		for (_, idx) in candidates {
			if out.len() >= limit {
				break;
			}
			let text = pairs[idx].positive.trim();
			if text.is_empty() {
				continue;
			}
			let folded = text.to_lowercase();
			if seen.insert(folded) {
				out.push(text);
			}
		}
		out
	}
}

/// Builds the `[M, M]` boolean false-negative mask for coordinate-bearing batch rows: `true` for
/// off-diagonal pairs `(i, j)` sharing a non-empty `group_id` or lying within `< 10 m`.
fn build_spatial_false_neg_mask(batch: &[&SpanPairRecord], geo_indices: &[usize], device: Device) -> (Tensor, bool) {
	let m = geo_indices.len();
	let mut flat = vec![false; m * m];
	let mut any_valid_neg = false;
	for i in 0..m {
		let ri = batch[geo_indices[i]];
		let (lati, loni) = ri.coord().expect("geo_indices holds coordinate rows");
		for j in 0..m {
			if i == j {
				continue;
			}
			let rj = batch[geo_indices[j]];
			let (latj, lonj) = rj.coord().expect("geo_indices holds coordinate rows");
			let same_group = !ri.group_id.is_empty() && ri.group_id == rj.group_id;
			let duplicate_coord = haversine_km(lati, loni, latj, lonj) < DUPLICATE_COORD_RADIUS_KM;
			if same_group || duplicate_coord {
				flat[i * m + j] = true;
			} else {
				any_valid_neg = true;
			}
		}
	}
	let mask = Tensor::from_slice(&flat).view([m as i64, m as i64]).to_device(device);
	(mask, any_valid_neg)
}

/// Deterministic splitmix64 PRNG so batch ordering reproduces across platforms without extra dependencies.
struct SplitMix64(u64);

impl SplitMix64 {
	fn new(seed: u64) -> Self {
		Self(seed)
	}

	fn next_u64(&mut self) -> u64 {
		self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
		let mut z = self.0;
		z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
		z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
		z ^ (z >> 31)
	}

	fn shuffle(&mut self, slice: &mut [usize]) {
		for i in (1..slice.len()).rev() {
			let j = (self.next_u64() as usize) % (i + 1);
			slice.swap(i, j);
		}
	}
}

/// Trains a from-scratch `SpanEmbedEncoder` on `config` using `device` and saves checkpoints under `output_dir`.
pub fn train_embed(config: &SpanEmbedRunConfig, device: Device) -> Result<SpanEmbedTrainSummary> {
	config.checked()?;
	let pairs = read_span_pairs(Path::new(&config.data.pairs_path))?;
	let pairs_with_coordinates = pairs.iter().filter(|r| r.coord().is_some()).count();
	let spatial_grid = if config.train.spatial_hard_neg_radius_km > 0.0 && pairs_with_coordinates > 0 {
		Some(SpatialGrid::build(&pairs))
	} else {
		None
	};

	tch::manual_seed(config.train.seed as i64);
	let mut model = SpanEmbedEncoder::new(config.model.clone())?;
	model.to_device(device);
	model.mode = Mode::Train;

	// Keep the auxiliary AddressBind coordinate encoder in its own Store so `model.save()` emits
	// an untouched `model.safetensors` that `SpanEmbedEncoder::from_pretrained` loads strictly.
	let mut spatial_store: Option<Store> = None;
	let spatial_mlp = if config.train.spatial_loss_weight > 0.0 {
		let mut store = Store::default();
		let spec = Sphere2VecMLPSpec {
			input_dim: SPHERE2VEC_FULL_DIM,
			hidden_dim: config.train.spatial_hidden_dim,
			output_dim: config.model.embedding_dim,
			l2_norm: config.model.embedding_l2_norm,
		};
		let mlp = Sphere2VecMLP::new(&mut store, "spatial_encoder", &spec);
		store.to_device(device);
		spatial_store = Some(store);
		Some(mlp)
	} else {
		None
	};

	let param_count = model.parameter_count();
	let trainable = model.store.parameters();
	let mut params_refs: Vec<Tensor> = trainable.iter().map(|(_, t)| t.shallow_clone()).collect();
	let mut groups = vec![Group {
		label: "base".to_owned(),
		params: trainable,
		lr: config.train.learning_rate,
		initial_lr: config.train.learning_rate,
		weight_decay: config.train.weight_decay,
	}];
	if let Some(store) = &spatial_store {
		let spatial_params = store.parameters();
		params_refs.extend(spatial_params.iter().map(|(_, t)| t.shallow_clone()));
		groups.push(Group {
			label: "spatial".to_owned(),
			params: spatial_params,
			lr: config.train.learning_rate,
			initial_lr: config.train.learning_rate,
			weight_decay: config.train.weight_decay,
		});
	}
	let mut optimizer = AdamW::new(groups);
	let schedule = Schedule::Cosine {
		warmup_steps: config.train.warmup_steps as i64,
		max_steps: config.train.max_steps as i64,
	};
	let mut scheduler = LambdaLr::new(&mut optimizer, schedule);

	let output_dir = PathBuf::from(&config.train.output_dir);
	std::fs::create_dir_all(&output_dir)?;

	let autocast_kind = if config.train.bf16 && device.is_cuda() {
		Some(Kind::BFloat16)
	} else {
		None
	};
	let byte_window = config.model.byte_window as usize;
	let max_seq_len = config.data.max_seq_len;
	let max_hard = config.data.max_hard_negatives;
	let matryoshka_dims = config.model.effective_matryoshka_dims();

	let mut rng = SplitMix64::new(config.train.seed);
	let mut order: Vec<usize> = (0..pairs.len()).collect();
	rng.shuffle(&mut order);
	let mut cursor = 0usize;

	let mut initial_loss = 0.0f64;
	let mut final_loss = 0.0f64;
	let mut spatial_hard_negs_mined = 0usize;

	for step in 1..=config.train.max_steps {
		let bsz = config.train.batch_size;
		let mut batch: Vec<&SpanPairRecord> = Vec::with_capacity(bsz);
		for _ in 0..bsz {
			if cursor >= order.len() {
				rng.shuffle(&mut order);
				cursor = 0;
			}
			batch.push(&pairs[order[cursor]]);
			cursor += 1;
		}

		let query_texts: Vec<&str> = batch.iter().map(|r| r.query.as_str()).collect();
		let pos_texts: Vec<&str> = batch.iter().map(|r| r.positive.as_str()).collect();

		let (q_bytes, q_mask) = encode_texts_to_tensors(&query_texts, max_seq_len, byte_window, device);
		let (p_bytes, p_mask) = encode_texts_to_tensors(&pos_texts, max_seq_len, byte_window, device);

		let mut row_negatives: Vec<Vec<&str>> = Vec::with_capacity(bsz);
		if max_hard > 0 {
			for rec in &batch {
				let mut negs: Vec<&str> = Vec::with_capacity(max_hard);
				let mut seen: HashSet<String> = HashSet::with_capacity(max_hard + 2);
				seen.insert(rec.query.trim().to_lowercase());
				seen.insert(rec.positive.trim().to_lowercase());

				// Reserve one slot for a < radius_km distinct-group_id spatial hard negative when available.
				if let Some(grid) = &spatial_grid {
					let mined = grid.mine_nearby(
						rec,
						&pairs,
						config.train.spatial_hard_neg_radius_km,
						&mut seen,
						1,
						&mut rng,
					);
					spatial_hard_negs_mined += mined.len();
					negs.extend(mined);
				}

				for neg in &rec.negatives {
					if negs.len() >= max_hard {
						break;
					}
					let trimmed = neg.trim();
					if trimmed.is_empty() {
						continue;
					}
					if seen.insert(trimmed.to_lowercase()) {
						negs.push(trimmed);
					}
				}

				// Fill any remaining hard-negative slots with additional < radius_km spatial neighbors.
				if negs.len() < max_hard {
					if let Some(grid) = &spatial_grid {
						let extra = grid.mine_nearby(
							rec,
							&pairs,
							config.train.spatial_hard_neg_radius_km,
							&mut seen,
							max_hard - negs.len(),
							&mut rng,
						);
						spatial_hard_negs_mined += extra.len();
						negs.extend(extra);
					}
				}

				row_negatives.push(negs);
			}
		}

		let max_row_negs = row_negatives.iter().map(Vec::len).max().unwrap_or(0);

		let hard_inputs = if max_row_negs > 0 {
			let mut neg_texts: Vec<&str> = Vec::with_capacity(bsz * max_row_negs);
			let mut neg_valid: Vec<i64> = Vec::with_capacity(bsz * max_row_negs);
			for negs in &row_negatives {
				for slot in 0..max_row_negs {
					if let Some(&neg) = negs.get(slot) {
						neg_texts.push(neg);
						neg_valid.push(1);
					} else {
						neg_texts.push(" ");
						neg_valid.push(0);
					}
				}
			}
			let (n_bytes, n_mask) = encode_texts_to_tensors(&neg_texts, max_seq_len, byte_window, device);
			let valid_mask = Tensor::from_slice(&neg_valid)
				.view([bsz as i64, max_row_negs as i64])
				.to_device(device);
			Some((n_bytes, n_mask, valid_mask))
		} else {
			None
		};

		let spatial_inputs = if spatial_mlp.is_some() {
			let geo_indices: Vec<usize> = batch
				.iter()
				.enumerate()
				.filter_map(|(i, r)| r.coord().map(|_| i))
				.collect();
			if geo_indices.len() >= 2 {
				let (false_neg_mask, any_valid_neg) = build_spatial_false_neg_mask(&batch, &geo_indices, device);
				if any_valid_neg {
					let coords: Vec<(f64, f64)> = geo_indices
						.iter()
						.map(|&i| batch[i].coord().expect("filtered above"))
						.collect();
					let geo_feats = encode_sphere2vec_batch(&coords, device);
					let idx_i64: Vec<i64> = geo_indices.iter().map(|&i| i as i64).collect();
					let idx_tensor = Tensor::from_slice(&idx_i64).to_device(device);
					Some((idx_tensor, geo_feats, false_neg_mask))
				} else {
					None
				}
			} else {
				None
			}
		} else {
			None
		};

		optimizer.zero_grad();
		let loss = {
			let _guard = autocast_kind.map(|k| Autocast::enter(device, k));
			let q_emb = model.forward(&q_bytes, &q_mask)?;
			let p_emb = model.forward(&p_bytes, &p_mask)?;
			let hard_emb = match &hard_inputs {
				Some((n_bytes, n_mask, valid_mask)) => {
					let flat = model.forward(n_bytes, n_mask)?;
					let shaped = flat.view([bsz as i64, max_row_negs as i64, config.model.embedding_dim]);
					Some((shaped, valid_mask.shallow_clone()))
				}
				None => None,
			};
			let hard_ref = hard_emb.as_ref().map(|(e, m)| (e, m));
			let text_loss =
				matryoshka_infonce_loss(&q_emb, &p_emb, hard_ref, &matryoshka_dims, config.train.temperature);

			if let (Some(mlp), Some((idx_tensor, geo_feats, false_neg_mask))) = (&spatial_mlp, &spatial_inputs) {
				let geo_emb = mlp.forward(geo_feats);
				let q_geo = q_emb.index_select(0, idx_tensor);
				let p_geo = p_emb.index_select(0, idx_tensor);
				let loss_q_geo = masked_spatial_matryoshka_infonce_loss(
					&q_geo,
					&geo_emb,
					false_neg_mask,
					&matryoshka_dims,
					config.train.temperature,
				);
				let loss_p_geo = masked_spatial_matryoshka_infonce_loss(
					&p_geo,
					&geo_emb,
					false_neg_mask,
					&matryoshka_dims,
					config.train.temperature,
				);
				let spatial_loss = (loss_q_geo + loss_p_geo) * 0.5;
				text_loss + spatial_loss * config.train.spatial_loss_weight
			} else {
				text_loss
			}
		};

		let loss_val = loss.double_value(&[]);
		if !loss_val.is_finite() {
			return Err(fail!("non-finite loss at step {step}: {loss_val}"));
		}
		if step == 1 {
			initial_loss = loss_val;
		}
		final_loss = loss_val;

		loss.backward();
		if config.train.max_grad_norm > 0.0 {
			let refs: Vec<&Tensor> = params_refs.iter().collect();
			let _ = clip_grad_norm(&refs, config.train.max_grad_norm)?;
		}
		optimizer.step()?;
		scheduler.step(&mut optimizer);

		if step == 1
			|| step == config.train.max_steps
			|| (config.train.log_every_steps > 0 && step % config.train.log_every_steps == 0)
		{
			let lr = scheduler.get_last_lr().first().copied().unwrap_or(0.0);
			println!(
				"[span-embed] step {step}/{} loss={loss_val:.4} lr={lr:.6e}",
				config.train.max_steps
			);
		}

		let is_save = step == config.train.max_steps
			|| (config.train.save_every_steps > 0 && step % config.train.save_every_steps == 0);
		if is_save {
			let ckpt_dir = output_dir.join(format!("step-{step:06}"));
			model.save(&ckpt_dir)?;
			let metrics = json!({
				"step": step,
				"loss": loss_val,
				"parameter_count": param_count,
				"pair_count": pairs.len(),
				"pairs_with_coordinates": pairs_with_coordinates,
				"spatial_hard_negs_mined": spatial_hard_negs_mined,
			});
			std::fs::write(
				ckpt_dir.join("metrics.json"),
				serde_json::to_string_pretty(&metrics)? + "\n",
			)?;
			println!("[save] checkpoint step-{step:06}");
		}
	}

	let final_dir = output_dir.join("final");
	model.save(&final_dir)?;
	let summary = SpanEmbedTrainSummary {
		steps: config.train.max_steps,
		pair_count: pairs.len(),
		pairs_with_coordinates,
		spatial_hard_negs_mined,
		parameter_count: param_count,
		initial_loss,
		final_loss,
		final_checkpoint_dir: final_dir.clone(),
	};
	std::fs::write(
		final_dir.join("metrics.json"),
		serde_json::to_string_pretty(&summary)? + "\n",
	)?;
	println!(
		"[span-embed] done steps={} initial_loss={:.4} final_loss={:.4} checkpoint={}",
		summary.steps,
		summary.initial_loss,
		summary.final_loss,
		final_dir.display()
	);
	Ok(summary)
}

#[cfg(test)]
mod tests {
	use super::*;
	use tempfile::tempdir;

	fn write_synthetic_pairs(path: &Path) {
		let rows = [
			("Ku'damm", "Kurfürstendamm", vec!["Kudorfstrasse", "Karl-Marx-Allee"]),
			("Redmund WA", "Redmond WA", vec!["Bellevue WA", "Kirkland WA"]),
			("Москва", "Moscow", vec!["Minsk", "Kazan"]),
			("서울특별시", "Seoul", vec!["Busan", "Incheon"]),
			("東京都", "Tokyo", vec!["Osaka", "Kyoto"]),
			(
				"15860 NE One Microwsoft",
				"15860 NE One Microsoft Way",
				vec!["15860 NE Oak Ave", "15860 SW Main St"],
			),
			("München", "Munich", vec!["Münster", "Mainz"]),
			("القاهرة", "Cairo", vec!["Alexandria", "Giza"]),
		];
		let mut lines = Vec::new();
		for (i, (q, p, negs)) in rows.iter().enumerate() {
			lines.push(
				serde_json::to_string(&json!({
					"pairID": format!("syn:{i}"),
					"groupID": format!("grp:{i}"),
					"query": q,
					"positive": p,
					"negatives": negs,
					"source": "synthetic-test",
					"license": "CC0-1.0",
					"country": "ZZ",
					"script": "Latin",
				}))
				.unwrap(),
			);
		}
		std::fs::write(path, lines.join("\n") + "\n").unwrap();
	}

	#[test]
	fn refuses_init_from_checkpoint() {
		let cfg = SpanEmbedRunConfig {
			model: SpanEmbedSpec::default(),
			data: SpanEmbedDataConfig {
				pairs_path: "pairs.jsonl".to_owned(),
				manifest_path: None,
				max_seq_len: 32,
				max_hard_negatives: 2,
			},
			train: SpanEmbedTrainConfig {
				output_dir: "out".to_owned(),
				max_steps: 2,
				batch_size: 4,
				learning_rate: 1e-3,
				warmup_steps: 0,
				weight_decay: 0.0,
				temperature: 0.05,
				max_grad_norm: 1.0,
				seed: 7,
				save_every_steps: 2,
				log_every_steps: 1,
				bf16: false,
				init_from: Some("/mnt/mw/models/v13.1.0".to_owned()),
				spatial_loss_weight: 0.0,
				spatial_hidden_dim: 128,
				spatial_hard_neg_radius_km: 1.0,
			},
		};
		let err = cfg.checked().unwrap_err().to_string();
		assert!(err.contains("from scratch"), "unexpected error: {err}");
	}

	#[test]
	fn cpu_train_embed_reduces_loss_and_writes_checkpoint() {
		let dir = tempdir().unwrap();
		let pairs_path = dir.path().join("pairs.jsonl");
		write_synthetic_pairs(&pairs_path);
		let out_dir = dir.path().join("run");

		let cfg = SpanEmbedRunConfig {
			model: SpanEmbedSpec {
				hidden_size: 32,
				num_hidden_layers: 1,
				num_attention_heads: 2,
				intermediate_size: 64,
				max_position_embeddings: 32,
				hidden_dropout_prob: 0.0,
				byte_embed_dim: 16,
				byte_kernel_sizes: vec![1, 3],
				byte_window: 16,
				use_rel_pos_bias: true,
				rel_pos_max_dist: 8,
				embedding_dim: 16,
				embedding_l2_norm: true,
				matryoshka_dims: vec![8, 16],
			},
			data: SpanEmbedDataConfig {
				pairs_path: pairs_path.to_string_lossy().into_owned(),
				manifest_path: None,
				max_seq_len: 24,
				max_hard_negatives: 2,
			},
			train: SpanEmbedTrainConfig {
				output_dir: out_dir.to_string_lossy().into_owned(),
				max_steps: 6,
				batch_size: 8,
				learning_rate: 5e-3,
				warmup_steps: 1,
				weight_decay: 0.0,
				temperature: 0.1,
				max_grad_norm: 1.0,
				seed: 42,
				save_every_steps: 6,
				log_every_steps: 3,
				bf16: false,
				init_from: None,
				spatial_loss_weight: 0.0,
				spatial_hidden_dim: 128,
				spatial_hard_neg_radius_km: 1.0,
			},
		};

		let summary = train_embed(&cfg, Device::Cpu).expect("train_embed on cpu");
		assert_eq!(summary.steps, 6);
		assert_eq!(summary.pair_count, 8);
		assert_eq!(summary.pairs_with_coordinates, 0);
		assert_eq!(summary.spatial_hard_negs_mined, 0);
		assert!(summary.final_checkpoint_dir.join("model.safetensors").is_file());
		assert!(summary.final_checkpoint_dir.join("config.json").is_file());
		assert!(
			summary.final_loss < summary.initial_loss,
			"expected loss to decrease: initial={} final={}",
			summary.initial_loss,
			summary.final_loss
		);
	}

	#[test]
	fn cpu_addressbind_spatial_infonce_mines_sub_km_negatives_and_loads_strict() {
		let dir = tempdir().unwrap();
		let pairs_path = dir.path().join("spatial_pairs.jsonl");
		// Includes adjacent < 1 km distinct-group premises (10 Downing St vs 11 Downing St ~20 m apart),
		// a < 10 m same-location duplicate to exercise false-negative masking, distant cities, and a null-coord row.
		let rows = [
			(
				"grp:downing10",
				"10 Downng St SW1A",
				"10 Downing St SW1A",
				Some((51.50336, -0.12762)),
			),
			(
				"grp:downing10",
				"No 10 Downing SW1A",
				"10 Downing St SW1A",
				Some((51.50337, -0.12762)),
			),
			(
				"grp:downing11",
				"11 Downng St SW1A",
				"11 Downing St SW1A",
				Some((51.50352, -0.12762)),
			),
			(
				"grp:whitehall",
				"70 Whitehal SW1A",
				"70 Whitehall SW1A",
				Some((51.50390, -0.12680)),
			),
			(
				"grp:redmond",
				"15860 NE One Microwsoft",
				"15860 NE One Microsoft Way",
				Some((47.6740, -122.1215)),
			),
			(
				"grp:redmond_near",
				"15870 NE One Main",
				"15870 NE One Main St",
				Some((47.6746, -122.1210)),
			),
			("grp:tokyo", "東京都渋谷区", "Shibuya Tokyo", Some((35.6595, 139.7004))),
			("grp:no_coord", "München", "Munich", None),
		];
		let mut lines = Vec::new();
		for (i, (grp, q, p, coord)) in rows.iter().enumerate() {
			let mut obj = json!({
				"pairID": format!("sp:{i}"),
				"groupID": grp,
				"query": q,
				"positive": p,
				"negatives": [],
				"source": "synthetic-spatial",
				"license": "CC0-1.0",
				"country": "GB",
				"script": "Latin",
			});
			if let Some((lat, lon)) = coord {
				obj["lat"] = json!(lat);
				obj["lon"] = json!(lon);
			}
			lines.push(serde_json::to_string(&obj).unwrap());
		}
		std::fs::write(&pairs_path, lines.join("\n") + "\n").unwrap();

		let out_dir = dir.path().join("spatial-run");
		let cfg = SpanEmbedRunConfig {
			model: SpanEmbedSpec {
				hidden_size: 32,
				num_hidden_layers: 1,
				num_attention_heads: 2,
				intermediate_size: 64,
				max_position_embeddings: 32,
				hidden_dropout_prob: 0.0,
				byte_embed_dim: 16,
				byte_kernel_sizes: vec![1, 3],
				byte_window: 16,
				use_rel_pos_bias: true,
				rel_pos_max_dist: 8,
				embedding_dim: 16,
				embedding_l2_norm: true,
				matryoshka_dims: vec![8, 16],
			},
			data: SpanEmbedDataConfig {
				pairs_path: pairs_path.to_string_lossy().into_owned(),
				manifest_path: None,
				max_seq_len: 24,
				max_hard_negatives: 2,
			},
			train: SpanEmbedTrainConfig {
				output_dir: out_dir.to_string_lossy().into_owned(),
				max_steps: 8,
				batch_size: 8,
				learning_rate: 5e-3,
				warmup_steps: 1,
				weight_decay: 0.0,
				temperature: 0.1,
				max_grad_norm: 1.0,
				seed: 7,
				save_every_steps: 8,
				log_every_steps: 4,
				bf16: false,
				init_from: None,
				spatial_loss_weight: 0.25,
				spatial_hidden_dim: 32,
				spatial_hard_neg_radius_km: 1.0,
			},
		};

		let summary = train_embed(&cfg, Device::Cpu).expect("AddressBind train_embed on cpu");
		assert_eq!(summary.pair_count, 8);
		assert_eq!(summary.pairs_with_coordinates, 7);
		assert!(
			summary.spatial_hard_negs_mined > 0,
			"expected < 1 km spatial hard-negative mining to activate"
		);
		assert!(
			summary.final_loss < summary.initial_loss,
			"expected AddressBind loss to decrease: initial={} final={}",
			summary.initial_loss,
			summary.final_loss
		);

		// Strict load verifies `spatial_store` parameters did not leak into `model.safetensors`.
		let mut reloaded =
			SpanEmbedEncoder::from_pretrained(&summary.final_checkpoint_dir).expect("strict load of model.safetensors");
		reloaded.mode = Mode::Eval;
		let (bytes, mask) = encode_texts_to_tensors(&["10 Downing St SW1A", "11 Downing St SW1A"], 24, 16, Device::Cpu);
		let emb = reloaded.forward(&bytes, &mask).expect("reloaded forward");
		assert_eq!(emb.size(), [2, 16]);
		let norms: Vec<f32> = Vec::try_from(
			emb.pow_tensor_scalar(2.0)
				.sum_dim_intlist(&[-1i64][..], false, None)
				.sqrt(),
		)
		.unwrap();
		for n in norms {
			assert!((n - 1.0).abs() < 1e-5, "expected unit norm after reload, got {n}");
		}
	}

	#[test]
	fn read_span_pairs_rejects_partial_or_out_of_range_coords() {
		let dir = tempdir().unwrap();
		let partial = dir.path().join("partial.jsonl");
		std::fs::write(
			&partial,
			serde_json::to_string(&json!({
				"pairID": "p1",
				"groupID": "g1",
				"query": "a",
				"positive": "b",
				"lat": 51.5,
			}))
			.unwrap() + "\n",
		)
		.unwrap();
		assert!(read_span_pairs(&partial).is_err());

		let invalid = dir.path().join("invalid.jsonl");
		std::fs::write(
			&invalid,
			serde_json::to_string(&json!({
				"pairID": "p2",
				"groupID": "g2",
				"query": "a",
				"positive": "b",
				"lat": 95.0,
				"lon": 0.0,
			}))
			.unwrap() + "\n",
		)
		.unwrap();
		assert!(read_span_pairs(&invalid).is_err());
	}
}
