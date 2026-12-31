// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Encode a batch of sampled rows into the packed arrays a training step reads.
//!
//! The blocks run in a fixed order because one reads another's output: the gazetteer's near-postcode
//! suppression reads the anchor confidence the anchor block already fitted. Every channel lands on the pieces
//! the labels use and is fitted to `max_length`, so the batch packs into `[rows, max_length]` and
//! `[rows, max_length, dim]` arrays.

use std::collections::HashMap;

use crate::anchor::{AnchorLookup, AnchorPainter, PostcodeCandidate};
use crate::channel::{Channel, Piece};
use crate::code_units::{self, CodeUnit};
use crate::error::{quote, Error};
use crate::gazetteer::{self, Lexicon, COUNTRY_FEATURE_DIM};
use crate::labels::{char_labels_from_tokens, char_span_labels_from_tokens, whitespace_spans, LabelTable, Spans};
use crate::route::{self, RouteSpan};

/// Where the anchor channel takes its postcode ranges from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnchorMode {
	/// The row's gold postcode labels: its `postcode` spans, or its `B-`/`I-postcode` tokens.
	Gold,
	/// The postcode spans the `postal` family finds in the raw text, as inference paints them when a model's card
	/// declares `span_mode: "postal"`.
	Postal,
}

/// The settings every row of a run is encoded under.
#[derive(Debug, Clone)]
pub struct EncoderConfig {
	pub max_length: usize,
	pub pad_id: i64,
	pub anchor_mode: AnchorMode,
	pub gazetteer_choreography: bool,
	pub code_units: bool,
	pub route_features: bool,
}

/// Every lexicon and table a run's channels read, loaded once.
pub struct Lexicons {
	pub labels: LabelTable,
	pub locales: Vec<String>,
	pub anchor: Option<AnchorLookup>,
	pub gazetteer: Option<Lexicon>,
	pub country: Option<Lexicon>,
	pub street_type: Option<Lexicon>,
	pub locality_surface: Option<Lexicon>,
}

/// The postcode and route finders a configuration may need, which the `finders` feature implements over the `postal` and `route` families.
pub trait Finders: Sync {
	/// The postcode candidates in `raw`, in the order they compete, each with the countries its shapes belong to.
	fn postcode_spans(&self, raw: &str) -> Result<Vec<PostcodeCandidate>, Error>;
	/// The country codes a candidate's `countries` index into.
	fn country_codes(&self) -> &[String];
	/// The code units of `raw` with their acceptance counts.
	fn code_units(&self, raw: &[char]) -> Result<Vec<CodeUnit>, Error>;
	/// Reports whether the compiled `route` family is loaded on this finder.
	fn has_route(&self) -> bool {
		false
	}
	/// The resolved non-overlapping route designator spans in `raw`, in ascending `start` order.
	fn route_spans(&self, _raw: &str) -> Result<Vec<RouteSpan>, Error> {
		Err(Error::Input(
			"the route channel needs the compiled route artifact, which this finder lacks".into(),
		))
	}
}

/// One sampled row: its text, its whitespace tokens and BIO labels, and its span triple when it has one.
pub struct RowInput<'a> {
	pub raw: &'a str,
	pub tokens: &'a [String],
	pub labels: &'a [String],
	pub spans: Option<Spans<'a>>,
}

/// The channel names, in the order the encoder writes them.
pub const CHANNEL_NAMES: [&str; 7] = [
	"anchor",
	"gazetteer",
	"country",
	"street_type",
	"locality_surface",
	"code_unit",
	"route",
];

/// One channel packed over the batch: features `[rows * max_length * dim]` and confidence `[rows * max_length]`.
pub struct PackedChannel {
	pub name: &'static str,
	pub dim: usize,
	pub features: Vec<f32>,
	pub confidence: Vec<f32>,
}

/// A batch packed row-major: each of `input_ids`, `attention_mask` and `labels` holds `rows * max_length` values.
pub struct EncodedBatch {
	pub rows: usize,
	pub max_length: usize,
	pub input_ids: Vec<i64>,
	pub attention_mask: Vec<i64>,
	pub labels: Vec<i64>,
	pub channels: Vec<PackedChannel>,
}

/// A byte-stem encoded batch: packed lowercase UTF-8 byte windows `[rows * max_length * byte_window]`,
/// explicit case-shape ids `[rows * max_length]`, and combined `(left, right)` boundary ids `[rows * max_length]`
/// alongside the standard [`EncodedBatch`] (`attention_mask`, `labels`, and every configured soft channel).
pub struct ByteStemBatch {
	pub batch: EncodedBatch,
	pub byte_window: usize,
	pub byte_ids: Vec<u32>,
	pub case_ids: Vec<u32>,
	pub boundary_ids: Vec<u32>,
}

/// The encoder for one configuration.
pub struct Encoder<'a> {
	pub config: &'a EncoderConfig,
	pub lexicons: &'a Lexicons,
	pub finders: Option<&'a dyn Finders>,
	/// The anchor table's posterior keys mapped to locale slots, computed once.
	slots: Vec<Option<usize>>,
	/// Each country code's index in the finder's table, which the painter reads a candidate's countries through.
	country_index: Option<HashMap<String, u32>>,
}

/// One row's channels before packing, in `CHANNEL_NAMES` order with `None` for an unconfigured channel.
type RowChannels = [Option<Channel>; 7];

/// One row's `input_ids`, `attention_mask`, `labels` and channels.
type EncodedRow = (Vec<i64>, Vec<i64>, Vec<i64>, RowChannels);

impl<'a> Encoder<'a> {
	/// Prepares an encoder, refusing a configuration that needs a finder it was not given.
	pub fn new(
		config: &'a EncoderConfig,
		lexicons: &'a Lexicons,
		finders: Option<&'a dyn Finders>,
	) -> Result<Self, Error> {
		let postal = lexicons.anchor.is_some() && config.anchor_mode == AnchorMode::Postal;
		if finders.is_none() && (postal || config.code_units || config.route_features) {
			return Err(Error::Input(
				"the postal anchor, code-unit, and route channels need finders, which this encoder lacks".into(),
			));
		}
		if config.route_features && !finders.is_some_and(Finders::has_route) {
			return Err(Error::Input(
				"the route channel needs the compiled route artifact, which these finders lack".into(),
			));
		}
		let slots = lexicons
			.anchor
			.as_ref()
			.map(|a| a.locale_slots(&lexicons.locales))
			.unwrap_or_default();
		let country_index = finders.map(|f| {
			f.country_codes()
				.iter()
				.enumerate()
				.map(|(index, code)| (code.clone(), index as u32))
				.collect()
		});
		Ok(Self {
			config,
			lexicons,
			finders,
			slots,
			country_index,
		})
	}

	/// The channels this configuration emits, with their widths, in packing order.
	pub fn channel_dims(&self) -> Vec<(&'static str, usize)> {
		let l = self.lexicons;
		let dims = [
			l.anchor
				.as_ref()
				.map(|_| l.locales.len() + crate::sphere2vec::SPHERE2VEC_POSTCODE_DIM),
			l.gazetteer.as_ref().map(|g| g.feature_dim),
			l.country.as_ref().map(|_| COUNTRY_FEATURE_DIM),
			l.street_type.as_ref().map(|g| g.feature_dim),
			l.locality_surface.as_ref().map(|g| g.feature_dim),
			self.config.code_units.then_some(code_units::CODE_UNIT_FEATURE_DIM),
			self.config.route_features.then_some(route::ROUTE_FEATURE_DIM),
		];
		CHANNEL_NAMES
			.iter()
			.zip(dims)
			.filter_map(|(&name, dim)| dim.map(|d| (name, d)))
			.collect()
	}

	fn finders(&self) -> &dyn Finders {
		self.finders
			.expect("Encoder::new refuses a configuration that needs finders without them")
	}

	/// The postcode ranges the anchor paints for a row.
	fn anchor_ranges(
		&self,
		row: &RowInput,
		raw: &[char],
		span_ranges: Option<&[(usize, usize)]>,
	) -> Result<Vec<(usize, usize)>, Error> {
		if let (Some(spans), Some(ranges)) = (&row.spans, span_ranges) {
			return Ok(ranges
				.iter()
				.zip(spans.tags)
				.filter(|(_, tag)| tag.as_str() == "postcode")
				.map(|(&r, _)| r)
				.collect());
		}
		let tokens: Vec<Vec<char>> = row.tokens.iter().map(|t| t.chars().collect()).collect();
		let token_spans = whitespace_spans(raw, &tokens)?;
		let labels = row.labels;
		let mut out = Vec::new();
		let mut i = 0;
		while i < labels.len() {
			if labels[i].starts_with('B') && labels[i].ends_with("-postcode") {
				let mut j = i + 1;
				while j < labels.len() && labels[j] == "I-postcode" {
					j += 1;
				}
				let span = |k: usize| {
					token_spans
						.get(k)
						.copied()
						.ok_or_else(|| Error::Row(format!("label {k} has no token in {}", quote(raw))))
				};
				out.push((span(i)?.0, span(j - 1)?.1));
				i = j;
			} else {
				i += 1;
			}
		}
		Ok(out)
	}

	/// One row's ids, mask, labels and channels, each fitted to `max_length`.
	fn encode_row(
		&self,
		row: &RowInput,
		pieces: &[Piece],
		preserve_span_boundaries: bool,
	) -> Result<EncodedRow, Error> {
		let raw: Vec<char> = row.raw.chars().collect();
		let max_length = self.config.max_length;
		let table = &self.lexicons.labels;

		let span_ranges = match &row.spans {
			Some(spans) => Some(spans.validated(&raw)?),
			None => None,
		};
		let mut label_ids = if preserve_span_boundaries {
			let char_labels = match (&row.spans, &span_ranges) {
				(Some(spans), Some(ranges)) => spans.char_span_labels(&raw, ranges, table),
				_ => {
					let tokens: Vec<Vec<char>> = row.tokens.iter().map(|t| t.chars().collect()).collect();
					char_span_labels_from_tokens(&raw, &tokens, row.labels, table)?
				}
			};
			table.project_spans(&raw, &char_labels, pieces)
		} else {
			let char_labels = match (&row.spans, &span_ranges) {
				(Some(spans), Some(ranges)) => spans.char_labels(&raw, ranges, table),
				_ => {
					let tokens: Vec<Vec<char>> = row.tokens.iter().map(|t| t.chars().collect()).collect();
					char_labels_from_tokens(&raw, &tokens, row.labels, table)?
				}
			};
			table.project(&raw, &char_labels, pieces)
		};
		let mut ids: Vec<i64> = pieces.iter().map(|p| p.id as i64).collect();
		ids.truncate(max_length);
		label_ids.truncate(max_length);
		let mut attention = vec![1i64; ids.len()];
		ids.resize(max_length, self.config.pad_id);
		attention.resize(max_length, 0);
		label_ids.resize(max_length, table.ignore_index);

		let mut channels: RowChannels = Default::default();
		let fit = |mut c: Channel| {
			c.fit(max_length);
			c
		};
		let l = self.lexicons;
		if let Some(lookup) = &l.anchor {
			let painter = AnchorPainter {
				lookup,
				slots: &self.slots,
				locales: l.locales.len(),
				country_index: self.country_index.as_ref(),
			};
			let candidates = if self.config.anchor_mode == AnchorMode::Postal {
				self.finders().postcode_spans(row.raw)?
			} else {
				self.anchor_ranges(row, &raw, span_ranges.as_deref())?
					.into_iter()
					.map(|(start, end)| PostcodeCandidate::unrestricted(start, end))
					.collect()
			};
			channels[0] = Some(fit(painter.paint(&raw, &candidates, pieces)));
		}
		if let Some(lexicon) = &l.gazetteer {
			let mut channel = gazetteer::paint(&raw, pieces, lexicon);
			if self.config.gazetteer_choreography {
				if let Some(anchor) = &channels[0] {
					gazetteer::suppress_near_postcode(&mut channel, &anchor.confidence, 1);
				}
			}
			channels[1] = Some(fit(channel));
		}
		if let Some(lexicon) = &l.country {
			channels[2] = Some(fit(gazetteer::country(&raw, pieces, lexicon)));
		}
		if let Some(lexicon) = &l.street_type {
			channels[3] = Some(fit(gazetteer::paint(&raw, pieces, lexicon)));
		}
		if let Some(lexicon) = &l.locality_surface {
			channels[4] = Some(fit(gazetteer::paint(&raw, pieces, lexicon)));
		}
		if self.config.code_units {
			let units = self.finders().code_units(&raw)?;
			channels[5] = Some(fit(code_units::channel(
				&raw,
				&code_units::piece_ranges(pieces),
				&units,
			)));
		}
		if self.config.route_features {
			let spans = self.finders().route_spans(row.raw)?;
			channels[6] = Some(fit(route::channel(&code_units::piece_ranges(pieces), &spans)));
		}
		Ok((ids, attention, label_ids, channels))
	}

	fn encode_rows_inner<F>(
		&self,
		rows: &[RowInput],
		preserve_span_boundaries: bool,
		mut pieces_of: F,
	) -> Result<EncodedBatch, Error>
	where
		F: FnMut(usize, &str) -> Result<Vec<Piece>, Error>,
	{
		let max_length = self.config.max_length;
		let n = rows.len();
		let mut batch = EncodedBatch {
			rows: n,
			max_length,
			input_ids: Vec::with_capacity(n * max_length),
			attention_mask: Vec::with_capacity(n * max_length),
			labels: Vec::with_capacity(n * max_length),
			channels: self
				.channel_dims()
				.into_iter()
				.map(|(name, dim)| PackedChannel {
					name,
					dim,
					features: Vec::with_capacity(n * max_length * dim),
					confidence: Vec::with_capacity(n * max_length),
				})
				.collect(),
		};
		for (index, row) in rows.iter().enumerate() {
			let pieces = pieces_of(index, row.raw).map_err(|e| e.at_row(index))?;
			let (ids, attention, labels, channels) = self
				.encode_row(row, &pieces, preserve_span_boundaries)
				.map_err(|e| e.at_row(index))?;
			batch.input_ids.extend_from_slice(&ids);
			batch.attention_mask.extend_from_slice(&attention);
			batch.labels.extend_from_slice(&labels);
			let mut packed = batch.channels.iter_mut();
			for channel in channels.into_iter().flatten() {
				let target = packed.next().expect("channel_dims lists every painted channel");
				target.features.extend(channel.features.iter().map(|&v| v as f32));
				target.confidence.extend(channel.confidence.iter().map(|&v| v as f32));
			}
		}
		Ok(batch)
	}

	/// Encodes a batch. `pieces_of` tokenizes one row's text; an error names the row's batch index.
	pub fn encode_rows<F>(&self, rows: &[RowInput], pieces_of: F) -> Result<EncodedBatch, Error>
	where
		F: FnMut(usize, &str) -> Result<Vec<Piece>, Error>,
	{
		self.encode_rows_inner(rows, false, pieces_of)
	}

	/// Encodes a batch with the deterministic Unicode byte-unit segmenter (`crate::byte_units::segment_byte_units`),
	/// packing `[rows * max_length * byte_window]` byte ids alongside `attention_mask`, `labels`, and all configured
	/// soft channels. Preserves span-start `B-` boundaries between adjacent spans of the same tag.
	pub fn encode_byte_stem_rows(&self, rows: &[RowInput], byte_window: usize) -> Result<ByteStemBatch, Error> {
		if byte_window == 0 {
			return Err(Error::Input("byte_window must be positive".into()));
		}
		let max_length = self.config.max_length;
		let mut byte_ids = Vec::with_capacity(rows.len() * max_length * byte_window);
		let mut case_ids = Vec::with_capacity(rows.len() * max_length);
		let mut boundary_ids = Vec::with_capacity(rows.len() * max_length);
		let batch = self.encode_rows_inner(rows, true, |_, raw| {
			let units = crate::byte_units::segment_byte_units(raw);
			byte_ids.extend_from_slice(&crate::byte_units::encode_byte_window(&units, max_length, byte_window));
			case_ids.extend_from_slice(&crate::byte_units::encode_case_ids(&units, max_length));
			boundary_ids.extend_from_slice(&crate::byte_units::encode_boundary_ids(&units, max_length));
			Ok(crate::byte_units::units_to_pieces(&units))
		})?;
		Ok(ByteStemBatch {
			batch,
			byte_window,
			byte_ids,
			case_ids,
			boundary_ids,
		})
	}
}

/// The span triple of a row when all three parts are present, `None` when none is, and an error otherwise.
///
/// A partial triple means a corpus writer emitted two of three columns, and falling back to the token path
/// would encode the row against labels the writer had already replaced.
pub fn require_whole_triple<'a>(
	starts: Option<&'a [i64]>,
	ends: Option<&'a [i64]>,
	tags: Option<&'a [String]>,
	raw: &str,
) -> Result<Option<Spans<'a>>, Error> {
	match (starts, ends, tags) {
		(None, None, None) => Ok(None),
		(Some(starts), Some(ends), Some(tags)) => Ok(Some(Spans { starts, ends, tags })),
		(s, e, t) => Err(Error::Row(format!(
			"span_starts/span_ends/span_tags must be supplied together (got starts={} ends={} tags={}) in {raw:?}",
			s.is_some(),
			e.is_some(),
			t.is_some()
		))),
	}
}
