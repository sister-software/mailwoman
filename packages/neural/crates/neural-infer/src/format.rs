// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Flat, 16-byte-aligned binary weight container (`MWN1`) for Mailwoman byte-stem encoders.
//!
//! All payloads sit at 16-byte-aligned offsets inside one contiguous byte buffer so the
//! WebAssembly runtime reads weights directly from linear memory without protobuf parsing,
//! weight repacking, or a second copy.

/// Magic bytes identifying a Mailwoman neural weight container (`MWN1`).
pub const MAGIC: [u8; 4] = *b"MWN1";

/// Container format version implemented by this crate.
pub const FORMAT_VERSION: u32 = 1;

/// Fixed byte length of the file header plus model configuration block (16-byte aligned).
pub const HEADER_AND_CONFIG_BYTES: usize = 224;

/// Fixed byte length of one tensor directory entry (16-byte aligned).
pub const TENSOR_ENTRY_BYTES: usize = 48;

/// Maximum number of parallel byte-stem convolutions supported by the header.
pub const MAX_BYTE_CONVS: usize = 8;

/// Number of soft-feed channels in `mtf_channels::encoder::CHANNEL_NAMES` order:
/// `anchor`, `gazetteer`, `country`, `street_type`, `locality_surface`, `code_unit`, `route`.
pub const NUM_CHANNELS: usize = 7;

/// Architecture feature flags stored in header `flags`.
pub mod flags {
    pub const REL_POS_BIAS: u32 = 1 << 0;
    pub const GRAMMAR_SMEAR: u32 = 1 << 1;
    pub const LOCALE_HEAD: u32 = 1 << 2;
    pub const ADDRESS_SYSTEM_HEAD: u32 = 1 << 3;
    pub const OUTCOME_HEAD: u32 = 1 << 4;
    pub const OUTCOME_ATTN_POOL: u32 = 1 << 5;
    pub const LOCALE_HINT: u32 = 1 << 6;
    pub const OUTCOME_HINT: u32 = 1 << 7;
    pub const SPAN_SCORER: u32 = 1 << 8;
    pub const EMBEDDING_HEAD: u32 = 1 << 9;
    pub const EMBEDDING_L2_NORM: u32 = 1 << 10;
    pub const CORRUPTION_HEAD: u32 = 1 << 11;
    pub const CASE_EMBEDDINGS: u32 = 1 << 12;
    pub const BOUNDARY_EMBEDDINGS: u32 = 1 << 13;
    pub const ENVIRONMENT_HEAD: u32 = 1 << 14;
}

/// Element storage type of a tensor payload.
#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DType {
    F32 = 0,
    I8 = 1,
    U8 = 2,
    I32 = 3,
}

impl DType {
    pub fn from_u32(v: u32) -> Option<Self> {
        match v {
            0 => Some(Self::F32),
            1 => Some(Self::I8),
            2 => Some(Self::U8),
            3 => Some(Self::I32),
            _ => None,
        }
    }

    pub const fn elem_bytes(self) -> usize {
        match self {
            Self::F32 | Self::I32 => 4,
            Self::I8 | Self::U8 => 1,
        }
    }
}

/// Stable numeric tensor identifiers stored in the `MWN1` directory.
pub mod tensor_id {
    pub const BYTE_EMBEDDINGS_WEIGHT: u32 = 1;
    pub const BYTE_CONV_WEIGHT: u32 = 2;
    pub const BYTE_CONV_BIAS: u32 = 3;
    pub const BYTE_PROJ_WEIGHT: u32 = 4;
    pub const BYTE_PROJ_BIAS: u32 = 5;
    pub const CHANNEL_PROJ_WEIGHT: u32 = 6;
    pub const CHANNEL_PROJ_BIAS: u32 = 7;
    pub const CHANNEL_CUE: u32 = 8;
    pub const INPUT_LN_WEIGHT: u32 = 9;
    pub const INPUT_LN_BIAS: u32 = 10;
    pub const LOCALE_HINT_EMBEDDING: u32 = 11;
    pub const OUTCOME_HINT_EMBEDDING: u32 = 12;
    pub const CASE_EMBEDDINGS_WEIGHT: u32 = 13;
    pub const BOUNDARY_EMBEDDINGS_WEIGHT: u32 = 14;

    pub const BLOCK_LN1_WEIGHT: u32 = 20;
    pub const BLOCK_LN1_BIAS: u32 = 21;
    pub const BLOCK_ATTN_IN_PROJ_WEIGHT: u32 = 22;
    pub const BLOCK_ATTN_IN_PROJ_BIAS: u32 = 23;
    pub const BLOCK_ATTN_REL_POS_BIAS: u32 = 24;
    pub const BLOCK_ATTN_OUT_PROJ_WEIGHT: u32 = 25;
    pub const BLOCK_ATTN_OUT_PROJ_BIAS: u32 = 26;
    pub const BLOCK_LN2_WEIGHT: u32 = 27;
    pub const BLOCK_LN2_BIAS: u32 = 28;
    pub const BLOCK_FF0_WEIGHT: u32 = 29;
    pub const BLOCK_FF0_BIAS: u32 = 30;
    pub const BLOCK_FF3_WEIGHT: u32 = 31;
    pub const BLOCK_FF3_BIAS: u32 = 32;

    pub const GRAMMAR_HEAD_WEIGHT: u32 = 40;
    pub const GRAMMAR_HEAD_BIAS: u32 = 41;
    pub const GRAMMAR_HINT_PRIOR: u32 = 42;
    pub const SYSTEM_TO_GRAMMAR_FAMILY: u32 = 43;
    pub const SMEAR_FILM_WEIGHT: u32 = 44;
    pub const SMEAR_FILM_BIAS: u32 = 45;
    pub const SMEAR_LORA_DOWN: u32 = 46;
    pub const SMEAR_LORA_UP: u32 = 47;

    pub const FINAL_LN_WEIGHT: u32 = 50;
    pub const FINAL_LN_BIAS: u32 = 51;
    pub const ADDRESS_SYSTEM_HEAD_WEIGHT: u32 = 52;
    pub const ADDRESS_SYSTEM_HEAD_BIAS: u32 = 53;
    pub const OUTCOME_ATTN_QUERY_WEIGHT: u32 = 54;
    pub const OUTCOME_ATTN_QUERY_BIAS: u32 = 55;
    pub const OUTCOME_HEAD_WEIGHT: u32 = 56;
    pub const OUTCOME_HEAD_BIAS: u32 = 57;
    pub const LOCALE_HEAD_WEIGHT: u32 = 58;
    pub const LOCALE_HEAD_BIAS: u32 = 59;
    pub const LOCALE_FILM_WEIGHT: u32 = 60;
    pub const LOCALE_FILM_BIAS: u32 = 61;
    pub const CLASSIFIER_WEIGHT: u32 = 62;
    pub const CLASSIFIER_BIAS: u32 = 63;
    pub const SPAN_START_PROJ_WEIGHT: u32 = 64;
    pub const SPAN_START_PROJ_BIAS: u32 = 65;
    pub const SPAN_END_PROJ_WEIGHT: u32 = 66;
    pub const SPAN_END_PROJ_BIAS: u32 = 67;
    pub const SPAN_TYPE_OUT_WEIGHT: u32 = 68;
    pub const SPAN_TYPE_OUT_BIAS: u32 = 69;
    pub const EMBEDDING_PROJ_WEIGHT: u32 = 70;
    pub const EMBEDDING_PROJ_BIAS: u32 = 71;
    pub const CORRUPTION_BOTTLENECK_WEIGHT: u32 = 72;
    pub const CORRUPTION_BOTTLENECK_BIAS: u32 = 73;
    pub const CORRUPTION_HEAD_WEIGHT: u32 = 74;
    pub const CORRUPTION_HEAD_BIAS: u32 = 75;
    pub const ENVIRONMENT_HEAD_WEIGHT: u32 = 76;
    pub const ENVIRONMENT_HEAD_BIAS: u32 = 77;
}

/// Model architecture dimensions parsed from the `MWN1` header.
#[derive(Clone, Debug)]
pub struct ModelConfig {
    pub flags: u32,
    pub hidden_size: usize,
    pub num_layers: usize,
    pub num_heads: usize,
    pub intermediate_size: usize,
    pub max_seq_len: usize,
    pub byte_vocab_size: usize,
    pub byte_embed_dim: usize,
    pub byte_window: usize,
    pub byte_pad_id: u32,
    pub num_byte_convs: usize,
    pub byte_conv_kernels: [usize; MAX_BYTE_CONVS],
    pub byte_conv_out_channels: [usize; MAX_BYTE_CONVS],
    pub channel_dims: [usize; NUM_CHANNELS],
    pub country_ambiguous_scale: f32,
    pub rel_pos_max_dist: usize,
    pub grammar_layer: usize,
    pub smear_start_layer: usize,
    pub num_grammar_families: usize,
    pub smear_rank: usize,
    pub num_address_systems: usize,
    pub num_locales: usize,
    pub num_outcomes: usize,
    pub num_outcome_hints: usize,
    pub num_labels: usize,
    pub span_dim: usize,
    pub max_span: usize,
    pub span_types: usize,
    pub layer_norm_eps: f32,
    pub embedding_dim: usize,
    pub num_corruption_classes: usize,
    pub corruption_bottleneck_dim: usize,
    /// Derived from `ENVIRONMENT_HEAD_BIAS.dims[0]` when `flags::ENVIRONMENT_HEAD` is set.
    pub environment_dim: usize,
}

impl ModelConfig {
    pub const fn has_flag(&self, flag: u32) -> bool {
        (self.flags & flag) != 0
    }

    pub const fn has_classifier(&self) -> bool {
        self.num_labels > 0
    }

    pub const fn has_embedding(&self) -> bool {
        self.has_flag(flags::EMBEDDING_HEAD) || self.num_labels == 0
    }

    pub const fn effective_embedding_dim(&self) -> usize {
        if !self.has_embedding() {
            0
        } else if self.embedding_dim > 0 {
            self.embedding_dim
        } else {
            self.hidden_size
        }
    }

    pub const fn has_corruption_head(&self) -> bool {
        self.has_flag(flags::CORRUPTION_HEAD) && self.num_corruption_classes > 0
    }

    pub fn stem_concat_width(&self) -> usize {
        self.byte_conv_out_channels[..self.num_byte_convs]
            .iter()
            .sum()
    }

    pub const fn head_dim(&self) -> usize {
        self.hidden_size / self.num_heads
    }
}

/// One validated directory entry pointing into the `MWN1` buffer.
#[derive(Clone, Copy, Debug)]
pub struct TensorDesc {
    pub id: u32,
    pub index: u32,
    pub dtype: DType,
    pub scale: f32,
    pub zero_point: i32,
    pub dims: [usize; 3],
    pub offset: usize,
    pub byte_len: usize,
}

/// Pre-indexed tensor descriptors for O(1) lookup during forward execution.
#[derive(Clone, Debug)]
pub struct BlockTensors {
    pub ln1_w: TensorDesc,
    pub ln1_b: TensorDesc,
    pub attn_in_w: TensorDesc,
    pub attn_in_b: TensorDesc,
    pub rel_pos_bias: Option<TensorDesc>,
    pub attn_out_w: TensorDesc,
    pub attn_out_b: TensorDesc,
    pub ln2_w: TensorDesc,
    pub ln2_b: TensorDesc,
    pub ff0_w: TensorDesc,
    pub ff0_b: TensorDesc,
    pub ff3_w: TensorDesc,
    pub ff3_b: TensorDesc,
    pub smear_film_w: Option<TensorDesc>,
    pub smear_film_b: Option<TensorDesc>,
    pub smear_lora_down: Option<TensorDesc>,
    pub smear_lora_up: Option<TensorDesc>,
}

/// Pre-indexed channel projection and cue descriptors.
#[derive(Clone, Copy, Debug)]
pub struct ChannelTensors {
    pub proj_w: TensorDesc,
    pub proj_b: TensorDesc,
    pub cue: TensorDesc,
}

/// Validated `MWN1` model metadata referencing payloads inside an owned byte buffer.
#[derive(Clone, Debug)]
pub struct ParsedModel {
    pub config: ModelConfig,
    pub byte_embeddings: TensorDesc,
    pub byte_conv_w: Vec<TensorDesc>,
    pub byte_conv_b: Vec<TensorDesc>,
    pub byte_proj_w: TensorDesc,
    pub byte_proj_b: TensorDesc,
    pub case_embeddings: Option<TensorDesc>,
    pub boundary_embeddings: Option<TensorDesc>,
    pub channels: [Option<ChannelTensors>; NUM_CHANNELS],
    pub input_ln_w: TensorDesc,
    pub input_ln_b: TensorDesc,
    pub locale_hint_emb: Option<TensorDesc>,
    pub outcome_hint_emb: Option<TensorDesc>,
    pub blocks: Vec<BlockTensors>,
    pub grammar_head_w: Option<TensorDesc>,
    pub grammar_head_b: Option<TensorDesc>,
    pub grammar_hint_prior: Option<TensorDesc>,
    pub system_to_grammar_family: Option<TensorDesc>,
    pub final_ln_w: TensorDesc,
    pub final_ln_b: TensorDesc,
    pub address_system_w: Option<TensorDesc>,
    pub address_system_b: Option<TensorDesc>,
    pub outcome_attn_q_w: Option<TensorDesc>,
    pub outcome_attn_q_b: Option<TensorDesc>,
    pub outcome_head_w: Option<TensorDesc>,
    pub outcome_head_b: Option<TensorDesc>,
    pub locale_head_w: Option<TensorDesc>,
    pub locale_head_b: Option<TensorDesc>,
    pub locale_film_w: Option<TensorDesc>,
    pub locale_film_b: Option<TensorDesc>,
    pub classifier_w: Option<TensorDesc>,
    pub classifier_b: Option<TensorDesc>,
    pub span_start_w: Option<TensorDesc>,
    pub span_start_b: Option<TensorDesc>,
    pub span_end_w: Option<TensorDesc>,
    pub span_end_b: Option<TensorDesc>,
    pub span_type_w: Option<TensorDesc>,
    pub span_type_b: Option<TensorDesc>,
    pub embedding_proj_w: Option<TensorDesc>,
    pub embedding_proj_b: Option<TensorDesc>,
    pub corruption_bottleneck_w: Option<TensorDesc>,
    pub corruption_bottleneck_b: Option<TensorDesc>,
    pub corruption_head_w: Option<TensorDesc>,
    pub corruption_head_b: Option<TensorDesc>,
    pub environment_head_w: Option<TensorDesc>,
    pub environment_head_b: Option<TensorDesc>,
}

fn read_u32(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes(buf[off..off + 4].try_into().unwrap())
}

fn read_i32(buf: &[u8], off: usize) -> i32 {
    i32::from_le_bytes(buf[off..off + 4].try_into().unwrap())
}

fn read_f32(buf: &[u8], off: usize) -> f32 {
    f32::from_le_bytes(buf[off..off + 4].try_into().unwrap())
}

fn read_u64(buf: &[u8], off: usize) -> u64 {
    u64::from_le_bytes(buf[off..off + 8].try_into().unwrap())
}

impl ParsedModel {
    /// Parses and validates an `MWN1` container in place without copying any tensor payloads.
    pub fn parse(buf: &[u8]) -> Result<Self, String> {
        if buf.len() < HEADER_AND_CONFIG_BYTES {
            return Err(format!(
                "MWN1 buffer is {} bytes; header requires at least {HEADER_AND_CONFIG_BYTES}",
                buf.len()
            ));
        }
        if buf[0..4] != MAGIC {
            return Err("invalid MWN1 magic header".to_string());
        }
        let version = read_u32(buf, 4);
        if version != FORMAT_VERSION {
            return Err(format!(
                "unsupported MWN1 version {version}; expected {FORMAT_VERSION}"
            ));
        }
        let model_flags = read_u32(buf, 8);
        let header_bytes = read_u32(buf, 12) as usize;
        if header_bytes < HEADER_AND_CONFIG_BYTES
            || header_bytes > buf.len()
            || !header_bytes.is_multiple_of(16)
        {
            return Err(format!("invalid MWN1 header_bytes {header_bytes}"));
        }

        let w = |idx: usize| read_u32(buf, 16 + idx * 4);
        let wf = |idx: usize| read_f32(buf, 16 + idx * 4);

        let hidden_size = w(0) as usize;
        let num_layers = w(1) as usize;
        let num_heads = w(2) as usize;
        let intermediate_size = w(3) as usize;
        let max_seq_len = w(4) as usize;
        let byte_vocab_size = w(5) as usize;
        let byte_embed_dim = w(6) as usize;
        let byte_window = w(7) as usize;
        let byte_pad_id = w(8);
        let num_byte_convs = w(9) as usize;

        if hidden_size == 0
            || num_layers == 0
            || num_heads == 0
            || !hidden_size.is_multiple_of(num_heads)
        {
            return Err("invalid transformer dimensions in MWN1 config".to_string());
        }
        if max_seq_len == 0 || byte_window == 0 || byte_vocab_size == 0 || byte_embed_dim == 0 {
            return Err("invalid byte-stem dimensions in MWN1 config".to_string());
        }
        if num_byte_convs == 0 || num_byte_convs > MAX_BYTE_CONVS {
            return Err(format!(
                "num_byte_convs {num_byte_convs} outside 1..={MAX_BYTE_CONVS}"
            ));
        }

        let mut byte_conv_kernels = [0usize; MAX_BYTE_CONVS];
        let mut byte_conv_out_channels = [0usize; MAX_BYTE_CONVS];
        for i in 0..MAX_BYTE_CONVS {
            byte_conv_kernels[i] = w(10 + i) as usize;
            byte_conv_out_channels[i] = w(18 + i) as usize;
        }
        let mut channel_dims = [0usize; NUM_CHANNELS];
        for (i, slot) in channel_dims.iter_mut().enumerate() {
            *slot = w(26 + i) as usize;
        }
        let country_ambiguous_scale = wf(33);
        let rel_pos_max_dist = w(34) as usize;
        let grammar_layer = w(35) as usize;
        let smear_start_layer = w(36) as usize;
        let num_grammar_families = w(37) as usize;
        let smear_rank = w(38) as usize;
        let num_address_systems = w(39) as usize;
        let num_locales = w(40) as usize;
        let num_outcomes = w(41) as usize;
        let num_outcome_hints = w(42) as usize;
        let num_labels = w(43) as usize;
        let span_dim = w(44) as usize;
        let max_span = w(45) as usize;
        let span_types = w(46) as usize;
        let layer_norm_eps = wf(47);
        let tensor_count = w(48) as usize;
        let embedding_dim = w(49) as usize;
        let num_corruption_classes = w(50) as usize;
        let corruption_bottleneck_dim = w(51) as usize;

        let dir_end = HEADER_AND_CONFIG_BYTES + tensor_count * TENSOR_ENTRY_BYTES;
        if dir_end > header_bytes {
            return Err(format!(
                "tensor directory ({dir_end} bytes) exceeds header_bytes ({header_bytes})"
            ));
        }

        let mut entries = Vec::with_capacity(tensor_count);
        for i in 0..tensor_count {
            let base = HEADER_AND_CONFIG_BYTES + i * TENSOR_ENTRY_BYTES;
            let id = read_u32(buf, base);
            let index = read_u32(buf, base + 4);
            let dtype = DType::from_u32(read_u32(buf, base + 8))
                .ok_or_else(|| format!("tensor {i} has unknown dtype"))?;
            let scale = read_f32(buf, base + 12);
            let zero_point = read_i32(buf, base + 16);
            let dim0 = read_u32(buf, base + 20) as usize;
            let dim1 = read_u32(buf, base + 24) as usize;
            let dim2 = read_u32(buf, base + 28) as usize;
            let offset = usize::try_from(read_u64(buf, base + 32))
                .map_err(|_| "tensor offset overflows usize".to_string())?;
            let byte_len = usize::try_from(read_u64(buf, base + 40))
                .map_err(|_| "tensor byte_len overflows usize".to_string())?;

            if !offset.is_multiple_of(16) || offset < header_bytes {
                return Err(format!(
                    "tensor id={id} idx={index} offset {offset} is misaligned"
                ));
            }
            let end = offset
                .checked_add(byte_len)
                .ok_or_else(|| "tensor end overflows usize".to_string())?;
            if end > buf.len() {
                return Err(format!(
                    "tensor id={id} idx={index} range {offset}..{end} exceeds buffer len {}",
                    buf.len()
                ));
            }
            entries.push(TensorDesc {
                id,
                index,
                dtype,
                scale,
                zero_point,
                dims: [dim0, dim1, dim2],
                offset,
                byte_len,
            });
        }

        let config = ModelConfig {
            flags: model_flags,
            hidden_size,
            num_layers,
            num_heads,
            intermediate_size,
            max_seq_len,
            byte_vocab_size,
            byte_embed_dim,
            byte_window,
            byte_pad_id,
            num_byte_convs,
            byte_conv_kernels,
            byte_conv_out_channels,
            channel_dims,
            country_ambiguous_scale,
            rel_pos_max_dist,
            grammar_layer,
            smear_start_layer,
            num_grammar_families,
            smear_rank,
            num_address_systems,
            num_locales,
            num_outcomes,
            num_outcome_hints,
            num_labels,
            span_dim,
            max_span,
            span_types,
            layer_norm_eps,
            embedding_dim,
            num_corruption_classes,
            corruption_bottleneck_dim,
            environment_dim: 0,
        };

        let find = |id: u32,
                    index: usize,
                    dtype: DType,
                    expected_elems: usize|
         -> Result<TensorDesc, String> {
            let desc = entries
                .iter()
                .copied()
                .find(|e| e.id == id && e.index == index as u32)
                .ok_or_else(|| format!("missing tensor id={id} index={index}"))?;
            if desc.dtype != dtype {
                return Err(format!(
                    "tensor id={id} index={index} has dtype {:?}, expected {dtype:?}",
                    desc.dtype
                ));
            }
            let expected_bytes = expected_elems * dtype.elem_bytes();
            if desc.byte_len != expected_bytes {
                return Err(format!(
                    "tensor id={id} index={index} has {} bytes, expected {expected_bytes}",
                    desc.byte_len
                ));
            }
            Ok(desc)
        };

        let h = config.hidden_size;
        let inter = config.intermediate_size;

        let byte_embeddings = find(
            tensor_id::BYTE_EMBEDDINGS_WEIGHT,
            0,
            DType::U8,
            config.byte_vocab_size * config.byte_embed_dim,
        )?;

        let mut byte_conv_w = Vec::with_capacity(config.num_byte_convs);
        let mut byte_conv_b = Vec::with_capacity(config.num_byte_convs);
        for i in 0..config.num_byte_convs {
            let k = config.byte_conv_kernels[i];
            let out = config.byte_conv_out_channels[i];
            if k == 0 || out == 0 {
                return Err(format!("byte conv {i} has invalid kernel={k} out={out}"));
            }
            byte_conv_w.push(find(
                tensor_id::BYTE_CONV_WEIGHT,
                i,
                DType::I8,
                out * k * config.byte_embed_dim,
            )?);
            byte_conv_b.push(find(tensor_id::BYTE_CONV_BIAS, i, DType::F32, out)?);
        }
        let stem_w = config.stem_concat_width();
        let byte_proj_w = find(tensor_id::BYTE_PROJ_WEIGHT, 0, DType::I8, h * stem_w)?;
        let byte_proj_b = find(tensor_id::BYTE_PROJ_BIAS, 0, DType::F32, h)?;

        let case_embeddings = if config.has_flag(flags::CASE_EMBEDDINGS) {
            let desc = entries
                .iter()
                .copied()
                .find(|e| e.id == tensor_id::CASE_EMBEDDINGS_WEIGHT && e.index == 0)
                .ok_or_else(|| "missing CASE_EMBEDDINGS_WEIGHT tensor".to_string())?;
            if desc.dtype != DType::U8 || desc.dims[0] == 0 || desc.dims[1] != h {
                return Err(format!(
                    "invalid case_embeddings tensor dims {:?}",
                    desc.dims
                ));
            }
            Some(find(
                tensor_id::CASE_EMBEDDINGS_WEIGHT,
                0,
                DType::U8,
                desc.dims[0] * h,
            )?)
        } else {
            None
        };
        let boundary_embeddings = if config.has_flag(flags::BOUNDARY_EMBEDDINGS) {
            let desc = entries
                .iter()
                .copied()
                .find(|e| e.id == tensor_id::BOUNDARY_EMBEDDINGS_WEIGHT && e.index == 0)
                .ok_or_else(|| "missing BOUNDARY_EMBEDDINGS_WEIGHT tensor".to_string())?;
            if desc.dtype != DType::U8 || desc.dims[0] == 0 || desc.dims[1] != h {
                return Err(format!(
                    "invalid boundary_embeddings tensor dims {:?}",
                    desc.dims
                ));
            }
            Some(find(
                tensor_id::BOUNDARY_EMBEDDINGS_WEIGHT,
                0,
                DType::U8,
                desc.dims[0] * h,
            )?)
        } else {
            None
        };

        let mut channels = [None; NUM_CHANNELS];
        for (c, &dim) in config.channel_dims.iter().enumerate() {
            if dim > 0 {
                channels[c] = Some(ChannelTensors {
                    proj_w: find(tensor_id::CHANNEL_PROJ_WEIGHT, c, DType::I8, h * dim)?,
                    proj_b: find(tensor_id::CHANNEL_PROJ_BIAS, c, DType::F32, h)?,
                    cue: find(tensor_id::CHANNEL_CUE, c, DType::F32, h)?,
                });
            }
        }

        let input_ln_w = find(tensor_id::INPUT_LN_WEIGHT, 0, DType::F32, h)?;
        let input_ln_b = find(tensor_id::INPUT_LN_BIAS, 0, DType::F32, h)?;

        let locale_hint_emb = if config.has_flag(flags::LOCALE_HINT) {
            Some(find(
                tensor_id::LOCALE_HINT_EMBEDDING,
                0,
                DType::U8,
                (config.num_address_systems + 1) * h,
            )?)
        } else {
            None
        };
        let outcome_hint_emb = if config.has_flag(flags::OUTCOME_HINT) {
            Some(find(
                tensor_id::OUTCOME_HINT_EMBEDDING,
                0,
                DType::U8,
                (config.num_outcome_hints + 1) * h,
            )?)
        } else {
            None
        };

        let has_rel_pos = config.has_flag(flags::REL_POS_BIAS);
        let has_smear = config.has_flag(flags::GRAMMAR_SMEAR);
        if has_smear {
            if config.grammar_layer == 0 || config.grammar_layer > config.num_layers {
                return Err("invalid grammar_layer in MWN1 config".to_string());
            }
            if config.num_grammar_families == 0 || config.smear_rank == 0 {
                return Err("invalid grammar/smear dims in MWN1 config".to_string());
            }
        }

        let mut blocks = Vec::with_capacity(config.num_layers);
        for layer in 0..config.num_layers {
            let rel_pos_bias = if has_rel_pos {
                Some(find(
                    tensor_id::BLOCK_ATTN_REL_POS_BIAS,
                    layer,
                    DType::U8,
                    (2 * config.rel_pos_max_dist + 1) * config.num_heads,
                )?)
            } else {
                None
            };
            let (smear_film_w, smear_film_b, smear_lora_down, smear_lora_up) =
                if has_smear && layer >= config.smear_start_layer {
                    let g = config.num_grammar_families;
                    let r = config.smear_rank;
                    (
                        Some(find(
                            tensor_id::SMEAR_FILM_WEIGHT,
                            layer,
                            DType::I8,
                            2 * h * g,
                        )?),
                        Some(find(tensor_id::SMEAR_FILM_BIAS, layer, DType::F32, 2 * h)?),
                        Some(find(
                            tensor_id::SMEAR_LORA_DOWN,
                            layer,
                            DType::I8,
                            g * h * r,
                        )?),
                        Some(find(tensor_id::SMEAR_LORA_UP, layer, DType::I8, g * r * h)?),
                    )
                } else {
                    (None, None, None, None)
                };

            blocks.push(BlockTensors {
                ln1_w: find(tensor_id::BLOCK_LN1_WEIGHT, layer, DType::F32, h)?,
                ln1_b: find(tensor_id::BLOCK_LN1_BIAS, layer, DType::F32, h)?,
                attn_in_w: find(
                    tensor_id::BLOCK_ATTN_IN_PROJ_WEIGHT,
                    layer,
                    DType::I8,
                    3 * h * h,
                )?,
                attn_in_b: find(tensor_id::BLOCK_ATTN_IN_PROJ_BIAS, layer, DType::F32, 3 * h)?,
                rel_pos_bias,
                attn_out_w: find(
                    tensor_id::BLOCK_ATTN_OUT_PROJ_WEIGHT,
                    layer,
                    DType::I8,
                    h * h,
                )?,
                attn_out_b: find(tensor_id::BLOCK_ATTN_OUT_PROJ_BIAS, layer, DType::F32, h)?,
                ln2_w: find(tensor_id::BLOCK_LN2_WEIGHT, layer, DType::F32, h)?,
                ln2_b: find(tensor_id::BLOCK_LN2_BIAS, layer, DType::F32, h)?,
                ff0_w: find(tensor_id::BLOCK_FF0_WEIGHT, layer, DType::I8, inter * h)?,
                ff0_b: find(tensor_id::BLOCK_FF0_BIAS, layer, DType::F32, inter)?,
                ff3_w: find(tensor_id::BLOCK_FF3_WEIGHT, layer, DType::I8, h * inter)?,
                ff3_b: find(tensor_id::BLOCK_FF3_BIAS, layer, DType::F32, h)?,
                smear_film_w,
                smear_film_b,
                smear_lora_down,
                smear_lora_up,
            });
        }

        let (grammar_head_w, grammar_head_b, grammar_hint_prior, system_to_grammar_family) =
            if has_smear {
                let g = config.num_grammar_families;
                let lut = entries
                    .iter()
                    .copied()
                    .find(|e| e.id == tensor_id::SYSTEM_TO_GRAMMAR_FAMILY && e.index == 0);
                if let Some(d) = lut {
                    if d.dtype != DType::I32 || d.byte_len == 0 || !d.byte_len.is_multiple_of(4) {
                        return Err("invalid system_to_grammar_family tensor".to_string());
                    }
                }
                (
                    Some(find(tensor_id::GRAMMAR_HEAD_WEIGHT, 0, DType::I8, g * h)?),
                    Some(find(tensor_id::GRAMMAR_HEAD_BIAS, 0, DType::F32, g)?),
                    Some(find(
                        tensor_id::GRAMMAR_HINT_PRIOR,
                        0,
                        DType::U8,
                        (g + 1) * g,
                    )?),
                    lut,
                )
            } else {
                (None, None, None, None)
            };

        let final_ln_w = find(tensor_id::FINAL_LN_WEIGHT, 0, DType::F32, h)?;
        let final_ln_b = find(tensor_id::FINAL_LN_BIAS, 0, DType::F32, h)?;

        let (address_system_w, address_system_b) = if config.has_flag(flags::ADDRESS_SYSTEM_HEAD) {
            (
                Some(find(
                    tensor_id::ADDRESS_SYSTEM_HEAD_WEIGHT,
                    0,
                    DType::I8,
                    config.num_address_systems * h,
                )?),
                Some(find(
                    tensor_id::ADDRESS_SYSTEM_HEAD_BIAS,
                    0,
                    DType::F32,
                    config.num_address_systems,
                )?),
            )
        } else {
            (None, None)
        };

        let (outcome_attn_q_w, outcome_attn_q_b) =
            if config.has_flag(flags::OUTCOME_HEAD) && config.has_flag(flags::OUTCOME_ATTN_POOL) {
                (
                    Some(find(tensor_id::OUTCOME_ATTN_QUERY_WEIGHT, 0, DType::I8, h)?),
                    Some(find(tensor_id::OUTCOME_ATTN_QUERY_BIAS, 0, DType::F32, 1)?),
                )
            } else {
                (None, None)
            };

        let (outcome_head_w, outcome_head_b) = if config.has_flag(flags::OUTCOME_HEAD) {
            (
                Some(find(
                    tensor_id::OUTCOME_HEAD_WEIGHT,
                    0,
                    DType::I8,
                    config.num_outcomes * h,
                )?),
                Some(find(
                    tensor_id::OUTCOME_HEAD_BIAS,
                    0,
                    DType::F32,
                    config.num_outcomes,
                )?),
            )
        } else {
            (None, None)
        };

        let (locale_head_w, locale_head_b, locale_film_w, locale_film_b) =
            if config.has_flag(flags::LOCALE_HEAD) {
                (
                    Some(find(
                        tensor_id::LOCALE_HEAD_WEIGHT,
                        0,
                        DType::I8,
                        config.num_locales * h,
                    )?),
                    Some(find(
                        tensor_id::LOCALE_HEAD_BIAS,
                        0,
                        DType::F32,
                        config.num_locales,
                    )?),
                    Some(find(
                        tensor_id::LOCALE_FILM_WEIGHT,
                        0,
                        DType::I8,
                        2 * h * h,
                    )?),
                    Some(find(tensor_id::LOCALE_FILM_BIAS, 0, DType::F32, 2 * h)?),
                )
            } else {
                (None, None, None, None)
            };

        let has_entry = |id: u32, index: usize| -> bool {
            entries
                .iter()
                .any(|e| e.id == id && e.index == index as u32)
        };

        let (classifier_w, classifier_b) = if config.num_labels > 0 {
            (
                Some(find(
                    tensor_id::CLASSIFIER_WEIGHT,
                    0,
                    DType::I8,
                    config.num_labels * h,
                )?),
                Some(find(
                    tensor_id::CLASSIFIER_BIAS,
                    0,
                    DType::F32,
                    config.num_labels,
                )?),
            )
        } else {
            if has_entry(tensor_id::CLASSIFIER_WEIGHT, 0)
                || has_entry(tensor_id::CLASSIFIER_BIAS, 0)
            {
                return Err(
                    "classifier tensors present in MWN1 directory while num_labels is 0"
                        .to_string(),
                );
            }
            (None, None)
        };

        let (span_start_w, span_start_b, span_end_w, span_end_b, span_type_w, span_type_b) =
            if config.has_flag(flags::SPAN_SCORER) {
                let d = config.span_dim;
                let t = config.span_types;
                if d == 0 || t == 0 || config.max_span == 0 {
                    return Err("invalid span_scorer dims in MWN1 config".to_string());
                }
                (
                    Some(find(
                        tensor_id::SPAN_START_PROJ_WEIGHT,
                        0,
                        DType::I8,
                        d * h,
                    )?),
                    Some(find(tensor_id::SPAN_START_PROJ_BIAS, 0, DType::F32, d)?),
                    Some(find(tensor_id::SPAN_END_PROJ_WEIGHT, 0, DType::I8, d * h)?),
                    Some(find(tensor_id::SPAN_END_PROJ_BIAS, 0, DType::F32, d)?),
                    Some(find(tensor_id::SPAN_TYPE_OUT_WEIGHT, 0, DType::I8, t * d)?),
                    Some(find(tensor_id::SPAN_TYPE_OUT_BIAS, 0, DType::F32, t)?),
                )
            } else {
                (None, None, None, None, None, None)
            };

        let has_emb_proj_w = has_entry(tensor_id::EMBEDDING_PROJ_WEIGHT, 0);
        let has_emb_proj_b = has_entry(tensor_id::EMBEDDING_PROJ_BIAS, 0);
        if has_emb_proj_w != has_emb_proj_b {
            return Err(
                "incomplete embedding projection head: weight and bias must both be present"
                    .to_string(),
            );
        }
        if config.has_flag(flags::EMBEDDING_L2_NORM) && !config.has_embedding() {
            return Err(
                "EMBEDDING_L2_NORM flag requires EMBEDDING_HEAD or an encoder-only model"
                    .to_string(),
            );
        }
        let (embedding_proj_w, embedding_proj_b) = if has_emb_proj_w {
            if !config.has_embedding() {
                return Err(
                    "embedding projection tensors present without EMBEDDING_HEAD flag".to_string(),
                );
            }
            if config.embedding_dim == 0 {
                return Err(
                    "embedding projection tensors require non-zero embedding_dim".to_string(),
                );
            }
            (
                Some(find(
                    tensor_id::EMBEDDING_PROJ_WEIGHT,
                    0,
                    DType::I8,
                    config.embedding_dim * h,
                )?),
                Some(find(
                    tensor_id::EMBEDDING_PROJ_BIAS,
                    0,
                    DType::F32,
                    config.embedding_dim,
                )?),
            )
        } else {
            if config.embedding_dim > 0 {
                if !config.has_embedding() {
                    return Err(
                        "non-zero embedding_dim declared without EMBEDDING_HEAD flag".to_string(),
                    );
                }
                if config.embedding_dim != h {
                    return Err(format!(
                        "embedding_dim {} differs from hidden_size {h} without embedding projection tensors",
                        config.embedding_dim
                    ));
                }
            }
            (None, None)
        };

        let (
            corruption_bottleneck_w,
            corruption_bottleneck_b,
            corruption_head_w,
            corruption_head_b,
        ) = if config.has_flag(flags::CORRUPTION_HEAD) {
            let classes = config.num_corruption_classes;
            if classes == 0 {
                return Err("CORRUPTION_HEAD flag requires num_corruption_classes > 0".to_string());
            }
            let b_dim = config.corruption_bottleneck_dim;
            if b_dim > 0 {
                (
                    Some(find(
                        tensor_id::CORRUPTION_BOTTLENECK_WEIGHT,
                        0,
                        DType::I8,
                        b_dim * h,
                    )?),
                    Some(find(
                        tensor_id::CORRUPTION_BOTTLENECK_BIAS,
                        0,
                        DType::F32,
                        b_dim,
                    )?),
                    Some(find(
                        tensor_id::CORRUPTION_HEAD_WEIGHT,
                        0,
                        DType::I8,
                        classes * b_dim,
                    )?),
                    Some(find(
                        tensor_id::CORRUPTION_HEAD_BIAS,
                        0,
                        DType::F32,
                        classes,
                    )?),
                )
            } else {
                if has_entry(tensor_id::CORRUPTION_BOTTLENECK_WEIGHT, 0)
                    || has_entry(tensor_id::CORRUPTION_BOTTLENECK_BIAS, 0)
                {
                    return Err(
                        "corruption bottleneck tensors present while corruption_bottleneck_dim is 0"
                            .to_string(),
                    );
                }
                (
                    None,
                    None,
                    Some(find(
                        tensor_id::CORRUPTION_HEAD_WEIGHT,
                        0,
                        DType::I8,
                        classes * h,
                    )?),
                    Some(find(
                        tensor_id::CORRUPTION_HEAD_BIAS,
                        0,
                        DType::F32,
                        classes,
                    )?),
                )
            }
        } else {
            if config.num_corruption_classes > 0 || config.corruption_bottleneck_dim > 0 {
                return Err(
                    "corruption head dimensions declared without CORRUPTION_HEAD flag".to_string(),
                );
            }
            (None, None, None, None)
        };

        let mut config = config;
        let (environment_head_w, environment_head_b) = if config.has_flag(flags::ENVIRONMENT_HEAD) {
            let bias_desc = entries
                .iter()
                .copied()
                .find(|e| e.id == tensor_id::ENVIRONMENT_HEAD_BIAS && e.index == 0)
                .ok_or_else(|| "missing ENVIRONMENT_HEAD_BIAS tensor".to_string())?;
            let env_dim = bias_desc.dims[0];
            if env_dim == 0 {
                return Err("ENVIRONMENT_HEAD_BIAS has dim 0".to_string());
            }
            let env_in = h + if has_smear {
                config.num_grammar_families
            } else {
                0
            };
            config.environment_dim = env_dim;
            (
                Some(find(
                    tensor_id::ENVIRONMENT_HEAD_WEIGHT,
                    0,
                    DType::I8,
                    env_dim * env_in,
                )?),
                Some(find(
                    tensor_id::ENVIRONMENT_HEAD_BIAS,
                    0,
                    DType::F32,
                    env_dim,
                )?),
            )
        } else {
            (None, None)
        };

        Ok(Self {
            config,
            byte_embeddings,
            byte_conv_w,
            byte_conv_b,
            byte_proj_w,
            byte_proj_b,
            case_embeddings,
            boundary_embeddings,
            channels,
            input_ln_w,
            input_ln_b,
            locale_hint_emb,
            outcome_hint_emb,
            blocks,
            grammar_head_w,
            grammar_head_b,
            grammar_hint_prior,
            system_to_grammar_family,
            final_ln_w,
            final_ln_b,
            address_system_w,
            address_system_b,
            outcome_attn_q_w,
            outcome_attn_q_b,
            outcome_head_w,
            outcome_head_b,
            locale_head_w,
            locale_head_b,
            locale_film_w,
            locale_film_b,
            classifier_w,
            classifier_b,
            span_start_w,
            span_start_b,
            span_end_w,
            span_end_b,
            span_type_w,
            span_type_b,
            embedding_proj_w,
            embedding_proj_b,
            corruption_bottleneck_w,
            corruption_bottleneck_b,
            corruption_head_w,
            corruption_head_b,
            environment_head_w,
            environment_head_b,
        })
    }
}

/// Zero-copy slice helpers over a 16-byte-aligned `MWN1` buffer.
#[inline]
pub fn slice_u8<'a>(buf: &'a [u8], desc: &TensorDesc) -> &'a [u8] {
    &buf[desc.offset..desc.offset + desc.byte_len]
}

#[inline]
pub fn slice_i8<'a>(buf: &'a [u8], desc: &TensorDesc) -> &'a [i8] {
    let bytes = &buf[desc.offset..desc.offset + desc.byte_len];
    // SAFETY: `i8` has alignment 1 and identical layout to `u8`.
    unsafe { core::slice::from_raw_parts(bytes.as_ptr().cast::<i8>(), bytes.len()) }
}

#[inline]
pub fn slice_f32<'a>(buf: &'a [u8], desc: &TensorDesc) -> &'a [f32] {
    let bytes = &buf[desc.offset..desc.offset + desc.byte_len];
    debug_assert_eq!(bytes.as_ptr().align_offset(4), 0);
    // SAFETY: `buf` is 16-byte aligned and every tensor offset is a multiple of 16, so `bytes` is 4-byte aligned.
    // Target architecture (`wasm32`, x86_64, aarch64) is little-endian.
    unsafe { core::slice::from_raw_parts(bytes.as_ptr().cast::<f32>(), bytes.len() / 4) }
}

#[inline]
pub fn slice_i32<'a>(buf: &'a [u8], desc: &TensorDesc) -> &'a [i32] {
    let bytes = &buf[desc.offset..desc.offset + desc.byte_len];
    debug_assert_eq!(bytes.as_ptr().align_offset(4), 0);
    // SAFETY: `buf` is 16-byte aligned and every tensor offset is a multiple of 16, so `bytes` is 4-byte aligned.
    unsafe { core::slice::from_raw_parts(bytes.as_ptr().cast::<i32>(), bytes.len() / 4) }
}
