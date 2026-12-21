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
use std::io::BufRead;
use std::path::{Path, PathBuf};
use tch::{Device, Kind, Tensor};
use trainer_model::autocast::Autocast;
use trainer_model::layers::Mode;
use trainer_model::span_embed::{SpanEmbedEncoder, SpanEmbedSpec};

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
}

/// Summary returned when `train_embed` completes.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SpanEmbedTrainSummary {
	pub steps: usize,
	pub pair_count: usize,
	pub parameter_count: i64,
	pub initial_loss: f64,
	pub final_loss: f64,
	pub final_checkpoint_dir: PathBuf,
}

/// Reads a JSONL file of [`SpanPairRecord`] entries, rejecting blank queries or positives.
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

	tch::manual_seed(config.train.seed as i64);
	let mut model = SpanEmbedEncoder::new(config.model.clone())?;
	model.to_device(device);
	model.mode = Mode::Train;

	let param_count = model.parameter_count();
	let trainable = model.store.parameters();
	let params_refs: Vec<Tensor> = trainable.iter().map(|(_, t)| t.shallow_clone()).collect();
	let groups = vec![Group {
		label: "base".to_owned(),
		params: trainable,
		lr: config.train.learning_rate,
		initial_lr: config.train.learning_rate,
		weight_decay: config.train.weight_decay,
	}];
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

		let max_row_negs = if max_hard == 0 {
			0
		} else {
			batch.iter().map(|r| r.negatives.len().min(max_hard)).max().unwrap_or(0)
		};

		let hard_inputs = if max_row_negs > 0 {
			let mut neg_texts: Vec<&str> = Vec::with_capacity(bsz * max_row_negs);
			let mut neg_valid: Vec<i64> = Vec::with_capacity(bsz * max_row_negs);
			for rec in &batch {
				for slot in 0..max_row_negs {
					if let Some(neg) = rec.negatives.get(slot).filter(|s| !s.trim().is_empty()) {
						neg_texts.push(neg.as_str());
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
			matryoshka_infonce_loss(&q_emb, &p_emb, hard_ref, &matryoshka_dims, config.train.temperature)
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
			},
		};

		let summary = train_embed(&cfg, Device::Cpu).expect("train_embed on cpu");
		assert_eq!(summary.steps, 6);
		assert_eq!(summary.pair_count, 8);
		assert!(summary.final_checkpoint_dir.join("model.safetensors").is_file());
		assert!(summary.final_checkpoint_dir.join("config.json").is_file());
		assert!(
			summary.final_loss < summary.initial_loss,
			"expected loss to decrease: initial={} final={}",
			summary.initial_loss,
			summary.final_loss
		);
	}
}
