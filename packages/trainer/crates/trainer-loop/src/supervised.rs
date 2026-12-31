// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The supervised run: `train/trainer.py`'s `train`, `train/setup.py`, and `train/loop.py`'s optimizer loop.
//!
//! `step` counts optimizer steps, not micro-batches, so it lines up with `train.max_steps` whatever
//! `grad_accum_steps` is. A resumed run skips the `resume_step * accum` batches its predecessors trained on.

use crate::batch::{RunEncoder, TensorBatch};
use crate::callbacks::{Callback, Checkpointer, Console, CsvMetrics, StepView};
use crate::captured::{
	capture_refusal, length_buckets, CaptureRun, CaptureSettings, CapturedStep, StepPath, WARMUP_STEPS,
};
use crate::checkpoint::{
	checkpoint_extras, find_latest_checkpoint, read_resume_state, restore_generators, resume_drift, save_checkpoint,
	RNG_STATE, TRAINING_COMPLETE,
};
use crate::config::{sampler_config, DataFiles, RunConfig};
use crate::fisher::{EwcPenalty, FisherAccumulator};
use crate::length_bucket::{LengthBucketPool, DEFAULT_POOL_BATCHES};
use crate::metrics::{
	cross_pollution_ragged, outcome_metrics, per_locale_tag_f1_ragged, token_f1, Metrics, EXTRA_EVAL_COLUMNS,
};
use crate::noise::{apply_curricula, Curricula};
use crate::optim::{build_groups, clip_grad_norm, AdamW};
use crate::prefetch::{resolve_prefetch_workers, run_ordered_prefetch};
use crate::realized::RealizedRows;
use crate::schedules::{restamp_resume_lrs, LambdaLr, Schedule};
use crate::startup::Startup;
use crate::{fail, Result};
use mtf_sampler::{CancelToken, Sampler, SamplerConfig, TrainingBatches};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::time::Instant;
use tch::{Device, Kind, Tensor};
use trainer_model::autocast::Autocast;
use trainer_model::layers::Mode;
use trainer_model::{CoarseEncoder, EncoderSpec};

/// How the configured precision reaches the model.
#[derive(Clone, Copy, Debug)]
pub struct Precision {
	pub autocast: Option<Kind>,
	pub accum: i64,
}

/// `resolve_precision`: bf16 on an NVIDIA device runs under autocast with fp32 parameters; the CPU runs fp32.
///
/// `autocast_on_cpu` asks for the CPU autocast the staged comparison runs; the Python trainer never autocasts
/// on the CPU. The parameter cast that fp16 and ROCm bf16 take in Python is retired: fp16 on a CUDA device is
/// refused, and the trainer links CPU or CUDA libtorch only, so it has no ROCm device.
pub fn resolve_precision(run: &RunConfig, device: Device, autocast_on_cpu: bool) -> Result<Precision> {
	let accum = run.train_i64("grad_accum_steps")?.max(1);
	let precision = run.train_str("precision")?;
	let kind = match precision.as_str() {
		"bf16" => Some(Kind::BFloat16),
		"fp16" if device.is_cuda() => Some(Kind::Half),
		_ => None,
	};
	match (kind, device) {
		(None, _) => Ok(Precision { autocast: None, accum }),
		(Some(Kind::BFloat16), Device::Cuda(_)) => Ok(Precision {
			autocast: Some(Kind::BFloat16),
			accum,
		}),
		(Some(k), Device::Cpu) if autocast_on_cpu => Ok(Precision {
			autocast: Some(k),
			accum,
		}),
		(Some(_), Device::Cpu) => Ok(Precision { autocast: None, accum }),
		(Some(k), _) => Err(fail!(
			"train.precision={precision:?} on {device:?} cast the parameters to {k:?} in the Python trainer, with no \
			 gradient scaler; the Rust trainer retires that cast, so use bf16, which runs under autocast with fp32 \
			 parameters"
		)),
	}
}

/// The run's device: the first CUDA device when there is one.
pub fn device() -> Device {
	Device::cuda_if_available()
}

/// `build_model`: the encoder a run's config describes, built from the global generator.
pub fn build_model(run: &RunConfig, encoder: &RunEncoder) -> Result<CoarseEncoder> {
	let labels = encoder.labels()?;
	let spec = EncoderSpec::from_model_section(
		&run.model,
		encoder.vocab_size,
		encoder.pad_id,
		encoder.char_vocab_size,
		&labels,
		&encoder.label_set,
		encoder.schema.locale_countries.len() as i64,
		encoder.address_systems.count(),
		&encoder.conventions,
	)?;
	let spec = if encoder.byte_window > 0 {
		spec.with_byte_window(encoder.byte_window)?
	} else {
		spec
	};
	let spec = match &encoder.grammar_families {
		Some(gf) => spec.with_grammar_families(&gf.system_to_family_table(encoder.address_systems.count()))?,
		None => spec,
	};
	let spec = match &encoder.outcomes {
		Some(o) => spec.with_outcome_classes(&o.hint_classes, &o.head_classes, &o.definitions)?,
		None => spec,
	};
	Ok(CoarseEncoder::new(spec)?)
}

/// `load_or_build_model`.
pub fn load_or_build_model(run: &RunConfig, encoder: &RunEncoder, resume_from: Option<&Path>) -> Result<CoarseEncoder> {
	if let Some(dir) = resume_from {
		println!("resuming from {}", dir.display());
		return Ok(CoarseEncoder::from_pretrained(dir, encoder.defaults())?);
	}
	let model = build_model(run, encoder)?;
	let init_from = run.train_str("init_from")?;
	if !init_from.is_empty() {
		init_from_checkpoint(&model, Path::new(&init_from))?;
	}
	let reinit = run.train_strings("reinit_label_rows")?;
	if !reinit.is_empty() {
		if init_from.is_empty() {
			return Err(fail!("train.reinit_label_rows requires train.init_from"));
		}
		reinit_label_rows(&model, &reinit)?;
	}
	Ok(model)
}

/// `train.init_from`: every tensor of the checkpoint at `dir` copied into the freshly built model.
///
/// The checkpoint must hold exactly the model's tensors. A tensor the model has and the checkpoint lacks would keep
/// its fresh initialization, and a tensor only the checkpoint holds would be dropped, and either means the
/// checkpoint was trained with another model config.
pub fn init_from_checkpoint(model: &CoarseEncoder, dir: &Path) -> Result<()> {
	let tensors = trainer_model::checkpoint::read_model_tensors(dir)?;
	let (missing, unexpected) = model.store.load(&tensors, false)?;
	if !missing.is_empty() || !unexpected.is_empty() {
		return Err(fail!(
			"train.init_from={} does not match the model the config builds: {} tensors missing {missing:?}, {} \
			 unexpected {unexpected:?}",
			dir.display(),
			missing.len(),
			unexpected.len()
		));
	}
	println!(
		"[init_from] loaded all {} encoder tensors from {}",
		tensors.len(),
		dir.display()
	);
	Ok(())
}

/// `reinit_label_rows`: the selected labels' classifier rows set to the mean of the live rows.
fn reinit_label_rows(model: &CoarseEncoder, labels: &[String]) -> Result<()> {
	let rows: Vec<i64> = labels
		.iter()
		.map(|l| {
			model
				.spec
				.id_to_label
				.iter()
				.position(|x| x == l)
				.map(|i| i as i64)
				.ok_or_else(|| fail!("reinit_label_rows names an unknown label {l}"))
		})
		.collect::<Result<_>>()?;
	let weight = model.store.get("classifier.weight")?;
	let bias = model.store.get("classifier.bias")?;
	tch::no_grad(|| {
		let live: Vec<i64> = (0..weight.size()[0]).filter(|i| !rows.contains(i)).collect();
		let live = Tensor::from_slice(&live);
		let mean_w = weight.index_select(0, &live).mean_dim(&[0i64][..], false, None);
		let mean_b = bias.index_select(0, &live).mean(None);
		for &i in &rows {
			weight.get(i).copy_(&mean_w);
			bias.get(i).copy_(&mean_b);
		}
	});
	println!("[reinit_label_rows] rows {rows:?} ← live-row mean ({labels:?})");
	Ok(())
}

/// `apply_freezes`.
pub fn apply_freezes(run: &RunConfig, model: &CoarseEncoder) -> Result<()> {
	let params = model.store.parameters();
	let freeze_tokens = run.train_bool("freeze_token_embeddings")?;
	if freeze_tokens {
		let mut frozen = 0;
		for (n, p) in &params {
			if n.contains("token_embeddings") {
				let _ = p.set_requires_grad(false);
				frozen += 1;
			}
		}
		if frozen == 0 {
			return Err(fail!(
				"freeze_token_embeddings=True but no token_embeddings params found"
			));
		}
	}
	let prefixes = run.train_strings("trainable_only_prefixes")?;
	if !prefixes.is_empty() {
		if freeze_tokens {
			return Err(fail!(
				"train.trainable_only_prefixes is mutually exclusive with freeze_token_embeddings — \
				 combining them makes setting attribution ambiguous"
			));
		}
		for (n, p) in &params {
			let _ = p.set_requires_grad(prefixes.iter().any(|x| n.starts_with(x)));
		}
		if !params.iter().any(|(_, p)| p.requires_grad()) {
			return Err(fail!("train.trainable_only_prefixes={prefixes:?} matched no params"));
		}
	}
	Ok(())
}

/// `build_optimization`: the groups, the schedule, and the config's rates for a resume's restamp.
pub fn build_optimization(run: &RunConfig, model: &CoarseEncoder) -> Result<(AdamW, LambdaLr, Vec<f64>)> {
	let trainable: Vec<(String, Tensor)> = model
		.store
		.parameters()
		.into_iter()
		.filter(|(_, p)| p.requires_grad())
		.collect();
	let groups = build_groups(
		trainable,
		run.train_f64("learning_rate")?,
		run.train_f64("weight_decay")?,
		run.train_opt_f64("span_head_learning_rate")?,
		run.train_opt_f64("classifier_learning_rate")?,
	)?;
	let live: Vec<f64> = groups.iter().map(|g| g.lr).collect();
	let mut optim = AdamW::new(groups);
	println!("optimizer kernel={:?}", optim.kernel());
	let schedule = Schedule::from_config(
		&run.train_str("lr_schedule")?,
		run.train_i64("warmup_steps")?,
		run.train_i64("max_steps")?,
		run.train_opt_i64("cooldown_start_step")?,
	)?;
	let scheduler = LambdaLr::new(&mut optim, schedule);
	Ok((optim, scheduler, live))
}

/// `restore_training_state`: the optimizer, the step and the schedule of a checkpoint, then the restamp.
pub fn restore_training_state(
	run: &RunConfig,
	resume_from: &Path,
	optim: &mut AdamW,
	scheduler: &mut LambdaLr,
	live: &[f64],
) -> Result<i64> {
	let (resume_step, state) = read_resume_state(resume_from)?;
	optim.load(resume_from)?;
	let drift = resume_drift(&run.config, &state["config"]);
	if drift.is_empty() {
		println!("[resume-drift] none — live config matches the checkpoint's stamped state");
	} else {
		println!(
			"[resume-drift] {} config field(s) differ from the checkpoint's stamped state:",
			drift.len()
		);
		for line in drift {
			println!("  ! {line}");
		}
	}
	if resume_from.join("scheduler.json").is_file() {
		scheduler.load(resume_from)?;
	} else {
		for _ in 0..resume_step {
			scheduler.step(optim);
		}
	}
	for line in restamp_resume_lrs(optim, scheduler, live)? {
		println!("{line}");
	}
	println!("resumed at step={resume_step}");
	Ok(resume_step)
}

/// `write_corpus_record`: `CORPUS.json`, the corpus directory with its MANIFEST's sha256 and version.
pub fn write_corpus_record(corpus_dir: &str, out: &Path) -> Result<()> {
	let manifest = Path::new(corpus_dir).join("MANIFEST.json");
	let record = if manifest.is_file() {
		let bytes = std::fs::read(&manifest)?;
		let parsed: Value = serde_json::from_slice(&bytes)?;
		json!({
			"corpus_dir": corpus_dir,
			"manifest_sha256": Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect::<String>(),
			"corpus_version": parsed.get("corpus_version").cloned().unwrap_or(Value::Null),
		})
	} else {
		json!({ "corpus_dir": corpus_dir, "manifest_sha256": null, "corpus_version": null })
	};
	std::fs::write(out.join("CORPUS.json"), serde_json::to_string_pretty(&record)? + "\n")?;
	Ok(())
}

/// The validation draw, encoded once and replayed at every evaluation (`ValidationDraw`).
pub struct ValidationDraw {
	batches: Option<Vec<TensorBatch>>,
}

impl ValidationDraw {
	pub fn new() -> Self {
		Self { batches: None }
	}

	fn batches(
		&mut self,
		sampler: &SamplerConfig,
		encoder: &RunEncoder,
		seed: i128,
		rows: Option<u64>,
		batch_size: usize,
	) -> Result<&[TensorBatch]> {
		if self.batches.is_none() {
			let mut s = Sampler::open(sampler, "val", seed, rows)?;
			let mut out = Vec::new();
			while let Some(rows) = s.next_batch(batch_size)? {
				let encoded = encoder.encode(&rows)?;
				let width = encoded.longest_width();
				out.push(encoded.trimmed(width).trimmed_byte_width());
			}
			self.batches = Some(out);
		}
		Ok(self.batches.as_deref().expect("set above"))
	}
}

impl Default for ValidationDraw {
	fn default() -> Self {
		Self::new()
	}
}

/// `_eval_val`: mean loss, per-term losses, token F1, cross-pollution, per-locale F1, and auxiliary head accuracies
/// (`locale_acc`, `address_system_acc`, `grammar_acc`, `outcome_acc`, `outcome_f1.<cls>`) over the validation draw.
pub fn evaluate(
	model: &mut CoarseEncoder,
	batches: &[TensorBatch],
	labels: &[String],
	locales: &[String],
) -> Result<Metrics> {
	evaluate_with_autocast(model, batches, labels, locales, None)
}

/// Runs validation under optional `autocast`, accumulating scalar losses and prediction chunks on device so only one
/// device-to-host transfer runs per output head at the end of the draw.
pub fn evaluate_with_autocast(
	model: &mut CoarseEncoder,
	batches: &[TensorBatch],
	labels: &[String],
	locales: &[String],
	autocast: Option<Kind>,
) -> Result<Metrics> {
	model.mode = Mode::Eval;
	let device = model.device();
	let mut loss_total = Tensor::zeros([], (Kind::Double, device));
	let (mut seen, mut rows) = (0usize, 0i64);
	let (mut golds, mut locale_ids, mut row_lengths) = (Vec::new(), Vec::new(), Vec::new());
	let (mut sys_ids, mut grammar_ids, mut outcome_ids) = (Vec::new(), Vec::new(), Vec::new());
	let (mut pred_chunks, mut locale_pred_chunks) = (Vec::new(), Vec::new());
	let (mut sys_pred_chunks, mut grammar_pred_chunks, mut outcome_pred_chunks) = (Vec::new(), Vec::new(), Vec::new());
	let mut term_totals: std::collections::BTreeMap<&'static str, (Tensor, usize)> = std::collections::BTreeMap::new();
	for batch in batches {
		let b = batch.to_device(device);
		let out = tch::no_grad(|| -> Result<_> {
			let _guard = autocast.map(|k| Autocast::enter(device, k)).transpose()?;
			Ok(model.forward(&b.inputs())?)
		})?;
		let loss = out
			.loss
			.ok_or_else(|| fail!("the validation forward returned no loss"))?;
		let _ = loss_total.g_add_(&loss.detach().to_kind(Kind::Double));
		for (name, val) in &out.terms {
			let entry = term_totals
				.entry(*name)
				.or_insert_with(|| (Tensor::zeros([], (Kind::Double, device)), 0));
			let _ = entry.0.g_add_(&val.detach().to_kind(Kind::Double));
			entry.1 += 1;
		}
		seen += 1;
		let batch_rows = batch.rows();
		rows += batch_rows;
		let seq = batch.labels.size()[1] as usize;
		row_lengths.resize(row_lengths.len() + batch_rows as usize, seq);
		pred_chunks.push(out.logits.argmax(-1, false).view([-1]));
		// Labels and row-level ids already reside on CPU, so avoid a redundant device-to-host copy.
		golds.extend(Vec::<i64>::try_from(batch.labels.view([-1]))?);
		locale_ids.extend(Vec::<i64>::try_from(batch.locale_ids.view([-1]))?);
		if let Some(ll) = out.locale_logits {
			locale_pred_chunks.push(ll.argmax(-1, false).view([-1]));
		}
		if let Some(sl) = out.address_system_logits {
			sys_ids.extend(Vec::<i64>::try_from(batch.address_system_ids.view([-1]))?);
			sys_pred_chunks.push(sl.argmax(-1, false).view([-1]));
		}
		if let (Some(gl), Some(gids)) = (out.grammar_logits, &batch.grammar_family_ids) {
			grammar_ids.extend(Vec::<i64>::try_from(gids.view([-1]))?);
			grammar_pred_chunks.push(gl.argmax(-1, false).view([-1]));
		}
		if let Some(ol) = out.outcome_logits {
			outcome_ids.extend(Vec::<i64>::try_from(batch.outcome_ids.view([-1]))?);
			outcome_pred_chunks.push(ol.argmax(-1, false).view([-1]));
		}
	}
	if seen == 0 {
		let mut m = Metrics::new();
		m.insert("val_loss".into(), f64::NAN);
		m.insert("val_rows".into(), 0.0);
		m.insert("macro_f1".into(), 0.0);
		return Ok(m);
	}
	let preds = Vec::<i64>::try_from(Tensor::cat(&pred_chunks, 0).to_device(Device::Cpu))?;
	let mut m = token_f1(&preds, &golds, labels);
	m.insert("val_loss".into(), loss_total.double_value(&[]) / seen as f64);
	m.insert("val_rows".into(), rows as f64);
	for (name, (sum, count)) in term_totals {
		if count > 0 {
			m.insert(format!("val_{name}"), sum.double_value(&[]) / count as f64);
		}
	}
	m.extend(cross_pollution_ragged(
		&preds,
		&golds,
		&row_lengths,
		Some(&locale_ids),
		labels,
		locales,
	));
	m.extend(per_locale_tag_f1_ragged(
		&preds,
		&golds,
		&row_lengths,
		Some(&locale_ids),
		labels,
		locales,
	));
	if !locale_pred_chunks.is_empty() {
		let locale_preds = Vec::<i64>::try_from(Tensor::cat(&locale_pred_chunks, 0).to_device(Device::Cpu))?;
		let valid: Vec<usize> = (0..locale_ids.len()).filter(|&i| locale_ids[i] != -100).collect();
		if !valid.is_empty() {
			let hits = valid.iter().filter(|&&i| locale_preds[i] == locale_ids[i]).count();
			m.insert("locale_acc".into(), f64::from(hits as f32 / valid.len() as f32));
		}
	}
	if !sys_pred_chunks.is_empty() {
		let sys_preds = Vec::<i64>::try_from(Tensor::cat(&sys_pred_chunks, 0).to_device(Device::Cpu))?;
		let valid: Vec<usize> = (0..sys_ids.len()).filter(|&i| sys_ids[i] != -100).collect();
		if !valid.is_empty() {
			let hits = valid.iter().filter(|&&i| sys_preds[i] == sys_ids[i]).count();
			m.insert("address_system_acc".into(), hits as f64 / valid.len() as f64);
		}
	}
	if !grammar_pred_chunks.is_empty() {
		let grammar_preds = Vec::<i64>::try_from(Tensor::cat(&grammar_pred_chunks, 0).to_device(Device::Cpu))?;
		let valid: Vec<usize> = (0..grammar_ids.len()).filter(|&i| grammar_ids[i] != -100).collect();
		if !valid.is_empty() {
			let hits = valid.iter().filter(|&&i| grammar_preds[i] == grammar_ids[i]).count();
			m.insert("grammar_acc".into(), hits as f64 / valid.len() as f64);
		}
	}
	if !outcome_pred_chunks.is_empty() {
		let outcome_preds = Vec::<i64>::try_from(Tensor::cat(&outcome_pred_chunks, 0).to_device(Device::Cpu))?;
		m.extend(outcome_metrics(
			&outcome_preds,
			&outcome_ids,
			&model.spec.outcome_head_classes,
		));
	}
	Ok(m)
}

/// Logs the CUDA SDPA backend libtorch selects for this model's attention geometry and mask shape, plus fused CRF
/// kernel dispatch status. No-op on CPU.
fn log_cuda_kernel_diagnostics(model: &CoarseEncoder, device: Device, batch_size: usize, autocast: Option<Kind>) {
	if !device.is_cuda() {
		return;
	}
	let b = (batch_size.clamp(1, 256)) as i64;
	let h = model.spec.num_attention_heads;
	let s = 32i64;
	let d = (model.spec.hidden_size / h).max(1);
	let dtype = autocast.unwrap_or(Kind::Float);
	let dropout_p = model.spec.hidden_dropout_prob;
	let (with_mask, without_mask) = tch::no_grad(|| {
		let q = Tensor::empty([b, h, s, d], (dtype, device));
		let k = Tensor::empty([b, h, s, d], (dtype, device));
		let v = Tensor::empty([b, h, s, d], (dtype, device));
		let mask_shape = if model.spec.use_rel_pos_bias {
			vec![b, h, s, s]
		} else {
			vec![b, 1, 1, s]
		};
		let mask = Tensor::zeros(mask_shape.as_slice(), (dtype, device));
		let m_choice = trainer_model::runtime::probe_sdpa_backend(&q, &k, &v, Some(&mask), dropout_p, false);
		let no_m_choice = trainer_model::runtime::probe_sdpa_backend(&q, &k, &v, None, dropout_p, false);
		(m_choice, no_m_choice)
	});
	println!(
		"[sdpa] backend={with_mask} (no_mask={without_mask}) shape=(B={b}, H={h}, S={s}, D={d}) dtype={dtype:?} \
		 rel_pos_bias={} dropout={dropout_p}",
		model.spec.use_rel_pos_bias
	);
	let fused_crf = trainer_model::fused_crf::compiled() && !trainer_model::fused_crf::disabled_by_env();
	println!(
		"[crf] fused_cuda={} (compiled={}, env_disabled={})",
		if fused_crf { "enabled" } else { "fallback_tch" },
		trainer_model::fused_crf::compiled(),
		trainer_model::fused_crf::disabled_by_env()
	);
}

/// Options a caller sets beside the resolved config.
#[derive(Clone, Debug, Default)]
pub struct TrainOptions {
	/// `--resume`: a checkpoint directory, or `auto` for the newest complete one under the output directory.
	pub resume: Option<String>,
	pub files: Option<DataFiles>,
	/// Run the forward pass under CPU autocast when `train.precision` is bf16 (staged comparison only).
	pub autocast_on_cpu: bool,
}

/// The checkpoint `--resume` names, or the newest complete one under `output_dir` for `auto`.
pub fn resolve_resume(options: &TrainOptions, output_dir: &Path) -> Result<Option<PathBuf>> {
	Ok(match options.resume.as_deref() {
		None => None,
		Some("auto") => find_latest_checkpoint(output_dir)?,
		Some(dir) => Some(PathBuf::from(dir)),
	})
}

/// Restores the optimizer, the scheduler and the generators from a checkpoint, and returns its step.
fn resume_state(
	run: &RunConfig,
	dir: &Path,
	device: Device,
	optim: &mut AdamW,
	scheduler: &mut LambdaLr,
	live: &[f64],
) -> Result<i64> {
	let step = restore_training_state(run, dir, optim, scheduler, live)?;
	if restore_generators(dir, device, &mut [])? {
		println!(
			"[resume] generator states restored from {}",
			dir.join(RNG_STATE).display()
		);
	} else {
		println!(
			"[resume] {} holds no generator states; the generators restart from train.seed",
			dir.display()
		);
	}
	Ok(step)
}

/// The EWC penalty when `train.ewc_lambda` is positive, braking against `train.ewc_reference` (or `train.init_from`)
/// with the Fisher diagonal at `train.ewc_fisher_path`.
fn ewc_penalty(run: &RunConfig, device: Device) -> Result<Option<EwcPenalty>> {
	let lambda = run.train_f64("ewc_lambda")?;
	if lambda <= 0.0 {
		return Ok(None);
	}
	let reference = run
		.train
		.get("ewc_reference")
		.and_then(Value::as_str)
		.filter(|s| !s.is_empty())
		.map(str::to_owned)
		.unwrap_or(run.train_str("init_from")?);
	let fisher_path = run
		.train
		.get("ewc_fisher_path")
		.and_then(Value::as_str)
		.unwrap_or_default();
	if fisher_path.is_empty() || reference.is_empty() {
		return Err(fail!(
			"train.ewc_lambda > 0 requires train.ewc_fisher_path and train.ewc_reference/init_from"
		));
	}
	let e = EwcPenalty::new(Path::new(fisher_path), Path::new(&reference), lambda, device)?;
	println!(
		"[ewc] λ={lambda}, {} params braked against {reference}",
		e.covered_params
	);
	Ok(Some(e))
}

/// The run's captured step when `train.cuda_graph` is set and the run can capture, printing which path the run
/// takes.
fn captured_step(
	run: &RunConfig,
	encoder: &RunEncoder,
	model: &mut CoarseEncoder,
	optim: &mut AdamW,
	precision: Precision,
	ewc: bool,
) -> Result<Option<CapturedStep>> {
	if !run.cuda_graph()? {
		println!("[cuda-graph] off: every step runs eagerly");
		return Ok(None);
	}
	let device = model.device();
	let refusal = capture_refusal(&CaptureRun {
		device,
		kernel: optim.kernel(),
		grad_accum_steps: precision.accum,
		ewc,
		model,
	})?;
	if let Some(reason) = refusal {
		println!("[cuda-graph] train.cuda_graph is set, and every step runs eagerly: {reason}");
		return Ok(None);
	}
	let max_length = run
		.data_i64("max_length")?
		.ok_or_else(|| fail!("train.cuda_graph needs data.max_length to bound its length buckets"))?;
	let settings = CaptureSettings {
		buckets: length_buckets(&run.train_i64s("length_buckets")?, max_length)?,
		batch_size: run.train_i64("batch_size")?,
		pad_id: encoder.pad_id,
		autocast: precision.autocast,
		grad_clip: run.train_f64("grad_clip_norm")?,
	};
	println!(
		"[cuda-graph] capturing the training step per length bucket {:?} after {WARMUP_STEPS} eager steps each; a \
		 short batch, a longer one and the Fisher window run eagerly",
		settings.buckets
	);
	Ok(Some(CapturedStep::new(settings, device, model, optim)?))
}

/// Writes the Fisher artifact into the final checkpoint with its provenance.
fn save_fisher(
	fisher: &FisherAccumulator,
	run: &RunConfig,
	final_ck: &Path,
	step: i64,
	corpus_dir: &str,
	seed: i64,
	output_dir: &Path,
) -> Result<()> {
	let mut meta = serde_json::Map::new();
	meta.insert("captured_at_step".into(), step.into());
	meta.insert(
		"window_last_n_steps".into(),
		run.train_i64("fisher_capture_last_n_steps")?.into(),
	);
	meta.insert("corpus_dir".into(), corpus_dir.into());
	meta.insert("seed".into(), seed.into());
	meta.insert("output_dir".into(), output_dir.display().to_string().into());
	let path = fisher.save(final_ck, meta)?;
	println!("[fisher] artifact → {} ({} batches)", path.display(), fisher.count);
	Ok(())
}

/// `train`: the supervised run, or the MLM run when `train.objective` is `mlm`.
/// The mean training loss over one logging window, summed on the loss's device.
///
/// A step adds its final micro-batch's loss, scaled back up by `accum`, and only `take` reads the device. A step
/// between logging steps therefore waits on no device result. The sum runs in f64 with the same operations a host
/// sum of `double_value` reads would, so the logged value is the host sum's.
pub struct LossWindow {
	sum: Tensor,
	accum: i64,
	log_every: i64,
}

impl LossWindow {
	pub fn new(device: Device, accum: i64, log_every: i64) -> Self {
		Self {
			sum: Tensor::zeros([], (Kind::Double, device)),
			accum,
			log_every,
		}
	}

	/// Adds one optimizer step's loss, which is the micro-batch loss divided by `accum`.
	pub fn add(&mut self, loss: &Tensor) {
		let _ = self
			.sum
			.g_add_(&(loss.detach().to_kind(Kind::Double) * self.accum as f64));
	}

	/// Reads the window's mean and starts the next window.
	pub fn take(&mut self) -> f64 {
		let mean = self.sum.double_value(&[]) / self.log_every as f64;
		let _ = self.sum.zero_();
		mean
	}
}

pub fn train(run: &RunConfig, options: &TrainOptions) -> Result<()> {
	crate::callbacks::refuse_trackio(run)?;
	let seed = run.train_i64("seed")?;
	tch::manual_seed(seed);
	if run.train_str("objective")? == "mlm" {
		return crate::pretrain::pretrain(run, options);
	}
	let mut startup = Startup::new("[startup]");
	let files = options.files.clone().unwrap_or_else(DataFiles::discover);
	let output_dir = run.output_dir()?;
	std::fs::create_dir_all(&output_dir)?;
	let corpus_dir = run
		.data_str("corpus_dir")?
		.ok_or_else(|| fail!("data.corpus_dir is empty"))?;
	write_corpus_record(&corpus_dir, &output_dir)?;
	if let Some(reason) = run.data_str("unshippable_reason")? {
		std::fs::write(
			output_dir.join("SOURCE_RIGHTS.json"),
			serde_json::to_string_pretty(&json!({"shippable": false, "unshippable_reason": reason}))? + "\n",
		)?;
		println!("UNSHIPPABLE run: {reason}");
	}
	startup.step(format_args!(
		"output dir: {}, corpus record of {corpus_dir} written",
		output_dir.display()
	));
	let resume_from = resolve_resume(options, &output_dir)?;
	startup.resume(options.resume.as_deref(), resume_from.as_deref());
	let encoder = RunEncoder::build(run, &files)?;
	startup.step(format_args!("encoder built: vocab_size={}", encoder.vocab_size));
	let sampler = sampler_config(run, &files, &encoder.active_tags()?)?;
	let train_files = startup.list_files(&sampler, "train")?;
	startup.step(format_args!(
		"sampler configured: {} train files listed and verified",
		train_files.len()
	));
	encoder.verify_tokenizer_alignment(&sampler)?;
	startup.step("tokenizer alignment verified");
	let device = device();
	let mut model = load_or_build_model(run, &encoder, resume_from.as_deref())?;
	startup.step(match &resume_from {
		Some(dir) => format!("model loaded from {}", dir.display()),
		None => "model built".to_owned(),
	});
	model.to_device(device);
	startup.step(format_args!("model moved to {device:?}"));
	println!(
		"device={device:?} param_count={}",
		crate::callbacks::grouped(model.store.parameter_count())
	);
	apply_freezes(run, &model)?;
	let (mut optim, mut scheduler, live) = build_optimization(run, &model)?;
	println!("lr_schedule={}", run.train_str("lr_schedule")?);
	let precision = resolve_precision(run, device, options.autocast_on_cpu)?;
	let resume_step = match &resume_from {
		Some(dir) => resume_state(run, dir, device, &mut optim, &mut scheduler, &live)?,
		None => 0,
	};
	startup.step(format_args!("optimizer and schedule ready at step {resume_step}"));
	let max_steps = run.train_i64("max_steps")?;
	// A launch on a finished run resumes at its last step and has no step left to train. The periodic checkpoint at
	// `max_steps` precedes the end-of-run writes, so the run is finished only when its completion record exists. Without
	// it those writes failed, and a resume cannot redo them: the Fisher window's gradients are gone.
	if let Some(dir) = resume_from.as_deref().filter(|_| resume_step >= max_steps) {
		if !output_dir.join(TRAINING_COMPLETE).is_file() {
			return Err(fail!(
				"{} is at step {resume_step} of max_steps {max_steps}, but {} holds no {TRAINING_COMPLETE}: the final \
				 checkpoint, Fisher artifact or realized draws were not all written; rerun from an earlier checkpoint",
				dir.display(),
				output_dir.display()
			));
		}
		println!(
			"[resume] {} is at step {resume_step} of max_steps {max_steps}: the run is complete",
			dir.display()
		);
		return Ok(());
	}
	let params: Vec<(String, Tensor)> = model.store.parameters();
	let mut fisher = None;
	let mut fisher_window_start = None;
	if run.train_bool("fisher_capture")? {
		fisher = Some(FisherAccumulator::new(&params));
		let start = max_steps - run.train_i64("fisher_capture_last_n_steps")?;
		fisher_window_start = Some(start);
		println!("[fisher] capture armed for steps >= {}", start.max(0));
	}
	let ewc = ewc_penalty(run, device)?;

	let log_every = run.train_i64("log_every_steps")?.max(1);
	let save_every = run.train_i64("save_every_steps")?.max(1);
	let tags = encoder.schema.set(&encoder.label_set)?.tags.clone();
	let mut csv_extras: Vec<String> = EXTRA_EVAL_COLUMNS.iter().map(|s| (*s).to_owned()).collect();
	if model.spec.use_outcome_head {
		csv_extras.extend(
			model
				.spec
				.outcome_head_classes
				.iter()
				.map(|cls| format!("outcome_f1.{cls}")),
		);
	}
	let mut callbacks: Vec<Box<dyn Callback>> = vec![
		Box::new(Console { log_every, max_steps }),
		Box::new(CsvMetrics::open_with_extras(
			&run.csv_log_path,
			log_every,
			tags,
			csv_extras,
			resume_step,
		)?),
		Box::new(Checkpointer { save_every }),
	];
	let labels = encoder.labels()?;
	let locales = encoder.schema.locale_countries.clone();
	let curricula = Curricula {
		gazetteer: run.train_bool("gazetteer_curriculum")?,
		evidence: run.train_bool("evidence_curriculum")?,
		evidence_noise_prob: run.train_f64("evidence_noise_prob")?,
		geo_prior_anchor_drop_prob: if model.spec.use_geo_prior_head || model.spec.use_environment_head {
			model.spec.geo_prior_anchor_drop_prob
		} else {
			0.0
		},
		max_steps,
	};
	let grad_clip = run.train_f64("grad_clip_norm")?;
	let eval_every = run.train_i64("eval_every_steps")?;
	let accum = precision.accum;
	let batch_size = run.train_i64("batch_size")? as usize;
	let length_bucket_batching = run.length_bucket_batching()?;
	log_cuda_kernel_diagnostics(&model, device, batch_size, precision.autocast);
	if length_bucket_batching {
		println!("[data] length_bucket_batching=true (pool={DEFAULT_POOL_BATCHES} batches)");
	}
	let row_limit = run.data_i64("train_rows_per_epoch")?.map(|n| n as u64);
	let mut validation = ValidationDraw::new();
	let val_rows = run.data_i64("val_rows")?.map(|n| n as u64);
	let eval_batch = run.train_i64("eval_batch_size")? as usize;
	let mut captured = captured_step(run, &encoder, &mut model, &mut optim, precision, ewc.is_some())?;
	let trim_byte_width = captured.is_none();
	let use_byte_stem = model.spec.use_byte_stem;
	let param_refs: Vec<&Tensor> = params.iter().map(|(_, p)| p).collect();
	let mut announced_fisher_fallback = false;
	let started = Instant::now();
	println!("max_steps={max_steps} batch_size={batch_size}");

	let mut step = resume_step;
	let mut micro_step = 0i64;
	let mut running = LossWindow::new(device, accum, log_every);
	let (mut train_loss, mut learning_rate) = (0.0f64, 0.0f64);
	// Every row a consumed batch held: the realized draws the exposure report counts.
	let mut realized = RealizedRows::create(&output_dir, resume_step)?;
	// The view the callbacks read, built where each callback runs so the evaluation can borrow the model in between.
	macro_rules! step_view {
		($elapsed:expr) => {
			StepView {
				model: &model,
				optim: &optim,
				scheduler: &scheduler,
				output_dir: &output_dir,
				config: &run.config,
				vocab_size: encoder.vocab_size,
				start_step: resume_step,
				elapsed: $elapsed,
				train_loss,
				learning_rate,
			}
		};
	}
	if step < max_steps {
		startup.step("loop state ready");
		let index = startup.index_files(&train_files)?;
		startup.step(format_args!("sampler indexed: {index}"));
		let cancel = CancelToken::default();
		let mut batches = TrainingBatches::new(
			sampler.clone(),
			batch_size,
			i128::from(seed),
			row_limit,
			(resume_step * accum) as u64,
			cancel.clone(),
		);
		// One sampler thread draws batches in exact sequential order while `prefetch_workers` threads run the pure
		// CPU encode and trim step concurrently. The consumer reorders completed batches by sequence number so every
		// step, `realized.add_owned(rows)`, curricula draw, and logged metric matches the single-worker path.
		let prefetch_workers = resolve_prefetch_workers(device.is_cuda());
		println!("[data] batch_prefetch_workers={prefetch_workers}");
		let encoder = &encoder;
		let mut bucket_pool = length_bucket_batching
			.then(|| LengthBucketPool::new(batch_size, DEFAULT_POOL_BATCHES, seed, use_byte_stem));
		let sampler_cancel = cancel.clone();
		run_ordered_prefetch(
			prefetch_workers,
			move |stop| {
				let rows_opt = match bucket_pool.as_mut() {
					Some(pool) => pool.next_batch(|| {
						if stop.load(Ordering::Acquire) {
							return Ok(None);
						}
						Ok(batches.next_batch()?)
					})?,
					None => batches.next_batch()?,
				};
				if rows_opt.is_none() && !stop.load(Ordering::Acquire) && !sampler_cancel.is_cancelled() {
					if let Some(summary) = batches.stored_summary() {
						println!("[data] stored-order train files ended: {summary}");
					}
				}
				Ok(rows_opt)
			},
			move |rows| {
				let encoded = encoder.encode(&rows)?;
				// Trim on CPU before H2D transfer so padding columns and trailing pad bytes never cross PCIe.
				let width = encoded.longest_width();
				let trimmed = encoded.trimmed(width);
				let prepared = if trim_byte_width {
					trimmed.trimmed_byte_width()
				} else {
					trimmed
				};
				Ok((rows, prepared, width))
			},
			|prefetch| -> Result<()> {
				struct CancelOnDrop(CancelToken);
				impl Drop for CancelOnDrop {
					fn drop(&mut self) {
						self.0.cancel();
					}
				}
				let _cancel_guard = CancelOnDrop(cancel);
				// The time the loop waits for the batch pool, and the window it falls in, between two logged steps.
				// A window holds training steps only: a validation pass or a checkpoint resets it.
				let mut waited = std::time::Duration::ZERO;
				let mut window = (std::time::Instant::now(), step);
				// The trimmed batch widths summed, and the batches counted, since the last timing line.
				let mut widths = (0i64, 0i64);
				while step < max_steps {
					let asked = std::time::Instant::now();
					let Some((rows, prepared, width)) = prefetch.next()? else {
						println!("[data] the stored-order train files ended at step {step} of max_steps {max_steps}");
						break;
					};
					waited += asked.elapsed();
					realized.add_owned(rows)?;
					model.mode = Mode::Train;
					let mut batch = prepared.to_device(device);
					// Curricula run on the trimmed batch so evidence noise operates strictly inside live `[0..row_len)`
					// positions and zero noise lands on padding tokens.
					apply_curricula(&curricula, &mut batch, step)?;
					widths = (widths.0 + width, widths.1 + 1);
					let in_fisher_window = fisher.is_some() && fisher_window_start.is_some_and(|start| step >= start);
					// The captured step runs unless this step reads the gradients for the Fisher capture or the batch fits
					// no bucket; either takes the eager step below.
					let replay = match captured.as_ref() {
						None => false,
						Some(_) if in_fisher_window => {
							if !announced_fisher_fallback {
								println!(
									"[cuda-graph] step {} onward runs eagerly: the Fisher window reads the gradients",
									step + 1
								);
								announced_fisher_fallback = true;
							}
							false
						}
						Some(c) => match c.fallback(&batch) {
							Some(reason) => {
								println!("[cuda-graph] step {} runs eagerly: {reason}", step + 1);
								false
							}
							None => true,
						},
					};
					let loss = if let (true, Some(c)) = (replay, captured.as_mut()) {
						let (loss, path, length) = c.step(&batch, &model, &mut optim, &param_refs)?;
						micro_step += 1;
						match path {
							StepPath::Captured => {
								println!("[cuda-graph] step {} captured the length-{length} bucket", step + 1);
							}
							StepPath::Warmup | StepPath::Replayed => {}
						}
						loss
					} else {
						let boundary = (micro_step + 1) % accum == 0;
						if micro_step % accum == 0 {
							optim.zero_grad();
						}
						let out = {
							let _guard = precision.autocast.map(|k| Autocast::enter(device, k)).transpose()?;
							model.forward(&batch.inputs())?
						};
						let mut loss_total = out.loss.ok_or_else(|| fail!("the training forward returned no loss"))?;
						if let Some(e) = &ewc {
							loss_total = loss_total + e.penalty(&params)?;
						}
						let loss = loss_total / accum as f64;
						loss.backward();
						micro_step += 1;
						if !boundary {
							continue;
						}
						if in_fisher_window {
							if let Some(f) = fisher.as_mut() {
								f.accumulate(&params);
							}
						}
						if grad_clip > 0.0 {
							clip_grad_norm(&param_refs, grad_clip)?;
						}
						optim.step()?;
						loss
					};
					scheduler.step(&mut optim);
					step += 1;
					running.add(&loss);
					if step % log_every == 0 {
						train_loss = running.take();
					}
					learning_rate = scheduler.get_last_lr()[0];
					let view = step_view!(started.elapsed().as_secs_f64());
					for c in &mut callbacks {
						c.on_step_end(&view, step)?;
					}
					if step % log_every == 0 {
						let steps = (step - window.1).max(1) as f64;
						println!(
							"  [timing] {:.1} ms/step over {} steps, {:.1} ms/step waiting for a batch, mean batch width {:.1}",
							window.0.elapsed().as_secs_f64() * 1e3 / steps,
							step - window.1,
							waited.as_secs_f64() * 1e3 / steps,
							widths.0 as f64 / widths.1.max(1) as f64
						);
						waited = std::time::Duration::ZERO;
						widths = (0, 0);
						window = (std::time::Instant::now(), step);
					}
					// Each checkpoint writes the exposure so far, so a retained form the sampler starves shows before the
					// run spends its remaining steps.
					if step % save_every == 0 {
						realized.write_shape_counts(&output_dir, step)?;
						window = (std::time::Instant::now(), step);
					}
					if step % eval_every == 0 {
						let draw = validation.batches(&sampler, encoder, i128::from(seed + 1), val_rows, eval_batch)?;
						let metrics = evaluate_with_autocast(&mut model, draw, &labels, &locales, precision.autocast)?;
						let view = step_view!(started.elapsed().as_secs_f64());
						for c in &mut callbacks {
							c.on_eval_end(&view, step, &metrics)?;
						}
						waited = std::time::Duration::ZERO;
						window = (std::time::Instant::now(), step);
					}
				}
				Ok(())
			},
		)?;
	}
	let _ = learning_rate;
	let final_ck = save_checkpoint(
		&model,
		&output_dir,
		step,
		&checkpoint_extras(step, &run.config, encoder.vocab_size),
		Some(&optim),
		Some(&scheduler),
		&[],
	)?;
	if let Some(f) = &fisher {
		save_fisher(f, run, &final_ck, step, &corpus_dir, seed, &output_dir)?;
	}
	let described = realized.finish(&output_dir, &corpus_dir, &encoder.label_set, step)?;
	println!(
		"[exposure] realized draws → {} (report: node packages/mailwoman/tools/training/exposure/realized.run.ts {})",
		described.display(),
		described.display()
	);
	for c in &mut callbacks {
		c.on_train_end()?;
	}
	std::fs::write(
		output_dir.join(TRAINING_COMPLETE),
		serde_json::to_string_pretty(&json!({"step": step, "final_checkpoint": final_ck}))? + "\n",
	)?;
	Ok(())
}
