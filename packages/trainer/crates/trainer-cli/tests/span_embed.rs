// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Integration tests for `trainer train-embed` (CPU smoke training, `TRAINING.json`, and provenance manifest).

#[cfg(not(feature = "commercial"))]
use product_license::keys::TrustMap;
#[cfg(not(feature = "commercial"))]
use product_license::provenance::{verify_manifest, ProvenanceVerification};
#[cfg(not(feature = "commercial"))]
use serde_json::{json, Value};
use std::process::Command;
use tempfile::tempdir;

#[cfg(not(feature = "commercial"))]
#[test]
fn train_embed_cpu_writes_checkpoint_training_record_and_provenance() {
	let dir = tempdir().unwrap();
	let pairs_path = dir.path().join("pairs.jsonl");
	let manifest_path = dir.path().join("MANIFEST.json");
	let out_dir = dir.path().join("out");
	let cfg_path = dir.path().join("config.json");

	let pairs = [
		("Ku'damm", "Kurfürstendamm", vec!["Karl-Marx-Allee", "Friedrichstraße"]),
		("Redmund WA", "Redmond WA", vec!["Bellevue WA", "Kirkland WA"]),
		("Москва", "Moscow", vec!["Minsk", "Kazan"]),
		("東京都", "Tokyo", vec!["Osaka", "Kyoto"]),
		("서울", "Seoul", vec!["Busan", "Incheon"]),
		("München", "Munich", vec!["Mainz", "Münster"]),
		("القاهرة", "Cairo", vec!["Alexandria", "Giza"]),
		("Oak St", "Oak Street", vec!["Oak Ave", "Elm Street"]),
	];
	let mut lines = Vec::new();
	for (i, (q, p, negs)) in pairs.iter().enumerate() {
		lines.push(
			serde_json::to_string(&json!({
				"pairID": format!("cli:{i}"),
				"groupID": format!("grp:{i}"),
				"query": q,
				"positive": p,
				"negatives": negs,
				"source": "synthetic-cli-test",
				"license": "CC0-1.0",
				"country": "ZZ",
				"script": "Latin",
			}))
			.unwrap(),
		);
	}
	std::fs::write(&pairs_path, lines.join("\n") + "\n").unwrap();
	std::fs::write(
		&manifest_path,
		serde_json::to_string_pretty(&json!({"lineage": "zero-odbl"})).unwrap(),
	)
	.unwrap();

	let cfg = json!({
		"model": {
			"hidden_size": 32,
			"num_hidden_layers": 1,
			"num_attention_heads": 2,
			"intermediate_size": 64,
			"max_position_embeddings": 32,
			"hidden_dropout_prob": 0.0,
			"byte_embed_dim": 16,
			"byte_kernel_sizes": [1, 3],
			"byte_window": 16,
			"use_rel_pos_bias": true,
			"rel_pos_max_dist": 8,
			"embedding_dim": 16,
			"embedding_l2_norm": true,
			"matryoshka_dims": [8, 16]
		},
		"data": {
			"pairs_path": pairs_path,
			"manifest_path": manifest_path,
			"max_seq_len": 24,
			"max_hard_negatives": 2
		},
		"train": {
			"output_dir": out_dir,
			"max_steps": 2,
			"batch_size": 4,
			"learning_rate": 1e-3,
			"warmup_steps": 1,
			"weight_decay": 0.0,
			"temperature": 0.05,
			"max_grad_norm": 1.0,
			"seed": 42,
			"save_every_steps": 2,
			"log_every_steps": 1,
			"bf16": false
		}
	});
	std::fs::write(&cfg_path, serde_json::to_string_pretty(&cfg).unwrap()).unwrap();

	let status = Command::new(env!("CARGO_BIN_EXE_trainer"))
		.args([
			"train-embed",
			cfg_path.to_str().unwrap(),
			"--device",
			"cpu",
			"--threads",
			"2",
		])
		.env_remove("MAILWOMAN_PROVENANCE_SIGNING_KEY")
		.env_remove("MAILWOMAN_PROVENANCE_SIGNING_KID")
		.output()
		.expect("run trainer train-embed");

	assert!(
		status.status.success(),
		"trainer train-embed failed: stdout={} stderr={}",
		String::from_utf8_lossy(&status.stdout),
		String::from_utf8_lossy(&status.stderr)
	);

	let training_json: Value =
		serde_json::from_str(&std::fs::read_to_string(out_dir.join("TRAINING.json")).unwrap()).unwrap();
	assert_eq!(training_json["license_branch"], "AGPL-3.0-only");
	assert!(training_json["parent"].is_null());
	assert!(training_json["corpus_manifest_sha256"].is_string());

	let final_dir = out_dir.join("final");
	assert!(final_dir.join("model.safetensors").is_file());
	assert!(final_dir.join("config.json").is_file());
	let prov_path = final_dir.join("model.provenance.json");
	assert!(prov_path.is_file());
	match verify_manifest(&prov_path, &TrustMap::default(), false) {
		ProvenanceVerification::Verified { payload, .. } => {
			assert_eq!(payload.attestation, "unattested");
			assert!(payload.parent.is_none());
			assert!(payload.artifacts.iter().any(|a| a.path == "model.safetensors"));
			assert!(payload.artifacts.iter().any(|a| a.path == "config.json"));
			assert!(payload.artifacts.iter().any(|a| a.path == "TRAINING.json"));
		}
		ProvenanceVerification::Refused { refusal, reason } => {
			panic!("provenance verification refused ({refusal}): {reason}");
		}
	}
}

#[cfg(feature = "commercial")]
#[test]
fn train_embed_commercial_refuses_without_grant_with_exit_code_3() {
	let dir = tempdir().unwrap();
	let cfg_path = dir.path().join("config.json");
	std::fs::write(&cfg_path, "{}").unwrap();

	let output = Command::new(env!("CARGO_BIN_EXE_trainer"))
		.args(["train-embed", cfg_path.to_str().unwrap(), "--device", "cpu"])
		.env_remove("MAILWOMAN_TRAINING_GRANT")
		.output()
		.expect("run commercial trainer train-embed");

	assert_eq!(output.status.code(), Some(3));
}
