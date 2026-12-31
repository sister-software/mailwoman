// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Postcode-anchor channel lookup supporting both `PCB1` binaries (`postcode-*.bin`) and JSON
//! anchor tables (`mtf_channels::anchor::AnchorLookup`).
//!
//! Mirrors `BinaryAnchorLookup`, `postcodeCompactKey`, `anchoredPostcodeSpans`, and
//! `buildAnchorFeatures` in `packages/neural/lib/channels/anchor-inference.ts` and
//! `packages/postcode/lib/binary-resolver.ts`.

use std::collections::HashMap;
use std::path::Path;

use mtf_channels::anchor::{anchor_key, PostcodeCandidate};
use mtf_channels::python_text::is_space;
use mtf_channels::sphere2vec::{encode_sphere2vec_postcode, SPHERE2VEC_POSTCODE_DIM};
use mtf_channels::{Channel, Piece};

use crate::error::{Error, Result};
use crate::model_card::LOCALE_COUNTRIES;

/// Legacy pre-v14 anchor feature width: 9-locale posterior plus normalized `(lat/90, lon/180)`.
pub const LEGACY_ANCHOR_DIM: usize = LOCALE_COUNTRIES.len() + 2;
/// v14 Sphere2Vec anchor feature width: 9-locale posterior plus 27-dim Sphere2Vec encoding.
pub const SPHERE2VEC_ANCHOR_DIM: usize = LOCALE_COUNTRIES.len() + SPHERE2VEC_POSTCODE_DIM;

/// PCB1 magic (`"PCB1"` little-endian).
const PCB1_MAGIC: [u8; 4] = *b"PCB1";
/// Bytes after each fixed-width key in a PCB1 record: `countryIdx: u8`, `lat: i16`, `lon: i16`.
const PCB1_REC_TAIL: usize = 5;
/// Latitude quantization scale matching `LAT_Q` in `packages/postcode/lib/binary-resolver.ts`.
const LAT_Q: f64 = 32_767.0 / 90.0;
/// Longitude quantization scale matching `LON_Q` in `packages/postcode/lib/binary-resolver.ts`.
const LON_Q: f64 = 32_767.0 / 180.0;

/// One postcode anchor entry: country posterior weights and mean centroid.
#[derive(Debug, Clone)]
struct AnchorEntry {
    /// `(country_code, weight)` preserving insertion order.
    posterior: Vec<(String, f64)>,
    lat: f64,
    lon: f64,
}

impl AnchorEntry {
    fn fold(&mut self, other: &AnchorEntry) {
        for (country, _) in &other.posterior {
            if let Some(slot) = self.posterior.iter_mut().find(|(c, _)| c == country) {
                slot.1 = 1.0;
            } else {
                self.posterior.push((country.clone(), 1.0));
            }
        }
        if other.lat != 0.0 || other.lon != 0.0 {
            if self.lat == 0.0 && self.lon == 0.0 {
                self.lat = other.lat;
                self.lon = other.lon;
            } else {
                self.lat = (self.lat + other.lat) / 2.0;
                self.lon = (self.lon + other.lon) / 2.0;
            }
        }
    }

    fn restrict(&self, allowed: &[String]) -> Option<AnchorEntry> {
        let kept: Vec<(String, f64)> = self
            .posterior
            .iter()
            .filter(|(c, w)| *w > 0.0 && allowed.iter().any(|a| a == c))
            .cloned()
            .collect();
        if kept.is_empty() {
            None
        } else {
            Some(AnchorEntry {
                posterior: kept,
                lat: self.lat,
                lon: self.lon,
            })
        }
    }

    /// Fixed-width feature vector matching `anchorFeatureVector` in `anchor-inference.ts`
    /// and `AnchorLookup::feature_vector` in `mtf-channels/src/anchor.rs`.
    ///
    /// Emits either the legacy 11-dim layout (`[9 locales, lat/90, lon/180]`) or the v14
    /// 36-dim Sphere2Vec layout (`[9 locales, 27 Sphere2Vec]`) selected by `target_dim`.
    fn feature_vector(&self, target_dim: usize) -> Result<Vec<f64>> {
        if target_dim != LEGACY_ANCHOR_DIM && target_dim != SPHERE2VEC_ANCHOR_DIM {
            return Err(Error::Inference(format!(
                "unsupported anchor feature dimension {target_dim}: expected {LEGACY_ANCHOR_DIM} or {SPHERE2VEC_ANCHOR_DIM}"
            )));
        }
        let locales = LOCALE_COUNTRIES.len();
        let mut vec = vec![0.0_f64; target_dim];
        let mut total = 0.0_f64;
        for (country, weight) in &self.posterior {
            let upper = country.to_ascii_uppercase();
            if let Some(idx) = LOCALE_COUNTRIES.iter().position(|&l| l == upper) {
                vec[idx] = *weight;
                total += *weight;
            }
        }
        if total > 0.0 {
            for slot in &mut vec[..locales] {
                *slot /= total;
            }
        }
        if target_dim == LEGACY_ANCHOR_DIM {
            vec[locales] = (self.lat / 90.0).clamp(-1.0, 1.0);
            vec[locales + 1] = (self.lon / 180.0).clamp(-1.0, 1.0);
        } else {
            let geo = encode_sphere2vec_postcode(self.lat, self.lon);
            for (i, v) in geo.into_iter().enumerate() {
                vec[locales + i] = f64::from(v);
            }
        }
        Ok(vec)
    }
}

/// Compact postcode truncation match mirroring `postcodeCompactKey` in `packages/codex/lib/labels/postcode/compact.ts`.
struct CompactPostcodeMatch {
    country: &'static str,
    key: String,
    coarser_key: Option<String>,
}

fn is_uk_compact_unit(s: &str) -> bool {
    // `^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$` (already space-stripped and uppercased).
    let b = s.as_bytes();
    for area in 1..=2usize {
        for opt in 0..=1usize {
            let n = area + 1 + opt + 1 + 2;
            if b.len() != n {
                continue;
            }
            if !b[..area].iter().all(u8::is_ascii_uppercase) {
                continue;
            }
            if !b[area].is_ascii_digit() {
                continue;
            }
            if opt == 1 && !(b[area + 1].is_ascii_uppercase() || b[area + 1].is_ascii_digit()) {
                continue;
            }
            let tail = &b[area + 1 + opt..];
            if tail[0].is_ascii_digit()
                && tail[1].is_ascii_uppercase()
                && tail[2].is_ascii_uppercase()
            {
                return true;
            }
        }
    }
    false
}

fn is_nl_pc6(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 6
        && b[0..4].iter().all(u8::is_ascii_digit)
        && b[4].is_ascii_uppercase()
        && b[5].is_ascii_uppercase()
}

fn is_ca_unit(s: &str) -> bool {
    // `^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$`
    let b = s.as_bytes();
    if b.len() != 6 {
        return false;
    }
    let is_first = |c: u8| matches!(c, b'A' | b'B' | b'C' | b'E' | b'G' | b'H' | b'J'..=b'N' | b'P' | b'R'..=b'T' | b'V' | b'X' | b'Y');
    let is_letter = |c: u8| matches!(c, b'A' | b'B' | b'C' | b'E' | b'G' | b'H' | b'J'..=b'N' | b'P' | b'R'..=b'T' | b'V'..=b'Z');
    is_first(b[0])
        && b[1].is_ascii_digit()
        && is_letter(b[2])
        && b[3].is_ascii_digit()
        && is_letter(b[4])
        && b[5].is_ascii_digit()
}

fn is_ie_eircode(s: &str) -> bool {
    // `^[AC-FHKNPRTV-Y]\d[0-9W][0-9AC-FHKNPRTV-Y]{4}$`
    let b = s.as_bytes();
    if b.len() != 7 {
        return false;
    }
    let is_eircode_letter = |c: u8| matches!(c, b'A' | b'C'..=b'F' | b'H' | b'K' | b'N' | b'P' | b'R' | b'T' | b'V'..=b'Y');
    is_eircode_letter(b[0])
        && b[1].is_ascii_digit()
        && (b[2].is_ascii_digit() || b[2] == b'W')
        && b[3..7]
            .iter()
            .all(|&c| c.is_ascii_digit() || is_eircode_letter(c))
}

fn postcode_compact_key(postcode: &str) -> Option<CompactPostcodeMatch> {
    let normalized: String = postcode
        .chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_uppercase)
        .collect();
    if normalized.is_empty() {
        return None;
    }
    if is_uk_compact_unit(&normalized) {
        let key = normalized[..normalized.len() - 2].to_string();
        let coarser_key =
            (normalized.len() > 3).then(|| normalized[..normalized.len() - 3].to_string());
        return Some(CompactPostcodeMatch {
            country: "GB",
            key,
            coarser_key,
        });
    }
    if is_nl_pc6(&normalized) {
        return Some(CompactPostcodeMatch {
            country: "NL",
            key: normalized[..4].to_string(),
            coarser_key: None,
        });
    }
    if is_ca_unit(&normalized) {
        return Some(CompactPostcodeMatch {
            country: "CA",
            key: normalized[..3].to_string(),
            coarser_key: None,
        });
    }
    if is_ie_eircode(&normalized) {
        return Some(CompactPostcodeMatch {
            country: "IE",
            key: normalized[..3].to_string(),
            coarser_key: None,
        });
    }
    None
}

/// In-place binary search reader over one `PCB1` binary file (`postcode-<cc>.bin`).
#[derive(Debug, Clone)]
pub struct Pcb1Lookup {
    buf: Vec<u8>,
    count: usize,
    countries: Vec<String>,
    key_width: usize,
    rec_size: usize,
    rec_base: usize,
}

impl Pcb1Lookup {
    /// Parses and validates a `PCB1` binary buffer.
    pub fn from_bytes(buf: Vec<u8>, source: &str) -> Result<Self> {
        if buf.len() < 10 {
            return Err(Error::Artifact(format!(
                "{source}: PCB1 buffer too small ({} bytes)",
                buf.len()
            )));
        }
        if buf[0..4] != PCB1_MAGIC {
            return Err(Error::Artifact(format!("{source}: bad PCB1 magic")));
        }
        let count = u32::from_le_bytes(buf[4..8].try_into().unwrap()) as usize;
        let country_count = buf[8] as usize;
        let header_end = 9 + country_count * 2 + 1;
        if buf.len() < header_end {
            return Err(Error::Artifact(format!(
                "{source}: PCB1 header truncated (need {header_end} bytes, got {})",
                buf.len()
            )));
        }
        let mut countries = Vec::with_capacity(country_count);
        let mut o = 9;
        for _ in 0..country_count {
            countries.push(format!("{}{}", buf[o] as char, buf[o + 1] as char));
            o += 2;
        }
        let key_width = buf[o] as usize;
        o += 1;
        let rec_size = key_width + PCB1_REC_TAIL;
        let expected_len = o
            .checked_add(count.saturating_mul(rec_size))
            .ok_or_else(|| Error::Artifact(format!("{source}: PCB1 record table size overflow")))?;
        if buf.len() < expected_len {
            return Err(Error::Artifact(format!(
                "{source}: PCB1 records truncated (need {expected_len} bytes, got {})",
                buf.len()
            )));
        }
        Ok(Self {
            buf,
            count,
            countries,
            key_width,
            rec_size,
            rec_base: o,
        })
    }

    fn compare_key(&self, record_idx: usize, query: &[u8]) -> std::cmp::Ordering {
        let off = self.rec_base + record_idx * self.rec_size;
        for j in 0..self.key_width {
            let rec_b = self.buf[off + j];
            let q_b = if j < query.len() { query[j] & 0x7f } else { 0 };
            if rec_b != q_b {
                return rec_b.cmp(&q_b);
            }
        }
        std::cmp::Ordering::Equal
    }

    fn same_keys(&self, a: usize, b: usize) -> bool {
        let x = self.rec_base + a * self.rec_size;
        let y = self.rec_base + b * self.rec_size;
        self.buf[x..x + self.key_width] == self.buf[y..y + self.key_width]
    }

    fn decode_place(&self, record_idx: usize) -> (&str, f64, f64) {
        let tail = self.rec_base + record_idx * self.rec_size + self.key_width;
        let country_idx = self.buf[tail] as usize;
        let country = self.countries.get(country_idx).map_or("", String::as_str);
        let lat_q = i16::from_le_bytes([self.buf[tail + 1], self.buf[tail + 2]]);
        let lon_q = i16::from_le_bytes([self.buf[tail + 3], self.buf[tail + 4]]);
        (country, f64::from(lat_q) / LAT_Q, f64::from(lon_q) / LON_Q)
    }

    fn lookup_entry(&self, postcode: &str, required_country: Option<&str>) -> Option<AnchorEntry> {
        let q = postcode.as_bytes();
        if q.is_empty() || q.len() > self.key_width || self.count == 0 {
            return None;
        }
        let mut lo = 0usize;
        let mut hi = self.count;
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            if self.compare_key(mid, q) == std::cmp::Ordering::Less {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        if lo >= self.count || self.compare_key(lo, q) != std::cmp::Ordering::Equal {
            return None;
        }
        let mut posterior: Vec<(String, f64)> = Vec::new();
        let mut lat_sum = 0.0_f64;
        let mut lon_sum = 0.0_f64;
        let mut centroid_count = 0usize;
        let mut i = lo;
        while i < self.count && (i == lo || self.same_keys(lo, i)) {
            let (country, lat, lon) = self.decode_place(i);
            if required_country.is_none_or(|req| req == country) {
                if !posterior.iter().any(|(c, _)| c == country) {
                    posterior.push((country.to_string(), 1.0));
                }
                if lat != 0.0 || lon != 0.0 {
                    lat_sum += lat;
                    lon_sum += lon;
                    centroid_count += 1;
                }
            }
            i += 1;
        }
        if posterior.is_empty() {
            return None;
        }
        Some(AnchorEntry {
            posterior,
            lat: if centroid_count > 0 {
                lat_sum / centroid_count as f64
            } else {
                0.0
            },
            lon: if centroid_count > 0 {
                lon_sum / centroid_count as f64
            } else {
                0.0
            },
        })
    }
}

fn is_binary_key(postcode: &str) -> bool {
    !postcode.is_empty() && postcode.bytes().all(|b| (1..=0x7f).contains(&b))
}

/// Multi-file `PCB1` binary anchor lookup matching `BinaryAnchorLookup` in `anchor-inference.ts`.
#[derive(Debug, Clone)]
pub struct BinaryAnchorLookup {
    resolvers: Vec<Pcb1Lookup>,
}

impl BinaryAnchorLookup {
    pub fn new(resolvers: Vec<Pcb1Lookup>) -> Self {
        Self { resolvers }
    }

    fn lookup_exact(&self, postcode: &str, required_country: Option<&str>) -> Option<AnchorEntry> {
        let mut merged: Option<AnchorEntry> = None;
        for resolver in &self.resolvers {
            let Some(entry) = resolver.lookup_entry(postcode, required_country) else {
                continue;
            };
            match &mut merged {
                Some(existing) => existing.fold(&entry),
                None => merged = Some(entry),
            }
        }
        merged
    }

    fn get(&self, postcode: &str) -> Option<AnchorEntry> {
        if !is_binary_key(postcode) {
            return None;
        }
        if let Some(exact) = self.lookup_exact(postcode, None) {
            return Some(exact);
        }
        let compact = postcode_compact_key(postcode)?;
        self.lookup_exact(&compact.key, Some(compact.country))
    }

    /// Paints the anchor channel over `raw` and `pieces` using `postal` postcode candidates.
    pub fn paint(
        &self,
        raw: &[char],
        candidates: &[PostcodeCandidate],
        country_codes: &[String],
        pieces: &[Piece],
        target_dim: usize,
    ) -> Result<Channel> {
        paint_with_lookup(raw, candidates, country_codes, pieces, target_dim, |key| {
            self.get(key)
        })
    }
}

fn paint_with_lookup(
    raw: &[char],
    candidates: &[PostcodeCandidate],
    country_codes: &[String],
    pieces: &[Piece],
    target_dim: usize,
    lookup_entry: impl Fn(&str) -> Option<AnchorEntry>,
) -> Result<Channel> {
    if target_dim != LEGACY_ANCHOR_DIM && target_dim != SPHERE2VEC_ANCHOR_DIM {
        return Err(Error::Inference(format!(
            "unsupported anchor feature dimension {target_dim}: expected {LEGACY_ANCHOR_DIM} or {SPHERE2VEC_ANCHOR_DIM}"
        )));
    }

    let mut kept: Vec<(usize, usize, Vec<f64>)> = Vec::new();
    for cand in candidates {
        let begin = cand.start.min(raw.len());
        let end = cand.end.min(raw.len()).max(begin);
        let allowed_countries: Option<Vec<String>> = cand.countries.as_ref().map(|ids| {
            ids.iter()
                .filter_map(|&idx| country_codes.get(idx as usize).cloned())
                .collect()
        });
        let resolve = |candidate_key: &str| -> Option<AnchorEntry> {
            let found = lookup_entry(candidate_key)?;
            match &allowed_countries {
                Some(countries) => found.restrict(countries),
                None => Some(found),
            }
        };

        let key: String = anchor_key(&raw[begin..end]).into_iter().collect();
        let mut entry = resolve(&key);
        if entry.is_none() {
            if let Some(compact) = postcode_compact_key(&key) {
                entry = resolve(&compact.key);
                if entry.is_none() {
                    if let Some(coarser) = &compact.coarser_key {
                        entry = resolve(coarser);
                    }
                }
            }
        }
        if let Some(resolved) = entry {
            let overlaps = kept.iter().any(|&(s, e, _)| begin < e && s < end);
            if !overlaps {
                kept.push((begin, end, resolved.feature_vector(target_dim)?));
            }
        }
    }

    let mut channel = Channel::zeros(target_dim, pieces.len());
    for (span_begin, span_end, vec) in &kept {
        for (i, piece) in pieces.iter().enumerate() {
            if let Some(first) =
                (piece.begin..piece.end).find(|&c| c < raw.len() && !is_space(raw[c]))
            {
                if first >= *span_begin && first < *span_end {
                    channel.set(i, vec, 1.0);
                }
            }
        }
    }
    Ok(channel)
}

/// Parsed JSON anchor table `{postcode: [{country: weight}, lat, lon, ...]}`.
#[derive(Debug, Clone)]
pub struct JsonAnchorTable {
    entries: HashMap<String, AnchorEntry>,
}

impl JsonAnchorTable {
    fn from_json(text: &str, source: &str) -> Result<Self> {
        let raw: serde_json::Value = serde_json::from_str(text)
            .map_err(|e| Error::Artifact(format!("{source}: invalid anchor JSON: {e}")))?;
        let map = raw
            .as_object()
            .ok_or_else(|| Error::Artifact(format!("{source}: expected top-level JSON object")))?;
        let mut entries = HashMap::with_capacity(map.len());
        for (postcode, val) in map {
            let arr = val.as_array().ok_or_else(|| {
                Error::Artifact(format!("{source}: entry for '{postcode}' is not an array"))
            })?;
            if arr.len() < 3 {
                return Err(Error::Artifact(format!(
                    "{source}: entry for '{postcode}' needs [posterior, lat, lon]"
                )));
            }
            let posterior_obj = arr[0].as_object().ok_or_else(|| {
                Error::Artifact(format!(
                    "{source}: posterior for '{postcode}' is not an object"
                ))
            })?;
            let mut posterior = Vec::with_capacity(posterior_obj.len());
            for (country, weight_val) in posterior_obj {
                let weight = weight_val.as_f64().ok_or_else(|| {
                    Error::Artifact(format!(
                        "{source}: weight for '{postcode}'/'{country}' is not a number"
                    ))
                })?;
                posterior.push((country.trim().to_ascii_uppercase(), weight));
            }
            let lat = arr[1].as_f64().ok_or_else(|| {
                Error::Artifact(format!(
                    "{source}: latitude for '{postcode}' is not a number"
                ))
            })?;
            let lon = arr[2].as_f64().ok_or_else(|| {
                Error::Artifact(format!(
                    "{source}: longitude for '{postcode}' is not a number"
                ))
            })?;
            entries.insert(
                postcode.clone(),
                AnchorEntry {
                    posterior,
                    lat,
                    lon,
                },
            );
        }
        Ok(Self { entries })
    }
}

/// Runtime anchor lookup backed by either `PCB1` binary files or a JSON anchor table.
#[derive(Debug, Clone)]
pub enum RuntimeAnchorLookup {
    Binary(BinaryAnchorLookup),
    Json(JsonAnchorTable),
}

impl RuntimeAnchorLookup {
    /// Loads a `PCB1` binary (`*.bin`) or JSON anchor table (`*.json`) from disk.
    pub fn from_path(path: &Path) -> Result<Self> {
        let bytes = std::fs::read(path).map_err(|source| Error::Io {
            path: path.to_path_buf(),
            source,
        })?;
        let source = path.display().to_string();
        if bytes.len() >= 4 && bytes[0..4] == PCB1_MAGIC {
            return Ok(Self::Binary(BinaryAnchorLookup::new(vec![
                Pcb1Lookup::from_bytes(bytes, &source)?,
            ])));
        }
        let text = String::from_utf8(bytes)
            .map_err(|e| Error::Artifact(format!("{source}: invalid UTF-8 JSON: {e}")))?;
        Self::from_json(&text, &source)
    }

    /// Parses a JSON anchor table (`{postcode: [{country: weight}, lat, lon]}`).
    pub fn from_json(text: &str, source: &str) -> Result<Self> {
        Ok(Self::Json(JsonAnchorTable::from_json(text, source)?))
    }

    /// Paints the postcode-anchor channel over `raw` and `pieces` using `postal` candidates
    /// at the model's declared `target_dim` (`11` legacy or `36` Sphere2Vec).
    pub fn paint(
        &self,
        raw: &[char],
        candidates: &[PostcodeCandidate],
        country_codes: &[String],
        _country_index: &HashMap<String, u32>,
        pieces: &[Piece],
        target_dim: usize,
    ) -> Result<Channel> {
        match self {
            Self::Binary(bin) => bin.paint(raw, candidates, country_codes, pieces, target_dim),
            Self::Json(table) => {
                paint_with_lookup(raw, candidates, country_codes, pieces, target_dim, |key| {
                    table.entries.get(key).cloned()
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_test_pcb1(entries: &[(&str, &str, f64, f64)]) -> Vec<u8> {
        let mut sorted = entries.to_vec();
        sorted.sort_by(|a, b| a.0.cmp(b.0).then(a.1.cmp(b.1)));
        let mut countries: Vec<&str> = sorted.iter().map(|e| e.1).collect();
        countries.sort_unstable();
        countries.dedup();
        let key_width = sorted.iter().map(|e| e.0.len()).max().unwrap_or(1);
        let mut buf = Vec::new();
        buf.extend_from_slice(&PCB1_MAGIC);
        buf.extend_from_slice(&(sorted.len() as u32).to_le_bytes());
        buf.push(countries.len() as u8);
        for c in &countries {
            buf.extend_from_slice(c.as_bytes());
        }
        buf.push(key_width as u8);
        for (pc, country, lat, lon) in sorted {
            let mut key = vec![0u8; key_width];
            key[..pc.len()].copy_from_slice(pc.as_bytes());
            buf.extend_from_slice(&key);
            let ci = countries.iter().position(|c| *c == country).unwrap() as u8;
            buf.push(ci);
            let lq = (lat * LAT_Q).round().clamp(-32_767.0, 32_767.0) as i16;
            let gq = (lon * LON_Q).round().clamp(-32_767.0, 32_767.0) as i16;
            buf.extend_from_slice(&lq.to_le_bytes());
            buf.extend_from_slice(&gq.to_le_bytes());
        }
        buf
    }

    #[test]
    fn pcb1_binary_search_and_compact_fallback_work() {
        let bytes = build_test_pcb1(&[
            ("20500", "US", 38.8977, -77.0365),
            ("SW1A1", "GB", 51.501, -0.141),
        ]);
        let pcb = Pcb1Lookup::from_bytes(bytes, "test.bin").unwrap();
        let lookup = BinaryAnchorLookup::new(vec![pcb]);

        let us = lookup.get("20500").unwrap();
        assert_eq!(us.posterior, vec![("US".to_string(), 1.0)]);
        assert!((us.lat - 38.8977).abs() < 0.01);

        // GB unit postcode falls back to GB sector `SW1A1`.
        let gb = lookup.get("SW1A1AA").unwrap();
        assert_eq!(gb.posterior, vec![("GB".to_string(), 1.0)]);
        assert!((gb.lat - 51.501).abs() < 0.01);

        assert!(lookup.get("99999").is_none());
    }

    #[test]
    fn binary_and_json_anchor_lookups_support_both_11_dim_legacy_and_36_dim_sphere2vec() {
        let bytes = build_test_pcb1(&[("20500", "US", 38.8977, -77.0365)]);
        let pcb = Pcb1Lookup::from_bytes(bytes, "test.bin").unwrap();
        let bin_lookup = BinaryAnchorLookup::new(vec![pcb]);
        let bin_entry = bin_lookup.get("20500").unwrap();
        let bin_coords = (bin_entry.lat, bin_entry.lon);
        let bin = RuntimeAnchorLookup::Binary(bin_lookup);
        let json = RuntimeAnchorLookup::from_json(
            r#"{"20500":[{"US":1.0},38.8977,-77.0365]}"#,
            "test.json",
        )
        .unwrap();

        let raw: Vec<char> = "20500".chars().collect();
        let pieces = vec![Piece {
            id: 0,
            begin: 0,
            end: 5,
        }];
        let cands = vec![PostcodeCandidate::unrestricted(0, 5)];
        let country_codes: Vec<String> = vec!["US".to_string()];
        let country_index: HashMap<String, u32> = HashMap::from([("US".to_string(), 0)]);

        for (lookup, (lat, lon)) in [(&bin, bin_coords), (&json, (38.8977, -77.0365))] {
            let ch11 = lookup
                .paint(
                    &raw,
                    &cands,
                    &country_codes,
                    &country_index,
                    &pieces,
                    LEGACY_ANCHOR_DIM,
                )
                .unwrap();
            assert_eq!(ch11.dim, 11);
            assert_eq!(ch11.confidence, vec![1.0]);
            assert!((ch11.features[0] - 1.0).abs() < 1e-6);
            assert!((ch11.features[9] - (lat / 90.0)).abs() < 1e-6);
            assert!((ch11.features[10] - (lon / 180.0)).abs() < 1e-6);

            let ch36 = lookup
                .paint(
                    &raw,
                    &cands,
                    &country_codes,
                    &country_index,
                    &pieces,
                    SPHERE2VEC_ANCHOR_DIM,
                )
                .unwrap();
            assert_eq!(ch36.dim, 36);
            assert_eq!(ch36.confidence, vec![1.0]);
            assert!((ch36.features[0] - 1.0).abs() < 1e-6);
            let expected_s2v = encode_sphere2vec_postcode(lat, lon);
            for (i, &exp) in expected_s2v.iter().enumerate() {
                assert!(
                    (ch36.features[9 + i] - f64::from(exp)).abs() < 1e-6,
                    "slot {i} diverged: got {}, expected {exp}",
                    ch36.features[9 + i]
                );
            }

            let err = lookup
                .paint(&raw, &cands, &country_codes, &country_index, &pieces, 7)
                .unwrap_err();
            assert!(err
                .to_string()
                .contains("unsupported anchor feature dimension"));
        }
    }
}
