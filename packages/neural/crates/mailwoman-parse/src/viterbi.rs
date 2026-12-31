// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! BIO Viterbi decoder, transition masks, and softmax over `f64` scores.
//!
//! Mirrors `packages/neural/lib/decode/viterbi.ts` and `NeuralAddressClassifier`'s
//! constructor mask composition (`packages/neural/lib/classifier.ts`) in `f64` arithmetic.

use serde::Deserialize;

use crate::error::{Error, Result};

/// Additive penalty for structurally forbidden BIO transitions, matching `NEG_INF` in `viterbi.ts`.
pub const NEG_INF: f64 = -1e9;

/// Learned CRF transition parameters loaded from `crf-transitions.json`.
#[derive(Debug, Clone, Deserialize)]
pub struct RawCrfTransitions {
    pub transitions: Vec<Vec<f64>>,
    pub start_transitions: Vec<f64>,
    pub end_transitions: Vec<f64>,
}

/// Combined structural BIO mask + optional learned CRF transition tables ready for decoding.
#[derive(Debug, Clone)]
pub struct ViterbiGrammar {
    pub num_labels: usize,
    /// Flattened row-major `[from * num_labels + to]` transition scores.
    pub transitions: Vec<f64>,
    pub start_transitions: Vec<f64>,
    pub end_transitions: Vec<f64>,
}

fn is_valid_bio_transition(from: &str, to: &str) -> bool {
    if to == "O" || to.starts_with("B-") {
        return true;
    }
    if let Some(tag) = to.strip_prefix("I-") {
        return from.strip_prefix("B-") == Some(tag) || from.strip_prefix("I-") == Some(tag);
    }
    false
}

impl ViterbiGrammar {
    /// Builds a structural BIO grammar, optionally adding learned `crf-transitions.json` scores.
    pub fn new(labels: &[String], crf: Option<&RawCrfTransitions>) -> Result<Self> {
        let n = labels.len();
        if n == 0 {
            return Err(Error::Artifact("label vocabulary cannot be empty".into()));
        }

        let mut transitions = vec![0.0_f64; n * n];
        for (from, from_label) in labels.iter().enumerate() {
            for (to, to_label) in labels.iter().enumerate() {
                transitions[from * n + to] = if is_valid_bio_transition(from_label, to_label) {
                    0.0
                } else {
                    NEG_INF
                };
            }
        }

        let mut start_transitions: Vec<f64> = labels
            .iter()
            .map(|l| if l.starts_with("I-") { NEG_INF } else { 0.0 })
            .collect();
        let mut end_transitions = vec![0.0_f64; n];

        if let Some(crf) = crf {
            if crf.transitions.len() != n
                || crf.start_transitions.len() != n
                || crf.end_transitions.len() != n
                || crf.transitions.iter().any(|row| row.len() != n)
            {
                return Err(Error::Artifact(format!(
					"crf-transitions.json shape does not match {n} labels (transitions={}, start={}, end={})",
					crf.transitions.len(),
					crf.start_transitions.len(),
					crf.end_transitions.len()
				)));
            }

            for (from, row) in crf.transitions.iter().enumerate() {
                for (to, &score) in row.iter().enumerate() {
                    transitions[from * n + to] += score;
                }
            }
            for (k, &score) in crf.start_transitions.iter().enumerate() {
                start_transitions[k] += score;
            }
            end_transitions.copy_from_slice(&crf.end_transitions);
        }

        Ok(Self {
            num_labels: n,
            transitions,
            start_transitions,
            end_transitions,
        })
    }

    /// Parses `crf-transitions.json` and combines it with the structural BIO mask for `labels`.
    pub fn from_json(labels: &[String], json: &str, source: &str) -> Result<Self> {
        let raw: RawCrfTransitions = serde_json::from_str(json).map_err(|e| {
            Error::Artifact(format!("failed to parse CRF transitions {source}: {e}"))
        })?;
        Self::new(labels, Some(&raw))
    }

    /// Decodes the highest-scoring label-index path over `seq_len` emission rows (`[seq_len * num_labels]`).
    ///
    /// Matches `viterbi()` in `packages/neural/lib/decode/viterbi.ts` in `f64` precision and tie-breaking.
    pub fn decode(&self, logits: &[f32], seq_len: usize) -> Result<(Vec<usize>, f64)> {
        if seq_len == 0 {
            return Ok((Vec::new(), 0.0));
        }
        let n = self.num_labels;
        if logits.len() < seq_len * n {
            return Err(Error::Inference(format!(
                "logits buffer too short: {} < {}",
                logits.len(),
                seq_len * n
            )));
        }

        let mut prev = vec![0.0_f64; n];
        let mut curr = vec![0.0_f64; n];
        let mut back = vec![0usize; seq_len * n];

        for k in 0..n {
            prev[k] = self.start_transitions[k] + f64::from(logits[k]);
        }

        for t in 1..seq_len {
            let emit_row = &logits[t * n..(t + 1) * n];
            let back_row = &mut back[t * n..(t + 1) * n];
            for k in 0..n {
                let mut best_score = NEG_INF;
                let mut best_prev = 0usize;
                for (j, &prev_score) in prev.iter().enumerate() {
                    let s = prev_score + self.transitions[j * n + k];
                    if s > best_score {
                        best_score = s;
                        best_prev = j;
                    }
                }
                curr[k] = best_score + f64::from(emit_row[k]);
                back_row[k] = best_prev;
            }
            std::mem::swap(&mut prev, &mut curr);
        }

        let mut best_end_score = NEG_INF;
        let mut best_end = 0usize;
        for (k, &prev_score) in prev.iter().enumerate() {
            let s = prev_score + self.end_transitions[k];
            if s > best_end_score {
                best_end_score = s;
                best_end = k;
            }
        }

        let mut path = vec![0usize; seq_len];
        path[seq_len - 1] = best_end;
        for t in (1..seq_len).rev() {
            path[t - 1] = back[t * n + path[t]];
        }

        Ok((path, best_end_score))
    }
}

/// Softmax probability of `selected` in one `f32` logit row, computed in `f64` like JS `softmax()`.
pub fn softmax_prob(row: &[f32], selected: usize) -> f64 {
    if row.is_empty() || selected >= row.len() {
        return 0.0;
    }
    let mut max = f64::from(row[0]);
    for &v in &row[1..] {
        let vf = f64::from(v);
        if vf > max {
            max = vf;
        }
    }
    let mut sum = 0.0_f64;
    let mut sel_exp = 0.0_f64;
    for (i, &v) in row.iter().enumerate() {
        let e = (f64::from(v) - max).exp();
        sum += e;
        if i == selected {
            sel_exp = e;
        }
    }
    if sum == 0.0 {
        0.0
    } else {
        sel_exp / sum
    }
}

/// Full `f64` softmax distribution over a logit slice.
pub fn softmax_f64(row: &[f32]) -> Vec<f64> {
    if row.is_empty() {
        return Vec::new();
    }
    let mut max = f64::from(row[0]);
    for &v in &row[1..] {
        let vf = f64::from(v);
        if vf > max {
            max = vf;
        }
    }
    let mut exps = Vec::with_capacity(row.len());
    let mut sum = 0.0_f64;
    for &v in row {
        let e = (f64::from(v) - max).exp();
        sum += e;
        exps.push(e);
    }
    for e in &mut exps {
        *e /= sum;
    }
    exps
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structural_bio_mask_forbids_illegal_i_start_and_cross_tag_i() {
        let labels: Vec<String> = ["O", "B-street", "I-street", "B-locality", "I-locality"]
            .into_iter()
            .map(String::from)
            .collect();
        let grammar = ViterbiGrammar::new(&labels, None).unwrap();
        // Even with huge score on I-street at t=0, start mask forces B-street (200.0);
        // at t=1, I-locality (100.0) is illegal after B-street, so Viterbi chooses I-street (5.0)
        // (total 205.0 > valid B-locality + I-locality = 100.0).
        let logits = [
            0.0_f32, 200.0, 500.0, 0.0, 0.0, // t=0
            0.0, 0.0, 5.0, 0.0, 100.0, // t=1
        ];
        let (path, _) = grammar.decode(&logits, 2).unwrap();
        assert_eq!(path, vec![1, 2]);
    }
}
