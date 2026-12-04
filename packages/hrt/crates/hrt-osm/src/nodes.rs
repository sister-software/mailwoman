// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! The node location table: each node id with its packed location.

/// Nodes stored per delta-encoded block inside a slab.
const BLOCK_LEN: usize = 256;

/// Delta-encoded blocks grouped into each fixed-size slab (`262_144` nodes per full slab).
const BLOCKS_PER_SLAB: usize = 1024;

/// Maximum nodes stored in a single slab before sealing it into immutable slices.
const SLAB_LEN: usize = BLOCK_LEN * BLOCKS_PER_SLAB;

/// A sealed slice of up to `SLAB_LEN` sorted `(id, location)` pairs.
///
/// Storing locations in fixed-size slabs avoids `Vec` doubling spikes across planet-scale inputs (~10.5 billion nodes),
/// and delta-encoding sorted node ids with unsigned LEB128 compresses the 8-byte id column to ~1.05 bytes per node.
#[derive(Debug)]
struct Slab {
	/// First node id of each `BLOCK_LEN`-node block in this slab.
	block_first_ids: Box<[i64]>,
	/// Byte offset in `deltas` where each block's remaining node-id deltas begin.
	block_delta_offsets: Box<[u32]>,
	/// Unsigned LEB128 deltas between consecutive sorted node ids within each block.
	deltas: Box<[u8]>,
	/// Packed 64-bit node locations in sorted id order.
	locations: Box<[u64]>,
}

impl Slab {
	fn get(&self, id: i64) -> Option<u64> {
		let block_index = match self.block_first_ids.binary_search(&id) {
			Ok(index) => return Some(self.locations[index * BLOCK_LEN]),
			Err(0) => return None,
			Err(insert) => insert - 1,
		};
		let loc_start = block_index * BLOCK_LEN;
		let loc_end = (loc_start + BLOCK_LEN).min(self.locations.len());
		let mut current = self.block_first_ids[block_index];
		let mut pos = self.block_delta_offsets[block_index] as usize;
		for index in (loc_start + 1)..loc_end {
			let delta = decode_varint(&self.deltas, &mut pos);
			current = (current as u64).wrapping_add(delta) as i64;
			if current == id {
				return Some(self.locations[index]);
			}
			if current > id {
				return None;
			}
		}
		None
	}

	fn unpack_into(&self, out: &mut Vec<(i64, u64)>) {
		for (block_index, &first_id) in self.block_first_ids.iter().enumerate() {
			let loc_start = block_index * BLOCK_LEN;
			let loc_end = (loc_start + BLOCK_LEN).min(self.locations.len());
			let mut current = first_id;
			out.push((current, self.locations[loc_start]));
			let mut pos = self.block_delta_offsets[block_index] as usize;
			for index in (loc_start + 1)..loc_end {
				let delta = decode_varint(&self.deltas, &mut pos);
				current = (current as u64).wrapping_add(delta) as i64;
				out.push((current, self.locations[index]));
			}
		}
	}

	fn heap_bytes(&self) -> usize {
		self.block_first_ids.len() * std::mem::size_of::<i64>()
			+ self.block_delta_offsets.len() * std::mem::size_of::<u32>()
			+ self.deltas.len()
			+ self.locations.len() * std::mem::size_of::<u64>()
	}
}

/// Streaming builder for [`NodeStore`].
///
/// A PBF file sorted by type then id, as the planet file and Geofabrik extracts are, streams directly into sealed slabs
/// with no intermediate full-planet copy. If an out-of-order node id arrives, the builder falls back to collecting and
/// sorting all pairs before building the same slabbed representation.
#[derive(Debug, Default)]
pub struct NodeStoreBuilder {
	slabs: Vec<Slab>,
	slab_first_ids: Vec<i64>,
	cur_block_first_ids: Vec<i64>,
	cur_block_delta_offsets: Vec<u32>,
	cur_deltas: Vec<u8>,
	cur_locations: Vec<u64>,
	last_id: Option<i64>,
	count: usize,
	unsorted: Option<Vec<(i64, u64)>>,
}

impl NodeStoreBuilder {
	/// Appends one `(id, location)` pair.
	pub fn push(&mut self, id: i64, location: u64) {
		if let Some(pairs) = self.unsorted.as_mut() {
			pairs.push((id, location));
			return;
		}
		if let Some(prev) = self.last_id {
			if id < prev {
				self.switch_to_unsorted();
				self.unsorted.as_mut().unwrap().push((id, location));
				return;
			}
		}
		self.push_sorted_unchecked(id, location);
	}

	/// Appends an iterator of `(id, location)` pairs.
	pub fn extend(&mut self, pairs: impl IntoIterator<Item = (i64, u64)>) {
		for (id, location) in pairs {
			self.push(id, location);
		}
	}

	/// Finishes building and returns the immutable [`NodeStore`].
	pub fn finish(mut self) -> NodeStore {
		if let Some(mut pairs) = self.unsorted.take() {
			pairs.sort_unstable_by_key(|pair| pair.0);
			let mut sorted = NodeStoreBuilder::default();
			for (id, location) in pairs {
				sorted.push_sorted_unchecked(id, location);
			}
			return sorted.finish();
		}
		self.seal_current_slab();
		NodeStore {
			slab_first_ids: self.slab_first_ids.into_boxed_slice(),
			slabs: self.slabs.into_boxed_slice(),
			len: self.count,
		}
	}

	fn push_sorted_unchecked(&mut self, id: i64, location: u64) {
		if self.cur_locations.len() == SLAB_LEN {
			self.seal_current_slab();
		}
		let pos_in_slab = self.cur_locations.len();
		if pos_in_slab.is_multiple_of(BLOCK_LEN) {
			self.cur_block_first_ids.push(id);
			self.cur_block_delta_offsets.push(self.cur_deltas.len() as u32);
		} else {
			let prev = self
				.last_id
				.expect("non-initial block entry always has a prior node id");
			let delta = (id as u64).wrapping_sub(prev as u64);
			encode_varint(delta, &mut self.cur_deltas);
		}
		self.cur_locations.push(location);
		self.last_id = Some(id);
		self.count += 1;
	}

	fn seal_current_slab(&mut self) {
		if self.cur_locations.is_empty() {
			return;
		}
		self.slab_first_ids.push(self.cur_block_first_ids[0]);
		self.slabs.push(Slab {
			block_first_ids: self.cur_block_first_ids.as_slice().into(),
			block_delta_offsets: self.cur_block_delta_offsets.as_slice().into(),
			deltas: self.cur_deltas.as_slice().into(),
			locations: self.cur_locations.as_slice().into(),
		});
		self.cur_block_first_ids.clear();
		self.cur_block_delta_offsets.clear();
		self.cur_deltas.clear();
		self.cur_locations.clear();
	}

	fn switch_to_unsorted(&mut self) {
		self.seal_current_slab();
		let mut pairs = Vec::with_capacity(self.count + 1);
		for slab in self.slabs.drain(..) {
			slab.unpack_into(&mut pairs);
		}
		self.slab_first_ids.clear();
		self.count = 0;
		self.last_id = None;
		self.unsorted = Some(pairs);
	}
}

/// Node ids with their packed locations, stored in sealed slabs of 256-node delta-encoded blocks.
///
/// The representation uses ~9.1 bytes per node on a full planet (~89 GiB for 10.5 billion nodes) with no `Vec`
/// reallocation spike during pass 1, while keeping extract footprints proportional to the extract's node count.
#[derive(Debug, Default)]
pub struct NodeStore {
	slab_first_ids: Box<[i64]>,
	slabs: Box<[Slab]>,
	len: usize,
}

impl NodeStore {
	/// Builds the table from chunks of `(id, location)` pairs, sorting them when the chunks arrive out of order.
	///
	/// A PBF file sorted by type then id, as the planet file and Geofabrik extracts are, yields chunks already in order, and the
	/// build streams them directly into sealed slabs.
	pub fn from_chunks(chunks: Vec<Vec<(i64, u64)>>) -> Self {
		let mut builder = NodeStoreBuilder::default();
		for chunk in chunks {
			builder.extend(chunk);
		}
		builder.finish()
	}

	/// Returns the packed location of a node, or `None` when the file did not contain it.
	pub fn get(&self, id: i64) -> Option<u64> {
		let slab_index = match self.slab_first_ids.binary_search(&id) {
			Ok(index) => return Some(self.slabs[index].locations[0]),
			Err(0) => return None,
			Err(insert) => insert - 1,
		};
		self.slabs[slab_index].get(id)
	}

	/// Returns the number of nodes in the table.
	pub fn len(&self) -> usize {
		self.len
	}

	/// Returns true when the table holds no nodes.
	pub fn is_empty(&self) -> bool {
		self.len == 0
	}

	/// Returns the approximate heap memory held by the node store in bytes.
	pub fn heap_bytes(&self) -> usize {
		let slabs_bytes: usize = self.slabs.iter().map(Slab::heap_bytes).sum();
		self.slab_first_ids.len() * std::mem::size_of::<i64>()
			+ self.slabs.len() * std::mem::size_of::<Slab>()
			+ slabs_bytes
	}
}

#[inline(always)]
fn encode_varint(mut value: u64, out: &mut Vec<u8>) {
	while value >= 0x80 {
		out.push((value as u8) | 0x80);
		value >>= 7;
	}
	out.push(value as u8);
}

#[inline(always)]
fn decode_varint(bytes: &[u8], pos: &mut usize) -> u64 {
	let first = bytes[*pos];
	*pos += 1;
	if first < 0x80 {
		return first as u64;
	}
	let mut value = (first & 0x7f) as u64;
	let mut shift = 7u32;
	loop {
		let byte = bytes[*pos];
		*pos += 1;
		value |= ((byte & 0x7f) as u64) << shift;
		if byte < 0x80 {
			return value;
		}
		shift += 7;
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn empty_store_returns_none() {
		let store = NodeStore::default();
		assert!(store.is_empty());
		assert_eq!(store.len(), 0);
		assert_eq!(store.get(0), None);
		assert_eq!(store.get(42), None);
	}

	#[test]
	fn out_of_order_chunks_are_sorted_before_lookup() {
		let store = NodeStore::from_chunks(vec![vec![(30, 3), (40, 4)], vec![(10, 1), (20, 2)]]);
		assert_eq!(store.len(), 4);
		assert_eq!(store.get(10), Some(1));
		assert_eq!(store.get(20), Some(2));
		assert_eq!(store.get(30), Some(3));
		assert_eq!(store.get(40), Some(4));
		assert_eq!(store.get(5), None);
		assert_eq!(store.get(25), None);
		assert_eq!(store.get(45), None);
	}

	#[test]
	fn multi_slab_boundaries_and_large_gaps_round_trip() {
		let count = SLAB_LEN + BLOCK_LEN * 2 + 17;
		let mut builder = NodeStoreBuilder::default();
		let mut expected = Vec::with_capacity(count);
		let mut id = 1_i64;
		for i in 0..count {
			// Exercise 1-byte, 2-byte, and multi-byte varint gaps across block and slab boundaries.
			let gap = match i % 5 {
				0 => 1,
				1 => 2,
				2 => 127,
				3 => 128,
				_ => 10_000_003,
			};
			id += gap;
			let loc = (i as u64) * 31 + 7;
			builder.push(id, loc);
			expected.push((id, loc));
		}
		let store = builder.finish();
		assert_eq!(store.len(), count);
		assert_eq!(store.slabs.len(), 2);

		// Verify first, last, block boundaries, slab boundary, and missing neighbors.
		let probe_indices = [
			0,
			1,
			BLOCK_LEN - 1,
			BLOCK_LEN,
			BLOCK_LEN + 1,
			SLAB_LEN - 1,
			SLAB_LEN,
			SLAB_LEN + 1,
			SLAB_LEN + BLOCK_LEN - 1,
			SLAB_LEN + BLOCK_LEN,
			count - 2,
			count - 1,
		];
		for idx in probe_indices {
			let (nid, loc) = expected[idx];
			assert_eq!(store.get(nid), Some(loc), "failed lookup at index {idx} (id={nid})");
			if idx > 0 && nid - expected[idx - 1].0 > 1 {
				assert_eq!(store.get(nid - 1), None, "unexpected hit at id={}", nid - 1);
			}
		}
		assert_eq!(store.get(0), None);
		assert_eq!(store.get(expected.last().unwrap().0 + 1), None);
	}

	#[test]
	fn out_of_order_arrival_after_sealed_slab_preserves_all_entries() {
		let mut builder = NodeStoreBuilder::default();
		for i in 0..(SLAB_LEN + 10) {
			let id = (i as i64) * 2 + 100;
			builder.push(id, id as u64 * 10);
		}
		// Insert an out-of-order id smaller than the sealed slab's first id.
		builder.push(50, 500);
		builder.push(101, 1010);
		let store = builder.finish();
		assert_eq!(store.len(), SLAB_LEN + 12);
		assert_eq!(store.get(50), Some(500));
		assert_eq!(store.get(100), Some(1000));
		assert_eq!(store.get(101), Some(1010));
		let last_id = ((SLAB_LEN + 9) as i64) * 2 + 100;
		assert_eq!(store.get(last_id), Some(last_id as u64 * 10));
		assert_eq!(store.get(103), None);
	}

	#[test]
	fn dense_planet_gaps_stay_near_nine_bytes_per_node() {
		let mut builder = NodeStoreBuilder::default();
		for i in 0..SLAB_LEN {
			builder.push(1_000_000 + i as i64, i as u64);
		}
		let store = builder.finish();
		let bytes_per_node = store.heap_bytes() as f64 / store.len() as f64;
		assert!(
			bytes_per_node < 9.2,
			"expected < 9.2 bytes/node for dense sequential ids, observed {bytes_per_node:.2}"
		);
	}

	#[test]
	fn extreme_i64_gaps_and_duplicate_ids_decode_without_overflow() {
		let pairs = vec![
			(0_i64, 10_u64),
			(0_i64, 10_u64),
			(i64::MAX / 2, 20_u64),
			(i64::MAX, 30_u64),
		];
		let store = NodeStore::from_chunks(vec![pairs]);
		assert_eq!(store.len(), 4);
		assert_eq!(store.get(0), Some(10));
		assert_eq!(store.get(i64::MAX / 2), Some(20));
		assert_eq!(store.get(i64::MAX), Some(30));
		assert_eq!(store.get(1), None);
	}
}
