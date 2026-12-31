// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Synthetic end-to-end integration tests for `mailwoman-parse` that run in CI without
//! requiring the 22 MB `model.mwn1` weights file on disk.

use std::path::PathBuf;
use std::sync::Arc;

use mailwoman_parse::{
    lexicon::parse_glx1_lexicon, normalize_input_case, ComponentTag, ModelArtifacts, ParseOptions,
    Parser,
};
use neural_infer::format::{
    flags, tensor_id, DType, FORMAT_VERSION, HEADER_AND_CONFIG_BYTES, MAGIC, MAX_BYTE_CONVS,
    NUM_CHANNELS, TENSOR_ENTRY_BYTES,
};

struct SyntheticTensor {
    id: u32,
    index: u32,
    dtype: DType,
    scale: f32,
    zero_point: i32,
    dims: [u32; 3],
    bytes: Vec<u8>,
}

fn f32_bytes(vals: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(vals.len() * 4);
    for &v in vals {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

fn align16(n: usize) -> usize {
    (n + 15) & !15
}

/// Builds a compact, valid 1-layer `MWN1` model with the external interface of the packaged card:
/// 7 soft-feed channels `[11, 5, 2, 1, 2, 5, 2]`, 49 BIO labels, 9 locales, `num_address_systems`,
/// 6 outcomes, `LOCALE_HINT`, and `OUTCOME_HINT`.
fn build_synthetic_v940_mwn1(num_address_systems: usize) -> Vec<u8> {
    let hidden = 16usize;
    let num_layers = 1usize;
    let num_heads = 2usize;
    let inter = 32usize;
    let max_seq_len = 128usize;
    let byte_vocab_size = 257usize;
    let byte_embed_dim = 8usize;
    let byte_window = 32usize;
    let byte_pad_id = 256u32;
    let byte_conv_kernels = [1usize, 3];
    let byte_conv_out = [8usize, 8];
    let stem_w = 16usize;
    let channel_dims: [usize; NUM_CHANNELS] = [11, 5, 2, 1, 2, 5, 2];
    let num_locales = 9usize;
    let num_outcomes = 6usize;
    let num_outcome_hints = 6usize;
    let num_labels = 49usize;
    let model_flags = flags::LOCALE_HEAD
        | flags::ADDRESS_SYSTEM_HEAD
        | flags::OUTCOME_HEAD
        | flags::LOCALE_HINT
        | flags::OUTCOME_HINT;

    fn push_u8(tensors: &mut Vec<SyntheticTensor>, id: u32, index: u32, elems: usize, fill: u8) {
        tensors.push(SyntheticTensor {
            id,
            index,
            dtype: DType::U8,
            scale: 0.01,
            zero_point: 128,
            dims: [elems as u32, 0, 0],
            bytes: vec![fill; elems],
        });
    }
    fn push_i8(tensors: &mut Vec<SyntheticTensor>, id: u32, index: u32, elems: usize, fill: i8) {
        tensors.push(SyntheticTensor {
            id,
            index,
            dtype: DType::I8,
            scale: 0.01,
            zero_point: 0,
            dims: [elems as u32, 0, 0],
            bytes: vec![fill as u8; elems],
        });
    }
    fn push_f32(tensors: &mut Vec<SyntheticTensor>, id: u32, index: u32, vals: Vec<f32>) {
        let len = vals.len() as u32;
        tensors.push(SyntheticTensor {
            id,
            index,
            dtype: DType::F32,
            scale: 1.0,
            zero_point: 0,
            dims: [len, 0, 0],
            bytes: f32_bytes(&vals),
        });
    }

    let mut tensors: Vec<SyntheticTensor> = Vec::new();
    let t = &mut tensors;

    push_u8(
        t,
        tensor_id::BYTE_EMBEDDINGS_WEIGHT,
        0,
        byte_vocab_size * byte_embed_dim,
        129,
    );
    for i in 0..2 {
        push_i8(
            t,
            tensor_id::BYTE_CONV_WEIGHT,
            i as u32,
            byte_conv_out[i] * byte_conv_kernels[i] * byte_embed_dim,
            1,
        );
        push_f32(
            t,
            tensor_id::BYTE_CONV_BIAS,
            i as u32,
            vec![0.0; byte_conv_out[i]],
        );
    }
    push_i8(t, tensor_id::BYTE_PROJ_WEIGHT, 0, hidden * stem_w, 1);
    push_f32(t, tensor_id::BYTE_PROJ_BIAS, 0, vec![0.0; hidden]);

    for (c, &dim) in channel_dims.iter().enumerate() {
        push_i8(t, tensor_id::CHANNEL_PROJ_WEIGHT, c as u32, hidden * dim, 1);
        push_f32(t, tensor_id::CHANNEL_PROJ_BIAS, c as u32, vec![0.0; hidden]);
        push_f32(t, tensor_id::CHANNEL_CUE, c as u32, vec![0.05; hidden]);
    }

    push_f32(t, tensor_id::INPUT_LN_WEIGHT, 0, vec![1.0; hidden]);
    push_f32(t, tensor_id::INPUT_LN_BIAS, 0, vec![0.0; hidden]);
    push_u8(
        t,
        tensor_id::LOCALE_HINT_EMBEDDING,
        0,
        (num_address_systems + 1) * hidden,
        128,
    );
    push_u8(
        t,
        tensor_id::OUTCOME_HINT_EMBEDDING,
        0,
        (num_outcome_hints + 1) * hidden,
        128,
    );

    // 1 transformer block.
    push_f32(t, tensor_id::BLOCK_LN1_WEIGHT, 0, vec![1.0; hidden]);
    push_f32(t, tensor_id::BLOCK_LN1_BIAS, 0, vec![0.0; hidden]);
    push_i8(
        t,
        tensor_id::BLOCK_ATTN_IN_PROJ_WEIGHT,
        0,
        3 * hidden * hidden,
        0,
    );
    push_f32(
        t,
        tensor_id::BLOCK_ATTN_IN_PROJ_BIAS,
        0,
        vec![0.0; 3 * hidden],
    );
    push_i8(
        t,
        tensor_id::BLOCK_ATTN_OUT_PROJ_WEIGHT,
        0,
        hidden * hidden,
        0,
    );
    push_f32(t, tensor_id::BLOCK_ATTN_OUT_PROJ_BIAS, 0, vec![0.0; hidden]);
    push_f32(t, tensor_id::BLOCK_LN2_WEIGHT, 0, vec![1.0; hidden]);
    push_f32(t, tensor_id::BLOCK_LN2_BIAS, 0, vec![0.0; hidden]);
    push_i8(t, tensor_id::BLOCK_FF0_WEIGHT, 0, inter * hidden, 0);
    push_f32(t, tensor_id::BLOCK_FF0_BIAS, 0, vec![0.0; inter]);
    push_i8(t, tensor_id::BLOCK_FF3_WEIGHT, 0, hidden * inter, 0);
    push_f32(t, tensor_id::BLOCK_FF3_BIAS, 0, vec![0.0; hidden]);

    push_f32(t, tensor_id::FINAL_LN_WEIGHT, 0, vec![1.0; hidden]);
    push_f32(t, tensor_id::FINAL_LN_BIAS, 0, vec![0.0; hidden]);

    push_i8(
        t,
        tensor_id::ADDRESS_SYSTEM_HEAD_WEIGHT,
        0,
        num_address_systems * hidden,
        0,
    );
    push_f32(
        t,
        tensor_id::ADDRESS_SYSTEM_HEAD_BIAS,
        0,
        vec![0.0; num_address_systems],
    );

    push_i8(
        t,
        tensor_id::OUTCOME_HEAD_WEIGHT,
        0,
        num_outcomes * hidden,
        0,
    );
    let mut outcome_bias = vec![0.0_f32; num_outcomes];
    outcome_bias[0] = 3.0; // Strongly favor "address"
    push_f32(t, tensor_id::OUTCOME_HEAD_BIAS, 0, outcome_bias);

    push_i8(t, tensor_id::LOCALE_HEAD_WEIGHT, 0, num_locales * hidden, 0);
    let mut locale_bias = vec![0.0_f32; num_locales];
    locale_bias[0] = 6.0; // Strongly favor "US"
    push_f32(t, tensor_id::LOCALE_HEAD_BIAS, 0, locale_bias);

    push_i8(t, tensor_id::LOCALE_FILM_WEIGHT, 0, 2 * hidden * hidden, 0);
    push_f32(t, tensor_id::LOCALE_FILM_BIAS, 0, vec![0.0; 2 * hidden]);

    // Bias `B-street` (index 17) high so Viterbi deterministically emits a street span.
    push_i8(t, tensor_id::CLASSIFIER_WEIGHT, 0, num_labels * hidden, 0);
    let mut cls_bias = vec![0.0_f32; num_labels];
    cls_bias[17] = 8.0; // B-street
    cls_bias[18] = 7.5; // I-street
    push_f32(t, tensor_id::CLASSIFIER_BIAS, 0, cls_bias);

    let header_bytes = align16(HEADER_AND_CONFIG_BYTES + tensors.len() * TENSOR_ENTRY_BYTES);
    let mut offsets = Vec::with_capacity(tensors.len());
    let mut cursor = header_bytes;
    for t in &tensors {
        offsets.push(cursor);
        cursor = align16(cursor + t.bytes.len());
    }

    let mut buf = vec![0u8; cursor];
    buf[0..4].copy_from_slice(&MAGIC);
    buf[4..8].copy_from_slice(&FORMAT_VERSION.to_le_bytes());
    buf[8..12].copy_from_slice(&model_flags.to_le_bytes());
    buf[12..16].copy_from_slice(&(header_bytes as u32).to_le_bytes());

    let mut write_w = |idx: usize, val: u32| {
        let off = 16 + idx * 4;
        buf[off..off + 4].copy_from_slice(&val.to_le_bytes());
    };
    write_w(0, hidden as u32);
    write_w(1, num_layers as u32);
    write_w(2, num_heads as u32);
    write_w(3, inter as u32);
    write_w(4, max_seq_len as u32);
    write_w(5, byte_vocab_size as u32);
    write_w(6, byte_embed_dim as u32);
    write_w(7, byte_window as u32);
    write_w(8, byte_pad_id);
    write_w(9, 2);
    for i in 0..MAX_BYTE_CONVS {
        write_w(10 + i, *byte_conv_kernels.get(i).unwrap_or(&0) as u32);
        write_w(18 + i, *byte_conv_out.get(i).unwrap_or(&0) as u32);
    }
    for (i, &dim) in channel_dims.iter().enumerate() {
        write_w(26 + i, dim as u32);
    }
    write_w(33, 0.5_f32.to_bits());
    write_w(34, 0);
    write_w(35, 0);
    write_w(36, 0);
    write_w(37, 0);
    write_w(38, 0);
    write_w(39, num_address_systems as u32);
    write_w(40, num_locales as u32);
    write_w(41, num_outcomes as u32);
    write_w(42, num_outcome_hints as u32);
    write_w(43, num_labels as u32);
    write_w(44, 0);
    write_w(45, 0);
    write_w(46, 0);
    write_w(47, 1e-5_f32.to_bits());
    write_w(48, tensors.len() as u32);

    for (i, (t, &off)) in tensors.iter().zip(offsets.iter()).enumerate() {
        let base = HEADER_AND_CONFIG_BYTES + i * TENSOR_ENTRY_BYTES;
        buf[base..base + 4].copy_from_slice(&t.id.to_le_bytes());
        buf[base + 4..base + 8].copy_from_slice(&t.index.to_le_bytes());
        buf[base + 8..base + 12].copy_from_slice(&(t.dtype as u32).to_le_bytes());
        buf[base + 12..base + 16].copy_from_slice(&t.scale.to_le_bytes());
        buf[base + 16..base + 20].copy_from_slice(&t.zero_point.to_le_bytes());
        buf[base + 20..base + 24].copy_from_slice(&t.dims[0].to_le_bytes());
        buf[base + 24..base + 28].copy_from_slice(&t.dims[1].to_le_bytes());
        buf[base + 28..base + 32].copy_from_slice(&t.dims[2].to_le_bytes());
        buf[base + 32..base + 40].copy_from_slice(&(off as u64).to_le_bytes());
        buf[base + 40..base + 48].copy_from_slice(&(t.bytes.len() as u64).to_le_bytes());
        buf[off..off + t.bytes.len()].copy_from_slice(&t.bytes);
    }

    buf
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../..")
        .canonicalize()
        .expect("repo root")
}

#[test]
fn synthetic_v940_dir_loads_all_seven_channels_and_parses_concurrently() {
    let root = repo_root();
    let weights_pkg = root.join("packages/neural-weights-en-us");
    let tmp =
        std::env::temp_dir().join(format!("mailwoman-parse-synthetic-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).unwrap();

    std::fs::copy(
        weights_pkg.join("model-card.json"),
        tmp.join("model-card.json"),
    )
    .unwrap();
    let card_json: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(tmp.join("model-card.json")).unwrap())
            .unwrap();
    let num_address_systems = card_json["address_systems"]["count"]
        .as_u64()
        .expect("model-card.json missing address_systems.count")
        as usize;
    std::fs::write(
        tmp.join("model.mwn1"),
        build_synthetic_v940_mwn1(num_address_systems),
    )
    .unwrap();
    std::fs::copy(
        weights_pkg.join("crf-transitions.json"),
        tmp.join("crf-transitions.json"),
    )
    .unwrap();

    // Minimal PCB1 binary for US ZIP 20500.
    let mut pcb1 = Vec::new();
    pcb1.extend_from_slice(b"PCB1");
    pcb1.extend_from_slice(&1u32.to_le_bytes());
    pcb1.push(1u8);
    pcb1.extend_from_slice(b"US");
    pcb1.push(5u8);
    pcb1.extend_from_slice(b"20500");
    pcb1.push(0u8);
    pcb1.extend_from_slice(&(14_160i16).to_le_bytes());
    pcb1.extend_from_slice(&(-14_022i16).to_le_bytes());
    std::fs::write(tmp.join("postcode-us.bin"), pcb1).unwrap();

    std::fs::write(
		tmp.join("anchor-lexicon-v1.json"),
		r#"{"feature_dim":5,"slots":["country","region","po_box","cedex","homograph"],"bits":{"country":1,"region":2,"po_box":4,"cedex":8,"homograph":16},"max_ngram":2,"entries":{"washington":2,"usa":1},"code_entries":{"DC":2}}"#,
	)
	.unwrap();
    std::fs::write(
		tmp.join("country-surface-lexicon-v1.json"),
		r#"{"feature_dim":2,"slots":["country_surface","country_ambiguous"],"bits":{"country_surface":1,"country_ambiguous":2},"max_ngram":2,"entries":{"usa":1},"code_entries":{"US":1}}"#,
	)
	.unwrap();
    std::fs::write(
		tmp.join("street-type-lexicon-v4.json"),
		r#"{"feature_dim":1,"slots":["street_type"],"bits":{"street_type":1},"max_ngram":1,"entries":{"ave":1,"highway":1},"code_entries":{},"rules":{"digit_guard":true}}"#,
	)
	.unwrap();
    std::fs::write(
		tmp.join("locality-surface-lexicon-v7.json"),
		r#"{"feature_dim":2,"slots":["locality","locality_homograph"],"bits":{"locality":1,"locality_homograph":2},"max_ngram":2,"entries":{"washington":1},"code_entries":{},"rules":{"digit_guard":true}}"#,
	)
	.unwrap();

    let artifacts = ModelArtifacts::from_dir(&tmp).unwrap();
    assert!(artifacts.crf_transitions_path.is_some());
    assert!(artifacts.anchor_lookup_path.is_some());
    assert!(artifacts.gazetteer_lexicon_path.is_some());
    assert!(artifacts.country_lexicon_path.is_some());
    assert!(artifacts.street_type_lexicon_path.is_some());
    assert!(artifacts.locality_surface_lexicon_path.is_some());

    let expected_version = card_json["version"].as_str();

    let parser = Arc::new(Parser::from_artifacts(&artifacts).unwrap());
    assert!(expected_version.is_some());
    assert_eq!(parser.model_version(), expected_version);
    assert_eq!(parser.labels().len(), 49);

    // Empty and whitespace inputs return cleanly without error.
    let empty = parser.parse("", None).unwrap();
    assert!(empty.tokens.is_empty());
    assert!(empty.spans.is_empty());
    let ws = parser.parse("   \t\n ", None).unwrap();
    assert!(ws.tokens.is_empty());
    assert!(ws.spans.is_empty());

    // Exercise all 7 channels (postcode 20500, DC, USA, Ave, Washington, code unit, Highway 54).
    let input = "1600 HIGHWAY 54 AVE NW, WASHINGTON DC 20500 USA";
    let out = parser
        .parse_with_options(
            input,
            &ParseOptions {
                locale: Some("en-US"),
                outcome_hint: Some("address"),
                case_normalization: true,
            },
        )
        .unwrap();
    assert_eq!(out.normalized_text, normalize_input_case(input));
    assert!(!out.tokens.is_empty());
    assert!(!out.spans.is_empty());
    assert!(out.components.get(ComponentTag::Street).is_some());
    assert_eq!(
        out.locale_country.as_ref().map(|lc| lc.country.as_str()),
        Some("US")
    );
    assert_eq!(out.outcome_distribution.as_ref().map(Vec::len), Some(6));

    // Concurrent parsing across threads reuses pooled scratchpads deterministically.
    let expected = out.clone();
    std::thread::scope(|s| {
        for _ in 0..4 {
            let p = Arc::clone(&parser);
            let exp = &expected;
            s.spawn(move || {
                let got = p
                    .parse_with_options(
                        input,
                        &ParseOptions {
                            locale: Some("en-US"),
                            outcome_hint: Some("address"),
                            case_normalization: true,
                        },
                    )
                    .unwrap();
                assert_eq!(got, *exp);
            });
        }
    });

    let _ = std::fs::remove_dir_all(&tmp);
}

#[test]
fn parses_glx1_binary_lexicon_format() {
    // Build a minimal valid GLX1 + PSM1 binary buffer matching `gazetteer-inference.ts`.
    let meta = br#"{"feature_dim":1,"slots":["street_type"],"bits":{"street_type":1},"max_ngram":2,"digit_guard":true}"#;
    let build_psm1 = |pairs: &[(&str, u8)]| -> Vec<u8> {
        let entry_count = pairs.len();
        let slots_len = 16usize;
        let mut key_bytes = Vec::new();
        let mut offsets = vec![0u32];
        for (k, _) in pairs {
            key_bytes.extend_from_slice(k.as_bytes());
            offsets.push(key_bytes.len() as u32);
        }
        let offsets_start = 32usize;
        let slots_start = offsets_start + (entry_count + 1) * 4;
        let values_start = slots_start + slots_len * 4;
        let key_bytes_start = (values_start + entry_count + 3) & !3;
        let mut buf = vec![0u8; key_bytes_start + key_bytes.len()];
        buf[0..4].copy_from_slice(b"PSM1");
        buf[4..6].copy_from_slice(&1u16.to_le_bytes());
        buf[6] = 1; // valueWidth = 1
        buf[8..12].copy_from_slice(&(entry_count as u32).to_le_bytes());
        buf[12..16].copy_from_slice(&(entry_count as u32).to_le_bytes());
        buf[16..20].copy_from_slice(&(slots_len as u32).to_le_bytes());
        buf[20..24].copy_from_slice(&(key_bytes.len() as u32).to_le_bytes());
        for (i, &off) in offsets.iter().enumerate() {
            buf[offsets_start + i * 4..offsets_start + (i + 1) * 4]
                .copy_from_slice(&off.to_le_bytes());
        }
        for (i, &(_, v)) in pairs.iter().enumerate() {
            buf[values_start + i] = v;
        }
        buf[key_bytes_start..key_bytes_start + key_bytes.len()].copy_from_slice(&key_bytes);
        buf
    };

    let entries_psm1 = build_psm1(&[("avenue", 1), ("rue", 1)]);
    let codes_psm1 = build_psm1(&[]);
    let meta_start = 20usize;
    let entries_start = (meta_start + meta.len() + 3) & !3;
    let codes_start = (entries_start + entries_psm1.len() + 3) & !3;
    let mut glx = vec![0u8; codes_start + codes_psm1.len()];
    glx[0..4].copy_from_slice(b"GLX1");
    glx[4..6].copy_from_slice(&1u16.to_le_bytes());
    glx[8..12].copy_from_slice(&(meta.len() as u32).to_le_bytes());
    glx[12..16].copy_from_slice(&(entries_psm1.len() as u32).to_le_bytes());
    glx[16..20].copy_from_slice(&(codes_psm1.len() as u32).to_le_bytes());
    glx[meta_start..meta_start + meta.len()].copy_from_slice(meta);
    glx[entries_start..entries_start + entries_psm1.len()].copy_from_slice(&entries_psm1);
    glx[codes_start..codes_start + codes_psm1.len()].copy_from_slice(&codes_psm1);

    let lex = parse_glx1_lexicon(&glx, "test.bin").unwrap();
    assert_eq!(lex.feature_dim, 1);
    assert_eq!(lex.max_ngram, 2);
    assert!(lex.digit_guard);
    assert_eq!(lex.entries.get("avenue"), Some(&1));
    assert_eq!(lex.entries.get("rue"), Some(&1));
}
