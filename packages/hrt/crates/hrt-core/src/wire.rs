// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Little-endian binary encoding and decoding helpers for compact intermediate records.

use std::io;

/// Appends little-endian primitives, length-prefixed UTF-8 strings, and optional fields into a byte buffer.
pub struct WireWriter {
	buf: Vec<u8>,
}

impl WireWriter {
	pub fn with_capacity(capacity: usize) -> Self {
		Self {
			buf: Vec::with_capacity(capacity),
		}
	}

	pub fn push_u8(&mut self, value: u8) {
		self.buf.push(value);
	}

	pub fn push_u32(&mut self, value: u32) {
		self.buf.extend_from_slice(&value.to_le_bytes());
	}

	pub fn push_i32(&mut self, value: i32) {
		self.buf.extend_from_slice(&value.to_le_bytes());
	}

	pub fn push_i64(&mut self, value: i64) {
		self.buf.extend_from_slice(&value.to_le_bytes());
	}

	pub fn push_f64(&mut self, value: f64) {
		self.buf.extend_from_slice(&value.to_le_bytes());
	}

	pub fn push_str(&mut self, text: &str) {
		self.push_u32(text.len() as u32);
		self.buf.extend_from_slice(text.as_bytes());
	}

	pub fn push_opt_str(&mut self, opt: Option<&str>) {
		match opt {
			Some(text) => {
				self.push_u8(1);
				self.push_str(text);
			}
			None => self.push_u8(0),
		}
	}

	pub fn push_opt_i32(&mut self, opt: Option<i32>) {
		match opt {
			Some(value) => {
				self.push_u8(1);
				self.push_i32(value);
			}
			None => self.push_u8(0),
		}
	}

	pub fn push_opt_f64(&mut self, opt: Option<f64>) {
		match opt {
			Some(value) => {
				self.push_u8(1);
				self.push_f64(value);
			}
			None => self.push_u8(0),
		}
	}

	pub fn into_bytes(self) -> Vec<u8> {
		self.buf
	}
}

/// Reads little-endian primitives, length-prefixed UTF-8 strings, and optional fields from a byte slice.
pub struct WireReader<'a> {
	slice: &'a [u8],
}

impl<'a> WireReader<'a> {
	pub fn new(slice: &'a [u8]) -> Self {
		Self { slice }
	}

	fn take(&mut self, len: usize) -> io::Result<&'a [u8]> {
		if self.slice.len() < len {
			return Err(io::Error::new(
				io::ErrorKind::UnexpectedEof,
				"truncated binary wire record",
			));
		}
		let (head, rest) = self.slice.split_at(len);
		self.slice = rest;
		Ok(head)
	}

	pub fn u8(&mut self) -> io::Result<u8> {
		Ok(self.take(1)?[0])
	}

	pub fn u32(&mut self) -> io::Result<u32> {
		Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
	}

	pub fn i32(&mut self) -> io::Result<i32> {
		Ok(i32::from_le_bytes(self.take(4)?.try_into().unwrap()))
	}

	pub fn i64(&mut self) -> io::Result<i64> {
		Ok(i64::from_le_bytes(self.take(8)?.try_into().unwrap()))
	}

	pub fn f64(&mut self) -> io::Result<f64> {
		Ok(f64::from_le_bytes(self.take(8)?.try_into().unwrap()))
	}

	pub fn str(&mut self) -> io::Result<String> {
		let len = self.u32()? as usize;
		String::from_utf8(self.take(len)?.to_vec()).map_err(io::Error::other)
	}

	pub fn opt_str(&mut self) -> io::Result<Option<String>> {
		match self.u8()? {
			0 => Ok(None),
			1 => Ok(Some(self.str()?)),
			other => Err(io::Error::other(format!("invalid option tag {other}"))),
		}
	}

	pub fn opt_i32(&mut self) -> io::Result<Option<i32>> {
		match self.u8()? {
			0 => Ok(None),
			1 => Ok(Some(self.i32()?)),
			other => Err(io::Error::other(format!("invalid option tag {other}"))),
		}
	}

	pub fn opt_f64(&mut self) -> io::Result<Option<f64>> {
		match self.u8()? {
			0 => Ok(None),
			1 => Ok(Some(self.f64()?)),
			other => Err(io::Error::other(format!("invalid option tag {other}"))),
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn writer_and_reader_round_trip_primitives_and_options() {
		let mut writer = WireWriter::with_capacity(64);
		writer.push_u8(7);
		writer.push_u32(42);
		writer.push_i32(-99);
		writer.push_i64(-1_000_000_000_001);
		writer.push_f64(51.5085);
		writer.push_str("London");
		writer.push_opt_str(Some("GB"));
		writer.push_opt_str(None);
		writer.push_opt_i32(Some(12));
		writer.push_opt_i32(None);
		writer.push_opt_f64(Some(3.5));
		writer.push_opt_f64(None);

		let bytes = writer.into_bytes();
		let mut reader = WireReader::new(&bytes);
		assert_eq!(reader.u8().unwrap(), 7);
		assert_eq!(reader.u32().unwrap(), 42);
		assert_eq!(reader.i32().unwrap(), -99);
		assert_eq!(reader.i64().unwrap(), -1_000_000_000_001);
		assert!((reader.f64().unwrap() - 51.5085).abs() < 1e-12);
		assert_eq!(reader.str().unwrap(), "London");
		assert_eq!(reader.opt_str().unwrap().as_deref(), Some("GB"));
		assert_eq!(reader.opt_str().unwrap(), None);
		assert_eq!(reader.opt_i32().unwrap(), Some(12));
		assert_eq!(reader.opt_i32().unwrap(), None);
		assert_eq!(reader.opt_f64().unwrap(), Some(3.5));
		assert_eq!(reader.opt_f64().unwrap(), None);
	}
}
