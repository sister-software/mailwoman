// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Export parity test for the 8-channel simplex `environment_head`: verifies that the exported ONNX graph's
//! `environment_preds` matches `CoarseEncoder::forward` within `1e-5`, satisfies `sum(preds[2..6]) == 1.0`,
//! and passes dynamic int8 quantization with full `value_info` shape propagation.

use serde_json::json;
use std::collections::HashMap;
use tch::{Device, Kind, Tensor};
use trainer_export::export::{export_checkpoint, ExportOptions};
use trainer_export::onnx::tensor_proto::DataType;
use trainer_export::onnx::{GraphProto, NodeProto, TensorProto};
use trainer_export::quantize::quantize_dynamic_qint8;
use trainer_model::layers::Mode;
use trainer_model::{CoarseEncoder, EncoderInputs, EncoderSpec};

fn tensor_from_proto(proto: &TensorProto) -> Tensor {
	let dims = &proto.dims;
	let dt = proto.data_type.unwrap_or(DataType::Float as i32);
	if dt == DataType::Float as i32 {
		let vals: Vec<f32> = match &proto.raw_data {
			Some(raw) if !raw.is_empty() => raw.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect(),
			_ => proto.float_data.clone(),
		};
		let t = Tensor::from_slice(&vals);
		if dims.is_empty() {
			t.squeeze()
		} else {
			t.view(dims.as_slice())
		}
	} else if dt == DataType::Int64 as i32 {
		let vals: Vec<i64> = match &proto.raw_data {
			Some(raw) if !raw.is_empty() => raw.as_chunks::<8>().0.iter().map(|b| i64::from_le_bytes(*b)).collect(),
			_ => proto.int64_data.clone(),
		};
		let t = Tensor::from_slice(&vals);
		if dims.is_empty() {
			t.squeeze()
		} else {
			t.view(dims.as_slice())
		}
	} else {
		panic!("unsupported initializer dtype {dt} for {:?}", proto.name);
	}
}

fn attr_i(node: &NodeProto, name: &str) -> Option<i64> {
	node.attribute
		.iter()
		.find(|a| a.name.as_deref() == Some(name))
		.and_then(|a| a.i)
}

fn attr_f(node: &NodeProto, name: &str) -> Option<f32> {
	node.attribute
		.iter()
		.find(|a| a.name.as_deref() == Some(name))
		.and_then(|a| a.f)
}

fn attr_ints(node: &NodeProto, name: &str) -> Option<Vec<i64>> {
	node.attribute
		.iter()
		.find(|a| a.name.as_deref() == Some(name))
		.map(|a| a.ints.clone())
}

fn vec_i64(t: &Tensor) -> Vec<i64> {
	Vec::<i64>::try_from(t.to_kind(Kind::Int64).contiguous().view([-1])).unwrap()
}

/// Evaluates an exported fp32 `GraphProto` node-by-node in `tch` over the given input map.
fn eval_onnx_graph(graph: &GraphProto, feeds: HashMap<String, Tensor>) -> HashMap<String, Tensor> {
	let mut env = feeds;
	for init in &graph.initializer {
		if let Some(name) = &init.name {
			env.insert(name.clone(), tensor_from_proto(init));
		}
	}
	for node in &graph.node {
		let op = node.op_type.as_deref().unwrap_or_default();
		let inp = |i: usize| {
			env.get(&node.input[i])
				.unwrap_or_else(|| panic!("missing input {} for {op}", node.input[i]))
		};
		let out = match op {
			"Gather" => {
				let axis = attr_i(node, "axis").unwrap_or(0);
				let data = inp(0);
				let idx = inp(1).to_kind(Kind::Int64);
				let rank = data.dim() as i64;
				let ax = if axis < 0 { axis + rank } else { axis };
				let idx_shape = idx.size();
				let flat = idx.contiguous().view([-1]);
				let selected = data.index_select(ax, &flat);
				let mut new_shape = Vec::new();
				let data_shape = data.size();
				new_shape.extend_from_slice(&data_shape[..ax as usize]);
				new_shape.extend_from_slice(&idx_shape);
				new_shape.extend_from_slice(&data_shape[(ax as usize + 1)..]);
				if new_shape.is_empty() {
					selected.squeeze()
				} else {
					selected.view(new_shape.as_slice())
				}
			}
			"Shape" => {
				let shape = inp(0).size();
				let rank = shape.len() as i64;
				let start = attr_i(node, "start").unwrap_or(0).clamp(0, rank) as usize;
				let end = attr_i(node, "end").unwrap_or(rank).clamp(0, rank) as usize;
				Tensor::from_slice(&shape[start..end])
			}
			"Squeeze" => {
				let x = inp(0);
				if node.input.len() > 1 {
					let mut axes = vec_i64(inp(1));
					let rank = x.dim() as i64;
					for a in &mut axes {
						if *a < 0 {
							*a += rank;
						}
					}
					axes.sort_unstable_by(|a, b| b.cmp(a));
					let mut cur = x.shallow_clone();
					for a in axes {
						cur = cur.squeeze_dim(a);
					}
					cur
				} else {
					x.squeeze()
				}
			}
			"Unsqueeze" => {
				let x = inp(0);
				let mut axes = vec_i64(inp(1));
				let new_rank = x.dim() as i64 + axes.len() as i64;
				for a in &mut axes {
					if *a < 0 {
						*a += new_rank;
					}
				}
				axes.sort_unstable();
				let mut cur = x.shallow_clone();
				for a in axes {
					cur = cur.unsqueeze(a);
				}
				cur
			}
			"Range" => {
				let start = inp(0).int64_value(&[]);
				let limit = inp(1).int64_value(&[]);
				let delta = inp(2).int64_value(&[]);
				assert!(delta > 0, "expected positive Range step, got {delta}");
				let vals: Vec<i64> = (start..limit).step_by(delta as usize).collect();
				Tensor::from_slice(&vals).to_device(Device::Cpu)
			}
			"Concat" => {
				let axis = attr_i(node, "axis").unwrap_or(0);
				let parts: Vec<Tensor> = node.input.iter().map(|n| env[n].shallow_clone()).collect();
				Tensor::cat(&parts, axis)
			}
			"Expand" => {
				let shape = vec_i64(inp(1));
				inp(0).broadcast_to(shape.as_slice()).contiguous()
			}
			"Add" => inp(0) + inp(1),
			"Sub" => inp(0) - inp(1),
			"Mul" => inp(0) * inp(1),
			"Div" => inp(0) / inp(1),
			"Equal" => inp(0).eq_tensor(inp(1)),
			"Where" => inp(1).where_self(inp(0), inp(2)),
			"Erf" => inp(0).erf(),
			"Sigmoid" => inp(0).sigmoid(),
			"Softmax" => {
				let axis = attr_i(node, "axis").unwrap_or(-1);
				inp(0).softmax(axis, Kind::Float)
			}
			"Cast" => {
				let to = attr_i(node, "to").unwrap();
				let kind = if to == DataType::Float as i64 {
					Kind::Float
				} else if to == DataType::Int64 as i64 {
					Kind::Int64
				} else {
					panic!("unsupported Cast target {to}");
				};
				inp(0).to_kind(kind)
			}
			"Clip" => {
				let x = inp(0);
				let min = node.input.get(1).filter(|s| !s.is_empty()).map(|s| &env[s]);
				let max = node.input.get(2).filter(|s| !s.is_empty()).map(|s| &env[s]);
				x.clamp_tensor(min, max)
			}
			"ReduceSum" => {
				let axes = vec_i64(inp(1));
				let keep = attr_i(node, "keepdims").unwrap_or(1) == 1;
				inp(0).sum_dim_intlist(axes.as_slice(), keep, None)
			}
			"LayerNormalization" => {
				let eps = f64::from(attr_f(node, "epsilon").unwrap_or(1e-5));
				let x = inp(0);
				let w = inp(1);
				let b = inp(2);
				let last = *x.size().last().unwrap();
				x.layer_norm([last], Some(w), Some(b), eps, false)
			}
			"MatMul" => inp(0).matmul(inp(1)),
			"Gemm" => {
				let a = if attr_i(node, "transA").unwrap_or(0) == 1 {
					inp(0).tr()
				} else {
					inp(0).shallow_clone()
				};
				let b = if attr_i(node, "transB").unwrap_or(0) == 1 {
					inp(1).tr()
				} else {
					inp(1).shallow_clone()
				};
				let mut y = a.matmul(&b);
				if node.input.len() > 2 {
					y += inp(2);
				}
				y
			}
			"Reshape" => {
				let x = inp(0).contiguous();
				let mut target = vec_i64(inp(1));
				let orig = x.size();
				for (i, d) in target.iter_mut().enumerate() {
					if *d == 0 {
						*d = orig[i];
					}
				}
				x.view(target.as_slice())
			}
			"Transpose" => {
				let perm = attr_ints(node, "perm").unwrap();
				inp(0).permute(perm.as_slice()).contiguous()
			}
			"Slice" => {
				let mut x = inp(0).shallow_clone();
				let starts = vec_i64(inp(1));
				let ends = vec_i64(inp(2));
				let rank = x.dim() as i64;
				let axes: Vec<i64> = if node.input.len() > 3 {
					vec_i64(inp(3))
						.into_iter()
						.map(|a| if a < 0 { a + rank } else { a })
						.collect()
				} else {
					(0..starts.len() as i64).collect()
				};
				let steps: Vec<i64> = if node.input.len() > 4 {
					vec_i64(inp(4))
				} else {
					vec![1; starts.len()]
				};
				for i in 0..axes.len() {
					let ax = axes[i];
					let dim = x.size()[ax as usize];
					let s = if starts[i] < 0 { starts[i] + dim } else { starts[i] }.clamp(0, dim);
					let e = if ends[i] < 0 { ends[i] + dim } else { ends[i] }.clamp(0, dim);
					x = x.slice(ax, s, e, steps[i]);
				}
				x
			}
			other => panic!("unsupported ONNX op {other} in parity test"),
		};
		env.insert(node.output[0].clone(), out);
	}
	env
}

#[test]
fn exported_environment_head_simplex_matches_coarse_encoder_and_quantizes() {
	tch::manual_seed(123);
	let cfg = json!({
		"vocab_size": 16,
		"hidden_size": 16,
		"num_hidden_layers": 2,
		"num_attention_heads": 2,
		"intermediate_size": 32,
		"max_position_embeddings": 16,
		"hidden_dropout_prob": 0.0,
		"use_crf": false,
		"use_byte_stem": false,
		"use_grammar_smear": true,
		"grammar_layer": 1,
		"num_grammar_families": 4,
		"smear_rank": 4,
		"smear_start_layer": 1,
		"use_environment_head": true,
		"environment_dim": 8,
		"export_ranker_hints": true
	});
	let labels = vec!["O".to_owned(), "B-street".to_owned(), "I-street".to_owned()];
	let spec =
		EncoderSpec::from_model_section(cfg.as_object().unwrap(), 16, 0, 0, &labels, "stage3-intl", 0, 0, &[]).unwrap();
	let mut encoder = CoarseEncoder::new(spec).unwrap();
	encoder.mode = Mode::Eval;

	let dir = tempfile::tempdir().unwrap();
	trainer_model::checkpoint::write_model(dir.path(), &encoder.store, &encoder.spec).unwrap();

	let fp32 = export_checkpoint(dir.path(), &ExportOptions::default()).unwrap();
	let fp32_graph = fp32.graph.as_ref().unwrap();

	let input_ids = Tensor::from_slice(&[3i64, 7, 11, 2, 0, 5, 9, 13, 4, 1]).view([2, 5]);
	let attention_mask = Tensor::from_slice(&[1i64, 1, 1, 1, 0, 1, 1, 1, 1, 1]).view([2, 5]);

	let expected = tch::no_grad(|| {
		encoder.forward(&EncoderInputs {
			input_ids: Some(input_ids.shallow_clone()),
			attention_mask: Some(attention_mask.shallow_clone()),
			..Default::default()
		})
	})
	.unwrap();
	let expected_env = expected.environment_preds.expect("CoarseEncoder environment_preds");

	let mut feeds = HashMap::new();
	feeds.insert("input_ids".to_owned(), input_ids);
	feeds.insert("attention_mask".to_owned(), attention_mask);
	let env = eval_onnx_graph(fp32_graph, feeds);
	let exported_env = env.get("environment_preds").expect("ONNX environment_preds");

	assert_eq!(exported_env.size(), vec![2, 8]);
	let max_diff = (&expected_env - exported_env).abs().max().double_value(&[]);
	assert!(max_diff < 1e-5, "ONNX environment_preds max_diff = {max_diff} >= 1e-5");

	let regime_sums: Vec<f32> = Vec::<f32>::try_from(exported_env.narrow(-1, 2, 4).sum_dim_intlist(
		&[-1i64][..],
		false,
		Kind::Float,
	))
	.unwrap();
	for (row, sum) in regime_sums.iter().enumerate() {
		assert!(
			(*sum - 1.0).abs() < 1e-5,
			"exported row {row} regime simplex sum = {sum}, expected 1.0"
		);
	}

	// Dynamic int8 quantization succeeds and preserves shapes through Slice -> Sigmoid/Softmax -> Concat.
	let int8 = quantize_dynamic_qint8(fp32).unwrap();
	let int8_graph = int8.graph.as_ref().unwrap();
	for (name, expected_dim) in [
		("environment.q_head", "DimValue(2)"),
		("environment.regime", "DimValue(4)"),
		("environment.q_tail", "DimValue(2)"),
	] {
		let vi = int8_graph
			.value_info
			.iter()
			.find(|v| v.name.as_deref() == Some(name))
			.unwrap_or_else(|| panic!("int8 graph missing value_info for {name}"));
		let repr = format!("{:?}", vi.r#type);
		assert!(repr.contains(expected_dim), "int8 {name}: {repr}");
	}
}
