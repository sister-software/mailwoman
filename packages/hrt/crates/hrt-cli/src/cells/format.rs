// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! `HCF1` binary feature encoding, decoding, and ZSTD-1 streaming I/O for cell-partitioned OpenStreetMap features.

use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::Path;

use geo_types::{Coord, Geometry, LineString, MultiPolygon, Point, Polygon};
use hrt_core::fs::format_sha256;
use hrt_core::wire::{WireReader, WireWriter};
use hrt_osm::reader::OSM_SOURCE;
use hrt_osm::{ElementKind, NodeStore, Relation, RelationMember, SourceFeature, Tags};
use sha2::{Digest, Sha256};

const HCF_MAGIC: &[u8; 4] = b"HCF1";
const HCF_ZSTD_LEVEL: i32 = 1;

fn write_tags(writer: &mut WireWriter, tags: &Tags) {
	writer.push_u32(tags.0.len() as u32);
	for (k, v) in &tags.0 {
		writer.push_str(k);
		writer.push_str(v);
	}
}

fn write_ring(writer: &mut WireWriter, ring: &[Coord<f64>]) {
	writer.push_u32(ring.len() as u32);
	for coord in ring {
		writer.push_f64(coord.x);
		writer.push_f64(coord.y);
	}
}

fn write_polygon(writer: &mut WireWriter, poly: &Polygon<f64>) {
	write_ring(writer, &poly.exterior().0);
	writer.push_u32(poly.interiors().len() as u32);
	for hole in poly.interiors() {
		write_ring(writer, &hole.0);
	}
}

fn read_tags(reader: &mut WireReader<'_>) -> io::Result<Tags> {
	let count = reader.u32()? as usize;
	let mut pairs = Vec::with_capacity(count);
	for _ in 0..count {
		pairs.push((reader.str()?, reader.str()?));
	}
	Ok(Tags(pairs))
}

fn read_ring(reader: &mut WireReader<'_>) -> io::Result<LineString<f64>> {
	let count = reader.u32()? as usize;
	let mut coords = Vec::with_capacity(count);
	for _ in 0..count {
		coords.push(Coord {
			x: reader.f64()?,
			y: reader.f64()?,
		});
	}
	Ok(LineString::from(coords))
}

fn read_polygon(reader: &mut WireReader<'_>) -> io::Result<Polygon<f64>> {
	let exterior = read_ring(reader)?;
	let hole_count = reader.u32()? as usize;
	let mut interiors = Vec::with_capacity(hole_count);
	for _ in 0..hole_count {
		interiors.push(read_ring(reader)?);
	}
	Ok(Polygon::new(exterior, interiors))
}

/// Encodes one resolved OpenStreetMap feature and its world-coordinate geometry into an `HCF1` record body.
pub fn encode_source_feature(source: &SourceFeature<'_>, geometry: &Geometry<f64>) -> Option<Vec<u8>> {
	let mut writer = WireWriter::with_capacity(192);
	writer.push_i64(source.id);
	writer.push_u8(match source.kind {
		ElementKind::Node => 0,
		ElementKind::Way => 1,
		ElementKind::Relation => 2,
		ElementKind::Other => 3,
	});
	let flags = u8::from(source.can_be_line()) | (u8::from(source.can_be_polygon()) << 1);
	writer.push_u8(flags);
	write_tags(&mut writer, source.tags);
	writer.push_u32(source.relations.len() as u32);
	for member in &source.relations {
		writer.push_str(member.role);
		writer.push_i64(member.relation.id);
		write_tags(&mut writer, &member.relation.tags);
		writer.push_u32(member.parent_path.len() as u32);
		for &pid in &member.parent_path {
			writer.push_i64(pid);
		}
	}
	match geometry {
		Geometry::Point(pt) => {
			writer.push_u8(0);
			writer.push_f64(pt.x());
			writer.push_f64(pt.y());
		}
		Geometry::LineString(line) => {
			writer.push_u8(1);
			write_ring(&mut writer, &line.0);
		}
		Geometry::Polygon(poly) => {
			writer.push_u8(2);
			write_polygon(&mut writer, poly);
		}
		Geometry::MultiPolygon(mp) => {
			writer.push_u8(3);
			writer.push_u32(mp.0.len() as u32);
			for poly in &mp.0 {
				write_polygon(&mut writer, poly);
			}
		}
		_ => return None,
	}
	Some(writer.into_bytes())
}

struct OwnedCellFeature {
	id: i64,
	kind: ElementKind,
	can_be_line: bool,
	can_be_polygon: bool,
	tags: Tags,
	relations: Vec<(String, Relation, Vec<i64>)>,
	geometry: Geometry<f64>,
}

fn decode_cell_feature(bytes: &[u8]) -> io::Result<OwnedCellFeature> {
	let mut reader = WireReader::new(bytes);
	let id = reader.i64()?;
	let kind = match reader.u8()? {
		0 => ElementKind::Node,
		1 => ElementKind::Way,
		2 => ElementKind::Relation,
		3 => ElementKind::Other,
		other => return Err(io::Error::other(format!("invalid HCF1 element kind {other}"))),
	};
	let flags = reader.u8()?;
	let can_be_line = (flags & 1) != 0;
	let can_be_polygon = (flags & 2) != 0;
	let tags = read_tags(&mut reader)?;
	let rel_count = reader.u32()? as usize;
	let mut relations = Vec::with_capacity(rel_count);
	for _ in 0..rel_count {
		let role = reader.str()?;
		let rel_id = reader.i64()?;
		let rel_tags = read_tags(&mut reader)?;
		let path_len = reader.u32()? as usize;
		let mut parent_path = Vec::with_capacity(path_len);
		for _ in 0..path_len {
			parent_path.push(reader.i64()?);
		}
		relations.push((
			role,
			Relation {
				id: rel_id,
				tags: rel_tags,
				members: Vec::new(),
			},
			parent_path,
		));
	}
	let geometry = match reader.u8()? {
		0 => Geometry::Point(Point::new(reader.f64()?, reader.f64()?)),
		1 => Geometry::LineString(read_ring(&mut reader)?),
		2 => Geometry::Polygon(read_polygon(&mut reader)?),
		3 => {
			let count = reader.u32()? as usize;
			let mut polys = Vec::with_capacity(count);
			for _ in 0..count {
				polys.push(read_polygon(&mut reader)?);
			}
			Geometry::MultiPolygon(MultiPolygon::new(polys))
		}
		other => return Err(io::Error::other(format!("invalid HCF1 geometry tag {other}"))),
	};
	Ok(OwnedCellFeature {
		id,
		kind,
		can_be_line,
		can_be_polygon,
		tags,
		relations,
		geometry,
	})
}

/// Writes `records` atomically as a ZSTD-1 compressed `HCF1` file, returning `(uncompressed_sha256, compressed_bytes)`.
pub fn write_hcf_file(path: &Path, records: &[Vec<u8>]) -> io::Result<(String, u64)> {
	let parent = path.parent().unwrap_or_else(|| Path::new("."));
	fs::create_dir_all(parent)?;
	let tmp = parent.join(format!(
		".{}.{}.tmp",
		path.file_name().and_then(|s| s.to_str()).unwrap_or("cell"),
		std::process::id()
	));
	let mut raw_hasher = Sha256::new();
	{
		let file = File::create(&tmp)?;
		let buffered = BufWriter::with_capacity(256 << 10, file);
		let mut encoder = zstd::stream::write::Encoder::new(buffered, HCF_ZSTD_LEVEL)?;
		encoder.write_all(HCF_MAGIC)?;
		raw_hasher.update(HCF_MAGIC);
		for rec in records {
			let len_bytes = (rec.len() as u32).to_le_bytes();
			encoder.write_all(&len_bytes)?;
			encoder.write_all(rec)?;
			raw_hasher.update(len_bytes);
			raw_hasher.update(rec);
		}
		let mut buffered = encoder.finish()?;
		buffered.flush()?;
	}
	let bytes = fs::metadata(&tmp)?.len();
	fs::rename(&tmp, path)?;
	Ok((format_sha256(raw_hasher), bytes))
}

/// Streams a ZSTD-1 compressed `HCF1` cell file and invokes `on_feature` with pre-resolved `SourceFeature`s backed by
/// an empty [`NodeStore`].
pub fn replay_hcf_file(path: &Path, on_feature: &(dyn Fn(&SourceFeature<'_>) + Sync)) -> io::Result<u64> {
	let file = BufReader::with_capacity(256 << 10, File::open(path)?);
	let decoder = zstd::stream::read::Decoder::with_buffer(file)?;
	let mut reader = BufReader::with_capacity(256 << 10, decoder);
	let mut magic = [0u8; 4];
	reader.read_exact(&mut magic)?;
	if &magic != HCF_MAGIC {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!("{} is not an HCF1 cell file", path.display()),
		));
	}
	let empty_nodes = NodeStore::default();
	let mut count = 0u64;
	let mut len_buf = [0u8; 4];
	loop {
		match reader.read_exact(&mut len_buf) {
			Ok(()) => {}
			Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => break,
			Err(error) => return Err(error),
		}
		let len = u32::from_le_bytes(len_buf) as usize;
		let mut buf = vec![0u8; len];
		reader.read_exact(&mut buf)?;
		let owned = decode_cell_feature(&buf)?;
		let relations: Vec<RelationMember<'_>> = owned
			.relations
			.iter()
			.map(|(role, relation, parent_path)| RelationMember {
				role: role.as_str(),
				relation,
				parent_path: parent_path.clone(),
			})
			.collect();
		let feature = SourceFeature::from_resolved(
			owned.id,
			owned.kind,
			OSM_SOURCE,
			&owned.tags,
			relations,
			owned.can_be_line,
			owned.can_be_polygon,
			owned.geometry,
			&empty_nodes,
		);
		on_feature(&feature);
		count += 1;
	}
	Ok(count)
}

#[cfg(test)]
mod tests {
	use std::sync::Mutex;

	use super::*;

	#[test]
	fn hcf1_round_trips_closed_ways_and_relations() {
		let empty_nodes = NodeStore::default();
		let rel = Relation {
			id: 901,
			tags: Tags(vec![("type".into(), "route".into()), ("route".into(), "road".into())]),
			members: Vec::new(),
		};
		let tags = Tags(vec![
			("highway".into(), "primary".into()),
			("name".into(), "Ring Rd".into()),
		]);
		let poly = Geometry::Polygon(Polygon::new(
			LineString::from(vec![
				Coord { x: 0.499, y: 0.332 },
				Coord { x: 0.500, y: 0.332 },
				Coord { x: 0.500, y: 0.333 },
				Coord { x: 0.499, y: 0.332 },
			]),
			vec![],
		));
		let src = SourceFeature::from_resolved(
			42,
			ElementKind::Way,
			OSM_SOURCE,
			&tags,
			vec![RelationMember {
				role: "forward",
				relation: &rel,
				parent_path: vec![77],
			}],
			true,
			true,
			poly.clone(),
			&empty_nodes,
		);
		let encoded = encode_source_feature(&src, &poly).unwrap();
		let dir = tempfile::tempdir().unwrap();
		let path = dir.path().join("cell.hcf.zst");
		let (sha, bytes) = write_hcf_file(&path, &[encoded]).unwrap();
		assert_eq!(sha.len(), 64);
		assert!(bytes > 0);

		let seen = Mutex::new(Vec::new());
		let count = replay_hcf_file(&path, &|feature| {
			assert_eq!(feature.id, 42);
			assert_eq!(feature.kind, ElementKind::Way);
			assert!(feature.can_be_line());
			assert!(feature.can_be_polygon());
			assert!(feature.line().is_ok());
			assert!(feature.polygon().is_ok());
			assert_eq!(feature.tags.get("highway"), Some("primary"));
			assert_eq!(feature.relations.len(), 1);
			assert_eq!(feature.relations[0].relation.id, 901);
			assert_eq!(feature.relations[0].parent_path, vec![77]);
			seen.lock().unwrap().push(feature.id);
		})
		.unwrap();
		assert_eq!(count, 1);
		assert_eq!(seen.into_inner().unwrap(), vec![42]);
	}
}
