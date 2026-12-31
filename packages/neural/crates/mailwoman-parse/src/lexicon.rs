// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Lexicon loader supporting both JSON (`*.json`) and `GLX1`/`PSM1` binary (`*.bin`) lexicons.
//!
//! Both formats load directly into `mtf_channels::gazetteer::Lexicon` so painting reuses
//! `mtf_channels::gazetteer` with zero duplicated phrase-matching logic.

use std::collections::HashMap;
use std::path::Path;

use mtf_channels::gazetteer::Lexicon;
use serde::Deserialize;

use crate::error::{Error, Result};

const GLX1_MAGIC: [u8; 4] = *b"GLX1";
const GLX1_VERSION: u16 = 1;
const GLX1_HEADER_BYTES: usize = 20;

const PSM1_MAGIC: [u8; 4] = *b"PSM1";
const PSM1_VERSION: u16 = 1;
const PSM1_HEADER_BYTES: usize = 32;

const fn align4(offset: usize) -> usize {
    (offset + 3) & !3
}

fn read_u16(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes(buf[off..off + 2].try_into().unwrap())
}

fn read_u32(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes(buf[off..off + 4].try_into().unwrap())
}

fn read_i32(buf: &[u8], off: usize) -> i32 {
    i32::from_le_bytes(buf[off..off + 4].try_into().unwrap())
}

#[derive(Deserialize)]
struct Glx1Meta {
    feature_dim: usize,
    slots: Vec<String>,
    bits: HashMap<String, u64>,
    max_ngram: usize,
    #[serde(default)]
    digit_guard: bool,
}

fn parse_psm1_entries(buf: &[u8], source: &str) -> Result<HashMap<String, u64>> {
    if buf.len() < PSM1_HEADER_BYTES {
        return Err(Error::Artifact(format!(
            "{source}: PSM1 buffer too small ({} bytes)",
            buf.len()
        )));
    }
    if buf[0..4] != PSM1_MAGIC {
        return Err(Error::Artifact(format!("{source}: bad PSM1 magic")));
    }
    let version = read_u16(buf, 4);
    if version != PSM1_VERSION {
        return Err(Error::Artifact(format!(
            "{source}: unsupported PSM1 version {version}"
        )));
    }
    let value_width = buf[6] as usize;
    if value_width != 1 && value_width != 4 {
        return Err(Error::Artifact(format!(
            "{source}: invalid PSM1 value_width {value_width}"
        )));
    }
    let _size = read_u32(buf, 8) as usize;
    let entry_count = read_u32(buf, 12) as usize;
    let slots_len = read_u32(buf, 16) as usize;
    let bytes_len = read_u32(buf, 20) as usize;

    let offsets_start = PSM1_HEADER_BYTES;
    let offsets_bytes = (entry_count + 1) * 4;
    let slots_start = offsets_start + offsets_bytes;
    let slots_bytes = slots_len * 4;
    let values_start = slots_start + slots_bytes;
    let values_bytes = entry_count * value_width;
    let key_bytes_start = align4(values_start + values_bytes);
    let total = key_bytes_start + bytes_len;
    if buf.len() < total {
        return Err(Error::Artifact(format!(
            "{source}: truncated PSM1 buffer (need {total} bytes, got {})",
            buf.len()
        )));
    }

    let key_bytes = &buf[key_bytes_start..key_bytes_start + bytes_len];
    let mut map = HashMap::with_capacity(entry_count);
    for i in 0..entry_count {
        let k_start = read_u32(buf, offsets_start + i * 4) as usize;
        let k_end = read_u32(buf, offsets_start + (i + 1) * 4) as usize;
        if k_end < k_start || k_end > bytes_len {
            return Err(Error::Artifact(format!(
                "{source}: corrupt PSM1 key range {k_start}..{k_end}"
            )));
        }
        let key = std::str::from_utf8(&key_bytes[k_start..k_end])
            .map_err(|e| Error::Artifact(format!("{source}: invalid UTF-8 key in PSM1: {e}")))?;
        let val = if value_width == 1 {
            u64::from(buf[values_start + i])
        } else {
            let raw = read_i32(buf, values_start + i * 4);
            u64::try_from(raw)
                .map_err(|_| Error::Artifact(format!("{source}: negative bitmask {raw} in PSM1")))?
        };
        map.insert(key.to_string(), val);
    }
    Ok(map)
}

/// Parses a `GLX1` binary lexicon (`*.bin`) into `mtf_channels::gazetteer::Lexicon`.
pub fn parse_glx1_lexicon(buf: &[u8], source: &str) -> Result<Lexicon> {
    if buf.len() < GLX1_HEADER_BYTES {
        return Err(Error::Artifact(format!(
            "{source}: GLX1 buffer too small ({} bytes)",
            buf.len()
        )));
    }
    if buf[0..4] != GLX1_MAGIC {
        return Err(Error::Artifact(format!("{source}: bad GLX1 magic")));
    }
    let version = read_u16(buf, 4);
    if version != GLX1_VERSION {
        return Err(Error::Artifact(format!(
            "{source}: unsupported GLX1 version {version}"
        )));
    }
    let meta_len = read_u32(buf, 8) as usize;
    let entries_len = read_u32(buf, 12) as usize;
    let code_entries_len = read_u32(buf, 16) as usize;

    let meta_start = GLX1_HEADER_BYTES;
    let entries_start = align4(meta_start + meta_len);
    let code_entries_start = align4(entries_start + entries_len);
    let total = code_entries_start + code_entries_len;
    if buf.len() < total {
        return Err(Error::Artifact(format!(
            "{source}: truncated GLX1 buffer (need {total} bytes, got {})",
            buf.len()
        )));
    }

    let meta_text = std::str::from_utf8(&buf[meta_start..meta_start + meta_len])
        .map_err(|e| Error::Artifact(format!("{source}: invalid UTF-8 GLX1 meta: {e}")))?;
    let meta: Glx1Meta = serde_json::from_str(meta_text)
        .map_err(|e| Error::Artifact(format!("{source}: invalid GLX1 meta JSON: {e}")))?;

    let slot_bits = meta
        .slots
        .iter()
        .map(|slot| {
            meta.bits.get(slot).copied().ok_or_else(|| {
                Error::Artifact(format!("{source}: GLX1 slot {slot:?} missing in bits"))
            })
        })
        .collect::<Result<Vec<_>>>()?;
    if meta.feature_dim != slot_bits.len() {
        return Err(Error::Artifact(format!(
            "{source}: GLX1 feature_dim {} != slots length {}",
            meta.feature_dim,
            slot_bits.len()
        )));
    }

    let entries = parse_psm1_entries(&buf[entries_start..entries_start + entries_len], source)?;
    let code_entries = parse_psm1_entries(
        &buf[code_entries_start..code_entries_start + code_entries_len],
        source,
    )?;

    Ok(Lexicon {
        feature_dim: meta.feature_dim,
        slot_bits,
        max_ngram: meta.max_ngram,
        entries,
        code_entries,
        digit_guard: meta.digit_guard,
    })
}

/// Loads a lexicon from either a `GLX1` binary (`*.bin`) or JSON (`*.json`) file.
pub fn load_lexicon(path: &Path) -> Result<Lexicon> {
    let bytes = std::fs::read(path).map_err(|source| Error::Io {
        path: path.to_path_buf(),
        source,
    })?;
    let source = path.display().to_string();
    if bytes.len() >= 4 && bytes[0..4] == GLX1_MAGIC {
        return parse_glx1_lexicon(&bytes, &source);
    }
    let text = String::from_utf8(bytes)
        .map_err(|e| Error::Artifact(format!("{source}: invalid UTF-8 JSON lexicon: {e}")))?;
    Ok(Lexicon::from_json(&text, &source)?)
}
