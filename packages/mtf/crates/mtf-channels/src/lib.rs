// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Mailwoman's training-row encoder.
//!
//! A sampled corpus row becomes the tensors one training step reads: piece ids, an attention mask, label ids
//! and the soft-feed channels (postcode anchor, gazetteer, country, street type, locality surface and code
//! unit). The encoding reproduces the Python loader it replaced byte for byte, including Python 3.12's
//! character predicates and case mappings (`python_text`) and its `f64` arithmetic before the one `f32`
//! conversion.
//!
//! The painters and the label projection need no search engine, so the serving side can share them through
//! WebAssembly. The `finders` feature adds the postcode finders the postal anchor and the code-unit channel read,
//! which run the `postal` family's artifact through `recognizer-core`.

pub mod anchor;
pub mod byte_units;
pub mod channel;
pub mod code_units;
pub mod encoder;
mod error;
#[cfg(feature = "finders")]
pub mod finders;
pub mod gazetteer;
pub mod label_schema;
pub mod labels;
pub mod python_text;
#[cfg(feature = "finders")]
pub mod resources;
pub mod route;
pub mod sphere2vec;

pub use byte_units::{
	classify_case_shape, encode_boundary_ids, encode_byte_window, encode_case_ids, pack_boundary_id,
	segment_byte_units, units_to_pieces, ByteUnit, CaseShape, UnitBoundary, BOUNDARY_PAD_ID, BOUNDARY_VOCAB_SIZE,
	BYTE_PAD_ID, BYTE_VOCAB_SIZE, CASE_PAD_ID, CASE_VOCAB_SIZE, DEFAULT_BYTE_WINDOW,
};
pub use channel::{Channel, Piece};
pub use encoder::{AnchorMode, ByteStemBatch, EncodedBatch, Encoder, EncoderConfig, Finders, Lexicons, RowInput};
pub use error::Error;
pub use sphere2vec::{
	encode_sphere2vec, encode_sphere2vec_full, encode_sphere2vec_postcode, lat_lon_to_unit_sphere, EARTH_RADIUS_M,
	SPHERE2VEC_FULL_DIM, SPHERE2VEC_FULL_SCALES_M, SPHERE2VEC_POSTCODE_DIM, SPHERE2VEC_POSTCODE_SCALES_M,
};

#[cfg(feature = "finders")]
pub use finders::PostalFinders;
#[cfg(feature = "finders")]
pub use resources::{EncoderResources, ResourcePaths};
