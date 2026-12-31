// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `trainer-export`: the Python-free ONNX export and int8 quantization.
//!
//! - `export-onnx --checkpoint <dir> --output <model.onnx> [--char-window N]`: the opset-17 float32 graph of a
//!   checkpoint directory (`config.json` beside `model.safetensors` or `pytorch_model.bin`). A char-path checkpoint
//!   needs `--char-window`, the training config's `data.max_unit_width`. A span-scorer checkpoint also gets
//!   `semi-crf-transitions.json` beside the graph, and the run's `CORPUS.json` beside its checkpoints is copied there.
//! - `quantize --input <model.onnx> --output <model-int8.onnx>`: `quantize_dynamic(QInt8)`'s int8 graph.
//! - `split-embeddings --input <model-int8.onnx> --out-dir <dir> [--counts <counts.npy|.json>] [--coverage 0.99]
//!   [--always 0,1,2,3]`: `encoder.onnx` and the `MWE1` row file `embeddings.rows`, and with per-piece counts the hot
//!   subset `embeddings-hot.bin`. Prints the summary as JSON.
//! - `verify-provenance --manifest <graph.provenance.json> [--require-signature true]`: verifies a manifest against
//!   the files beside it and the provenance keys of the trust register, prints the result as JSON, and exits 1 on a
//!   refusal.
//!
//! `export-onnx`, `quantize` and `split-embeddings` write `<graph>.provenance.json` beside each graph they write
//! (`provenance.rs`). A model trained under `LicenseRef-Commercial` exports only with a provenance signing key.
//! - `inspect --model <model.onnx>`: the opsets, declared inputs and outputs, and the count of each operator type.
//! - `tensors --checkpoint <dir>`: each state-dict tensor's name, storage type and shape, one per line.
//! - `diff-initializers --left <a.onnx> --right <b.onnx>`: the initializers the two graphs share by name, with the
//!   ones whose type, shape or bytes differ listed first. Exits 1 when any differ or either graph has one the other
//!   lacks.
//!
//! Every output file is written beside its destination and renamed into place once complete.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use product_license::provenance::{verify_manifest, ProvenanceVerification, TRAINING_RECORD_FILE};
use prost::Message;
use trainer_export::checkpoint::read_checkpoint;
use trainer_export::config::ModelConfig;
use trainer_export::export::{build_model, ExportOptions};
use trainer_export::onnx::tensor_proto::DataType;
use trainer_export::onnx::ModelProto;
use trainer_export::provenance;
use trainer_export::quantize::quantize_dynamic_qint8;
use trainer_export::span::{crf_transitions, semi_crf_transitions, CRF_TRANSITIONS_FILE, SEMI_CRF_TRANSITIONS_FILE};
use trainer_export::split::{read_counts, split_model_file, HotSelection};
use trainer_export::{fail, Result};

fn flags(args: &[String]) -> Result<BTreeMap<String, String>> {
	let mut out = BTreeMap::new();
	let mut iter = args.iter();
	while let Some(flag) = iter.next() {
		let key = flag
			.strip_prefix("--")
			.ok_or_else(|| fail!("unexpected argument {flag}"))?;
		let value = iter.next().ok_or_else(|| fail!("--{key} needs a value"))?;
		out.insert(key.to_owned(), value.clone());
	}
	Ok(out)
}

fn required<'a>(flags: &'a BTreeMap<String, String>, key: &str) -> Result<&'a str> {
	flags
		.get(key)
		.map(String::as_str)
		.ok_or_else(|| fail!("--{key} is required"))
}

fn read_model(path: &Path) -> Result<ModelProto> {
	let bytes = std::fs::read(path).map_err(|error| fail!("{}: {error}", path.display()))?;
	Ok(ModelProto::decode(bytes.as_slice())?)
}

fn write_bytes(path: &Path, bytes: &[u8]) -> Result<()> {
	let staged = PathBuf::from(format!("{}.partial", path.display()));
	std::fs::write(&staged, bytes).map_err(|error| fail!("{}: {error}", staged.display()))?;
	std::fs::rename(&staged, path).map_err(|error| fail!("{}: {error}", path.display()))?;
	Ok(())
}

fn write_text(path: &Path, text: &str) -> Result<()> {
	write_bytes(path, text.as_bytes())
}

fn write_model(model: &ModelProto, path: &Path) -> Result<()> {
	write_bytes(path, &model.encode_to_vec())
}

/// The card's `outcomes` block for a graph with the outcome hint or head, beside the graph. `mwops release
/// stage-weights-cache` copies it into the candidate's card.
const OUTCOMES_FILE: &str = "OUTCOMES.json";

/// The grammar-family lookup sidecar beside a v9 grammar-SMEAR graph.
const GRAMMAR_FAMILIES_FILE: &str = "grammar-families.json";

/// The trainer's corpus record, `train/corpus_record.py`'s `CORPUS_RECORD_FILE`, beside a run's checkpoints.
const CORPUS_RECORD_FILE: &str = "CORPUS.json";

/// Every sidecar that provenance manifests bind when present beside a graph.
const EXPORT_SIDECARS: &[&str] = &[
	SEMI_CRF_TRANSITIONS_FILE,
	CRF_TRANSITIONS_FILE,
	OUTCOMES_FILE,
	GRAMMAR_FAMILIES_FILE,
	CORPUS_RECORD_FILE,
	TRAINING_RECORD_FILE,
];

/// An initializer's type, dims and elements as `raw_data` would hold them, by name.
type InitializerIndex = BTreeMap<String, (Option<i32>, Vec<i64>, Vec<u8>)>;

fn diff_initializers(left: &Path, right: &Path) -> Result<bool> {
	let index = |model: ModelProto| -> InitializerIndex {
		let graph = model.graph.unwrap_or_default();
		graph
			.initializer
			.into_iter()
			.map(|t| {
				// The elements as `raw_data` would hold them, so a value stored in a typed field compares equal to the
				// same value stored raw. `int32_data` carries every type of 32 bits or fewer, one element per entry.
				let width = match DataType::try_from(t.data_type.unwrap_or_default()) {
					Ok(DataType::Int8 | DataType::Uint8 | DataType::Bool) => 1,
					Ok(DataType::Int16 | DataType::Uint16 | DataType::Float16 | DataType::Bfloat16) => 2,
					_ => 4,
				};
				let bytes = match t.raw_data {
					Some(raw) if !raw.is_empty() => raw,
					_ => {
						let mut bytes: Vec<u8> = t.float_data.iter().flat_map(|v| v.to_le_bytes()).collect();
						bytes.extend(t.int32_data.iter().flat_map(|v| v.to_le_bytes()[..width].to_vec()));
						bytes.extend(t.int64_data.iter().flat_map(|v| v.to_le_bytes()));
						bytes
					}
				};
				(t.name.unwrap_or_default(), (t.data_type, t.dims, bytes))
			})
			.collect()
	};
	let (a, b) = (index(read_model(left)?), index(read_model(right)?));
	let mut equal = 0usize;
	let mut differ = Vec::new();
	for (name, value) in &a {
		match b.get(name) {
			Some(other) if other == value => equal += 1,
			Some(other) => differ.push(format!(
				"differs {name}: {:?}{:?} vs {:?}{:?}, {} of {} bytes differ",
				value.0,
				value.1,
				other.0,
				other.1,
				value.2.iter().zip(&other.2).filter(|(x, y)| x != y).count() + value.2.len().abs_diff(other.2.len()),
				value.2.len().max(other.2.len())
			)),
			None => differ.push(format!("left only {name}")),
		}
	}
	differ.extend(
		b.keys()
			.filter(|name| !a.contains_key(*name))
			.map(|name| format!("right only {name}")),
	);
	for line in &differ {
		println!("{line}");
	}
	println!(
		"{equal} equal, {} differ or are unmatched, of {} left and {} right",
		differ.len(),
		a.len(),
		b.len()
	);
	Ok(differ.is_empty())
}

/// The value's element type and dimensions, as `int64[batch, sequence, 7]`.
fn signature(value: &trainer_export::onnx::ValueInfoProto) -> String {
	use trainer_export::onnx::tensor_shape_proto::dimension::Value as D;
	use trainer_export::onnx::type_proto::Value as T;
	let Some(T::TensorType(t)) = value.r#type.as_ref().and_then(|t| t.value.as_ref()) else {
		return "(not a tensor)".into();
	};
	let elem = t
		.elem_type
		.and_then(|e| DataType::try_from(e).ok())
		.map(|e| e.as_str_name().to_lowercase())
		.unwrap_or_default();
	let dims: Vec<String> = t
		.shape
		.iter()
		.flat_map(|s| s.dim.iter())
		.map(|d| match &d.value {
			Some(D::DimValue(v)) => v.to_string(),
			Some(D::DimParam(p)) => p.clone(),
			None => "?".into(),
		})
		.collect();
	format!("{elem}[{}]", dims.join(", "))
}

/// Prints the opsets, the declared inputs and outputs, and the count of each operator type.
fn inspect(model: &ModelProto) {
	let graph = model.graph.clone().unwrap_or_default();
	for opset in &model.opset_import {
		println!(
			"opset\t{}\t{}",
			opset.domain.as_deref().filter(|d| !d.is_empty()).unwrap_or("ai.onnx"),
			opset.version.unwrap_or_default()
		);
	}
	println!("ir_version\t{}", model.ir_version.unwrap_or_default());
	for input in &graph.input {
		println!(
			"input\t{}\t{}",
			input.name.as_deref().unwrap_or_default(),
			signature(input)
		);
	}
	for output in &graph.output {
		println!(
			"output\t{}\t{}",
			output.name.as_deref().unwrap_or_default(),
			signature(output)
		);
	}
	let mut ops: BTreeMap<String, usize> = BTreeMap::new();
	for node in &graph.node {
		let domain = node.domain.as_deref().filter(|d| !d.is_empty()).unwrap_or("ai.onnx");
		*ops.entry(format!("{domain}::{}", node.op_type.as_deref().unwrap_or_default()))
			.or_default() += 1;
	}
	for (op, count) in ops {
		println!("op\t{op}\t{count}");
	}
}

fn run(args: &[String]) -> Result<bool> {
	let (command, rest) = args
		.split_first()
		.ok_or_else(|| fail!("usage: trainer-export <command> [--flag value]..."))?;
	let flags = flags(rest)?;
	match command.as_str() {
		"export-onnx" => {
			let char_window = flags
				.get("char-window")
				.map(|w| w.parse().map_err(|_| fail!("--char-window {w} is not a count")))
				.transpose()?;
			let options = ExportOptions { char_window };
			let checkpoint = Path::new(required(&flags, "checkpoint")?);
			let output = Path::new(required(&flags, "output")?);
			let config = ModelConfig::read(&checkpoint.join("config.json"))?;
			let state = read_checkpoint(checkpoint)?;
			let signer = provenance::signer_from_env()?;
			let training = provenance::checkpoint_record(checkpoint)?;
			// A commercial run's export refuses before it writes a byte when it can't sign the manifest.
			provenance::preflight(training.as_ref().map(|(_, r)| r), signer.as_ref())?;
			let mut model = build_model(&config, &state, &options)?;
			let provenance_id = provenance::new_provenance_id()?;
			provenance::stamp_provenance_id(&mut model, &provenance_id);
			let beside = output
				.parent()
				.filter(|p| !p.as_os_str().is_empty())
				.unwrap_or_else(|| Path::new("."));
			// The decoder reads the span scorer's transitions from a sidecar, because the graph does not carry them.
			if let Some(transitions) = semi_crf_transitions(&config, &state)? {
				let sidecar = beside.join(SEMI_CRF_TRANSITIONS_FILE);
				write_text(&sidecar, &transitions.to_json()?)?;
				println!("span transitions sidecar: {}", sidecar.display());
			}
			// Export learned linear-chain CRF transitions when trained with CRF loss.
			if let Some(transitions) = crf_transitions(&config, &state)? {
				let sidecar = beside.join(CRF_TRANSITIONS_FILE);
				write_text(&sidecar, &transitions.to_json()?)?;
				println!("crf transitions sidecar: {}", sidecar.display());
			}
			// Export grammar-family lookup sidecar when grammar SMEAR carries a system-to-family map.
			if config.use_grammar_smear && !config.grammar_system_to_family.is_empty() {
				let block = serde_json::json!({
					"num_families": config.num_grammar_families,
					"system_to_family": config.grammar_system_to_family,
				});
				let sidecar = beside.join(GRAMMAR_FAMILIES_FILE);
				let text = serde_json::to_string_pretty(&block).map_err(|e| fail!("{e}"))?;
				write_text(&sidecar, &(text + "\n"))?;
				println!("grammar families sidecar: {}", sidecar.display());
			}
			// The card's `outcomes` block: the ids the hint's rows and the head's classes stand for, and the definitions
			// revision they follow. Only the checkpoint's config records them.
			if config.use_outcome_hint || config.use_outcome_head {
				let definitions = &config.outcome_definitions;
				let mut block = serde_json::Map::new();
				block.insert(
					"revision".into(),
					definitions.get("revision").cloned().unwrap_or(serde_json::Value::Null),
				);
				block.insert(
					"sha256".into(),
					definitions.get("sha256").cloned().unwrap_or(serde_json::Value::Null),
				);
				block.insert(
					"hint_classes".into(),
					serde_json::json!(if config.use_outcome_hint {
						if config.outcome_hint_parent_only && !config.outcome_head_classes.is_empty() {
							&config.outcome_head_classes[..]
						} else {
							&config.outcome_hint_classes[..]
						}
					} else {
						&[]
					}),
				);
				block.insert(
					"head_classes".into(),
					serde_json::json!(if config.use_outcome_head {
						&config.outcome_head_classes[..]
					} else {
						&[]
					}),
				);
				if config.outcome_hint_parent_only {
					block.insert("hint_mode".into(), serde_json::json!("parent"));
				}
				let sidecar = beside.join(OUTCOMES_FILE);
				let text = serde_json::to_string_pretty(&serde_json::Value::Object(block)).map_err(|e| fail!("{e}"))?;
				write_text(&sidecar, &(text + "\n"))?;
				println!("outcomes sidecar: {}", sidecar.display());
			}
			write_model(&model, output)?;
			if let Some((path, _)) = &training {
				let bytes = std::fs::read(path).map_err(|e| fail!("{}: {e}", path.display()))?;
				write_bytes(&beside.join(TRAINING_RECORD_FILE), &bytes)?;
			}
			// The trainer writes its corpus record beside the checkpoints; a copy beside the model ties the export to its
			// corpus.
			let record = checkpoint.parent().map(|p| p.join(CORPUS_RECORD_FILE));
			match record.filter(|r| r.is_file()) {
				Some(record) => {
					let copy = beside.join(CORPUS_RECORD_FILE);
					let bytes = std::fs::read(&record).map_err(|e| fail!("{}: {e}", record.display()))?;
					write_bytes(&copy, &bytes)?;
					println!("corpus record: {}", copy.display());
				}
				None => println!(
					"no {CORPUS_RECORD_FILE} beside {}; the run predates it",
					checkpoint.display()
				),
			}
			if training.is_none() {
				println!(
					"no {TRAINING_RECORD_FILE} beside {}; the manifest records no training provenance",
					checkpoint.display()
				);
			}
			let manifest = provenance::write_beside(
				output,
				EXPORT_SIDECARS,
				&provenance_id,
				training.map(|(_, r)| r),
				None,
				signer.as_ref(),
			)?;
			println!("provenance manifest: {}", manifest.display());
		}
		"split-embeddings" => {
			let input = Path::new(required(&flags, "input")?);
			let parent = provenance::parent_of(input, "split-embeddings")?;
			let signer = provenance::signer_from_env()?;
			provenance::preflight(parent.as_ref().and_then(|(_, p)| p.training.as_ref()), signer.as_ref())?;
			let mut model = read_model(input)?;
			let provenance_id = provenance::new_provenance_id()?;
			if parent.is_some() {
				provenance::stamp_provenance_id(&mut model, &provenance_id);
			}
			let counts = flags.get("counts").map(|p| read_counts(Path::new(p))).transpose()?;
			let coverage: f64 = match flags.get("coverage") {
				Some(c) => c.parse().map_err(|_| fail!("--coverage {c} is not a number"))?,
				None => 0.99,
			};
			let always: Vec<usize> = flags
				.get("always")
				.map(String::as_str)
				.unwrap_or("0,1,2,3")
				.split(',')
				.map(str::trim)
				.filter(|s| !s.is_empty())
				.map(|s| s.parse().map_err(|_| fail!("--always holds {s}, not an id")))
				.collect::<Result<_>>()?;
			let selection = counts.as_deref().map(|counts| HotSelection {
				counts,
				coverage,
				always: &always,
			});
			let summary = split_model_file(model, Path::new(required(&flags, "out-dir")?), selection)?;
			println!(
				"{}",
				serde_json::to_string_pretty(&summary).map_err(|error| fail!("{error}"))?
			);
			if let Some((parent, payload)) = parent {
				let manifest = provenance::write_beside(
					&summary.encoder,
					&["embeddings.rows", "embeddings-hot.bin"],
					&provenance_id,
					payload.training,
					Some(parent),
					signer.as_ref(),
				)?;
				println!("provenance manifest: {}", manifest.display());
			}
		}
		"inspect" => inspect(&read_model(Path::new(required(&flags, "model")?))?),
		"quantize" => {
			let input = Path::new(required(&flags, "input")?);
			let output = Path::new(required(&flags, "output")?);
			let parent = provenance::parent_of(input, "quantize")?;
			let signer = provenance::signer_from_env()?;
			provenance::preflight(parent.as_ref().and_then(|(_, p)| p.training.as_ref()), signer.as_ref())?;
			let mut model = quantize_dynamic_qint8(read_model(input)?)?;
			let provenance_id = provenance::new_provenance_id()?;
			if parent.is_some() {
				provenance::stamp_provenance_id(&mut model, &provenance_id);
			}
			write_model(&model, output)?;
			if let Some((parent, payload)) = parent {
				// The sidecars bind again only when the derived graph sits beside them.
				let same_dir = input.parent() == output.parent();
				let sidecars: &[&str] = if same_dir { EXPORT_SIDECARS } else { &[] };
				let manifest = provenance::write_beside(
					output,
					sidecars,
					&provenance_id,
					payload.training,
					Some(parent),
					signer.as_ref(),
				)?;
				println!("provenance manifest: {}", manifest.display());
			}
		}
		"verify-provenance" => {
			let manifest = Path::new(required(&flags, "manifest")?);
			let require = flags.get("require-signature").is_some_and(|v| v == "true");
			let result = verify_manifest(manifest, &provenance::trust()?, require);
			let report = match &result {
				ProvenanceVerification::Verified { kid, payload } => serde_json::json!({
					"status": "verified",
					"kid": kid,
					"provenance_id": payload.provenance_id,
					"attestation": payload.attestation,
					"license_branch": payload.training.as_ref().map(|t| t.license_branch.clone()),
					"grant": payload.training.as_ref().and_then(|t| t.grant.as_ref().map(|g| g.grant.clone())),
				}),
				ProvenanceVerification::Refused { refusal, reason } => {
					serde_json::json!({ "status": "refused", "refusal": refusal, "reason": reason })
				}
			};
			println!("{report}");
			return Ok(matches!(result, ProvenanceVerification::Verified { .. }));
		}
		"tensors" => {
			let state = read_checkpoint(Path::new(required(&flags, "checkpoint")?))?;
			for name in &state.order {
				let tensor = &state.tensors[name];
				println!("{name}\t{}\t{:?}", tensor.storage, tensor.shape);
			}
		}
		"diff-initializers" => {
			return diff_initializers(
				Path::new(required(&flags, "left")?),
				Path::new(required(&flags, "right")?),
			);
		}
		other => return Err(fail!("unknown command {other}")),
	}
	Ok(true)
}

fn main() -> ExitCode {
	let args: Vec<String> = std::env::args().skip(1).collect();
	match run(&args) {
		Ok(true) => ExitCode::SUCCESS,
		Ok(false) => ExitCode::from(1),
		Err(error) => {
			eprintln!("trainer-export: {error}");
			ExitCode::from(2)
		}
	}
}
