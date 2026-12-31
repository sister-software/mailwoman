// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Sampled rows encoded into the arrays a training step reads, through `mtf-channels`.

use crate::error::{Error, Result};
use crate::row::Row;
use mtf_channels::{ByteStemBatch, Encoder, RowInput};

/// The encoder's view of each row.
pub fn row_inputs(rows: &[Row]) -> Vec<RowInput<'_>> {
	rows.iter()
		.map(|r| RowInput {
			raw: &r.raw,
			tokens: &r.tokens,
			labels: &r.labels,
			spans: r.encoder_spans(),
		})
		.collect()
}

/// A batch of sampled rows encoded with `encoder` using the v9 deterministic Unicode byte-unit segmenter.
pub fn encode_byte_stem_rows(encoder: &Encoder, rows: &[Row], byte_window: usize) -> Result<ByteStemBatch> {
	encoder
		.encode_byte_stem_rows(&row_inputs(rows), byte_window)
		.map_err(|e| match e {
			mtf_channels::Error::Input(m) => Error::Input(m),
			other => Error::Row(other.to_string()),
		})
}
