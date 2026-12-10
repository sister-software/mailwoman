// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

//! Planetiler's two reading passes over a PBF file.
//!
//! Pass 1 stores every node's packed location, records which ways belong to a multipolygon relation, and keeps the
//! relations the profile asks for, with the membership of each way and relation in them. Pass 2 turns tagged nodes and
//! every way into source features. It keeps the node lists of multipolygon member ways, then assembles the
//! multipolygon relations once every way has been read.

use std::collections::{HashMap, HashSet};
use std::io;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use geo::{Coord, Geometry, LineString, Point, Polygon};
use osmpbf::Element;
use rayon::prelude::*;

use crate::coords::{decode_lon_lat, decode_world, encode_flat_location, nano_to_degrees, world_lat, world_lon};
use crate::elements::{ElementKind, Relation, Tags};
use crate::multimap::BinarySearchMultimap;
use crate::multipolygon::{self, MultipolygonError};
use crate::nodes::{NodeStore, NodeStoreBuilder};

/// The source name OpenStreetMap features carry, as the basemap build registers it.
pub const OSM_SOURCE: &str = "osm";

/// The relation a feature belongs to, directly or through a chain of parent relations.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RelationMember<'a> {
	/// The member's role in the relation nearest to it.
	pub role: &'a str,
	pub relation: &'a Relation,
	/// The ids of the relations walked through to reach `relation`, empty when the feature is a direct member.
	pub parent_path: Vec<i64>,
}

#[derive(Debug, Default)]
struct BlockSummary {
	nodes: Vec<(i64, u64)>,
	multipolygon_ways: Vec<i64>,
	relations: Vec<Relation>,
	max_way_id: i64,
	negative_id: Option<i64>,
}

/// The state pass 1 builds and pass 2 reads.
#[derive(Debug, Default)]
pub struct Pass1 {
	pub nodes: NodeStore,
	multipolygon_ways: HashSet<i64>,
	relations: HashMap<i64, Relation>,
	/// Way id to `(role, relation id)` for each kept relation that lists the way.
	way_to_relations: BinarySearchMultimap<(String, i64)>,
	/// Relation id to `(role, parent relation id)` for each kept relation that lists the relation.
	relation_to_parents: BinarySearchMultimap<(String, i64)>,
	pub max_way_id: i64,
}

/// Runs pass 1 over `path`, keeping the relations for which `keep_relation` returns true.
///
/// A negative element id fails the pass, as Planetiler refuses them.
pub fn pass1(path: &Path, keep_relation: impl Fn(&Relation) -> bool + Sync) -> io::Result<Pass1> {
	let mut node_builder = NodeStoreBuilder::default();
	let mut state = Pass1 {
		max_way_id: i64::MIN,
		..Pass1::default()
	};
	let mut negative = None;
	let mut way_pairs = Vec::new();
	let mut parent_pairs = Vec::new();

	crate::pbf::for_each_block(
		path,
		|block| {
			let mut summary = BlockSummary {
				max_way_id: i64::MIN,
				..BlockSummary::default()
			};
			let mut check = |id: i64| {
				if id < 0 && summary.negative_id.is_none() {
					summary.negative_id = Some(id);
				}
			};
			for element in block.elements() {
				match element {
					Element::DenseNode(node) => {
						check(node.id());
						let location =
							encode_flat_location(nano_to_degrees(node.nano_lon()), nano_to_degrees(node.nano_lat()));
						summary.nodes.push((node.id(), location));
					}
					Element::Node(node) => {
						check(node.id());
						let location =
							encode_flat_location(nano_to_degrees(node.nano_lon()), nano_to_degrees(node.nano_lat()));
						summary.nodes.push((node.id(), location));
					}
					Element::Way(way) => {
						check(way.id());
						summary.max_way_id = summary.max_way_id.max(way.id());
					}
					Element::Relation(pbf_relation) => {
						check(pbf_relation.id());
						let relation = Relation::from_pbf(&pbf_relation);
						if relation.is_multipolygon() {
							summary.multipolygon_ways.extend(
								relation
									.members
									.iter()
									.filter(|member| member.kind == ElementKind::Way)
									.map(|member| member.id),
							);
						}
						if keep_relation(&relation) {
							summary.relations.push(relation);
						}
					}
				}
			}
			summary
		},
		|summary| {
			if negative.is_none() {
				negative = summary.negative_id;
			}
			node_builder.extend(summary.nodes);
			state.multipolygon_ways.extend(summary.multipolygon_ways);
			state.max_way_id = state.max_way_id.max(summary.max_way_id);
			for relation in summary.relations {
				for member in &relation.members {
					let entry = (member.id, (member.role.clone(), relation.id));
					match member.kind {
						ElementKind::Way => way_pairs.push(entry),
						ElementKind::Relation => parent_pairs.push(entry),
						ElementKind::Node | ElementKind::Other => {}
					}
				}
				state.relations.insert(relation.id, relation);
			}
		},
	)?;
	state.way_to_relations = BinarySearchMultimap::from_pairs(way_pairs);
	state.relation_to_parents = BinarySearchMultimap::from_pairs(parent_pairs);

	if let Some(id) = negative {
		return Err(io::Error::new(
			io::ErrorKind::InvalidData,
			format!("negative OSM element ids are not supported: {id}"),
		));
	}
	state.nodes = node_builder.finish();
	Ok(state)
}

impl Pass1 {
	/// Returns the kept relations that list `id` as a way member, followed by each one's kept parent relations, in the
	/// order Planetiler's `getRelationMembershipForWay` returns them.
	pub fn memberships(&self, id: i64) -> Vec<RelationMember<'_>> {
		let mut members = Vec::new();
		for (role, relation_id) in self.way_to_relations.get(id) {
			if let Some(relation) = self.relations.get(relation_id) {
				members.push(RelationMember {
					role,
					relation,
					parent_path: Vec::new(),
				});
			}
			let parents = self.relation_to_parents.get(*relation_id);
			if parents.is_empty() {
				continue;
			}
			let mut visited = HashSet::from([*relation_id]);
			for parent in parents {
				self.parent_memberships(parent, &mut visited, vec![*relation_id], &mut members);
			}
		}
		members
	}

	fn parent_memberships<'a>(
		&'a self,
		(role, relation_id): &'a (String, i64),
		visited: &mut HashSet<i64>,
		path: Vec<i64>,
		out: &mut Vec<RelationMember<'a>>,
	) {
		if !visited.insert(*relation_id) {
			return;
		}
		if let Some(relation) = self.relations.get(relation_id) {
			out.push(RelationMember {
				role,
				relation,
				parent_path: path.clone(),
			});
		}
		let parents = self.relation_to_parents.get(*relation_id);
		if !parents.is_empty() {
			let mut next_path = path;
			next_path.push(*relation_id);
			for parent in parents {
				self.parent_memberships(parent, visited, next_path.clone(), out);
			}
		}
	}
}

/// The geometry inputs of a source feature, resolved to coordinates only when the profile asks for them.
#[derive(Debug)]
enum Shape<'a> {
	Point(u64),
	Way(&'a [i64]),
	Multipolygon(Vec<&'a [i64]>),
	/// A geometry already in world coordinates, from a source other than OpenStreetMap or a test.
	Fixed(Geometry),
}

/// A geometry that could not be built, with Planetiler's error-statistic name for it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GeometryError {
	/// A way referred to a node absent from the file: `osm_invalid_line` or `osm_invalid_polygon`.
	MissingNode(i64),
	/// The geometry type the caller asked for does not apply to this feature.
	WrongType,
	Multipolygon(MultipolygonError),
}

/// An element offered to the profile, with the facts its rules test and lazy access to its geometry.
#[derive(Debug)]
pub struct SourceFeature<'a> {
	pub id: i64,
	pub kind: ElementKind,
	/// The name the build gives the input this feature came from, such as `osm` or `ne`.
	pub source: &'a str,
	/// The layer within the source, such as a GeoPackage table or shapefile name; empty for OpenStreetMap.
	pub source_layer: &'a str,
	pub tags: &'a Tags,
	pub relations: Vec<RelationMember<'a>>,
	can_be_line: bool,
	can_be_polygon: bool,
	shape: Shape<'a>,
	nodes: &'a NodeStore,
}

/// Returns whether a way can be read as a line: an open way, or a closed way without `area=yes`, of at least two nodes.
pub fn can_be_line(closed: bool, area: Option<&str>, points: usize) -> bool {
	(!closed || area != Some("yes")) && points >= 2
}

/// Returns whether a way can be read as a polygon: a closed way without `area=no`, of at least four nodes.
pub fn can_be_polygon(closed: bool, area: Option<&str>, points: usize) -> bool {
	closed && area != Some("no") && points >= 4
}

impl<'a> SourceFeature<'a> {
	/// A feature with a fixed geometry in world coordinates, as Planetiler's `SimpleFeature`: it is a point, a line or a
	/// polygon by its geometry's type.
	pub fn fixed(
		id: i64,
		kind: ElementKind,
		(source, source_layer): (&'a str, &'a str),
		tags: &'a Tags,
		geometry: Geometry,
		nodes: &'a NodeStore,
	) -> Self {
		let lineal = matches!(geometry, Geometry::LineString(_) | Geometry::MultiLineString(_));
		let polygonal = matches!(geometry, Geometry::Polygon(_) | Geometry::MultiPolygon(_));
		SourceFeature {
			id,
			kind,
			source,
			source_layer,
			tags,
			relations: Vec::new(),
			can_be_line: lineal,
			can_be_polygon: polygonal,
			shape: Shape::Fixed(geometry),
			nodes,
		}
	}

	/// Constructs a pre-resolved OpenStreetMap feature (carrying explicit line/polygon eligibility and relation
	/// memberships) backed by an empty [`NodeStore`], used when replaying cell-partitioned OSM features.
	#[allow(clippy::too_many_arguments)]
	pub fn from_resolved(
		id: i64,
		kind: ElementKind,
		source: &'a str,
		tags: &'a Tags,
		relations: Vec<RelationMember<'a>>,
		can_be_line: bool,
		can_be_polygon: bool,
		geometry: Geometry,
		nodes: &'a NodeStore,
	) -> Self {
		SourceFeature {
			id,
			kind,
			source,
			source_layer: "",
			tags,
			relations,
			can_be_line,
			can_be_polygon,
			shape: Shape::Fixed(geometry),
			nodes,
		}
	}

	pub fn is_point(&self) -> bool {
		match &self.shape {
			Shape::Point(_) => true,
			Shape::Fixed(geometry) => matches!(geometry, Geometry::Point(_) | Geometry::MultiPoint(_)),
			_ => false,
		}
	}

	pub fn can_be_line(&self) -> bool {
		self.can_be_line
	}

	pub fn can_be_polygon(&self) -> bool {
		self.can_be_polygon
	}

	/// Returns the ordered OSM node ids of a way feature, or `None` for nodes, relations, and fixed geometries.
	pub fn way_node_ids(&self) -> Option<&[i64]> {
		match &self.shape {
			Shape::Way(ids) => Some(ids),
			_ => None,
		}
	}

	/// Resolves a way's nodes to `[longitude, latitude]` degrees in way order.
	pub fn way_lon_lat(&self) -> Result<Vec<[f64; 2]>, GeometryError> {
		match &self.shape {
			Shape::Way(ids) => ids
				.iter()
				.map(|&id| {
					Ok(decode_lon_lat(
						self.nodes.get(id).ok_or(GeometryError::MissingNode(id))?,
					))
				})
				.collect(),
			Shape::Fixed(Geometry::LineString(line)) => Ok(line
				.0
				.iter()
				.map(|coord| [world_lon(coord.x), world_lat(coord.y)])
				.collect()),
			Shape::Fixed(Geometry::Polygon(poly)) if self.can_be_line => Ok(poly
				.exterior()
				.0
				.iter()
				.map(|coord| [world_lon(coord.x), world_lat(coord.y)])
				.collect()),
			_ => Err(GeometryError::WrongType),
		}
	}

	/// Returns a representative `[longitude, latitude]` coordinate and `[west, south, east, north]` bounding box in
	/// degrees.
	///
	/// For polygons and multipolygons, the representative point is the arithmetic mean of the first exterior ring's
	/// distinct vertices (omitting a closing duplicate vertex), matching `packages/osm/sdk/representative-point.ts`.
	/// For open ways, the representative point is the halfway point by cumulative Euclidean degree length along the
	/// polyline.
	pub fn representative_lon_lat_and_bbox(&self) -> Result<([f64; 2], [f64; 4]), GeometryError> {
		match &self.shape {
			Shape::Point(encoded) => {
				let point = decode_lon_lat(*encoded);
				Ok((point, [point[0], point[1], point[0], point[1]]))
			}
			Shape::Way(ids) => {
				let points: Vec<[f64; 2]> = ids
					.iter()
					.map(|&id| {
						Ok(decode_lon_lat(
							self.nodes.get(id).ok_or(GeometryError::MissingNode(id))?,
						))
					})
					.collect::<Result<_, GeometryError>>()?;
				if points.is_empty() {
					return Err(GeometryError::WrongType);
				}
				let bbox = bbox_of_points(&points);
				let rep = if self.can_be_polygon {
					ring_mean(&points).ok_or(GeometryError::WrongType)?
				} else {
					polyline_midpoint(&points).ok_or(GeometryError::WrongType)?
				};
				Ok((rep, bbox))
			}
			Shape::Multipolygon(ways) => {
				let multipolygon = multipolygon::build(ways, self.nodes).map_err(GeometryError::Multipolygon)?;
				let mut all_bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
				let mut first_ring: Option<Vec<[f64; 2]>> = None;
				for polygon in &multipolygon.0 {
					let ring: Vec<[f64; 2]> = polygon
						.exterior()
						.0
						.iter()
						.map(|c| [world_lon(c.x), world_lat(c.y)])
						.collect();
					if ring.is_empty() {
						continue;
					}
					extend_bbox(&mut all_bbox, &ring);
					if first_ring.is_none() {
						first_ring = Some(ring);
					}
				}
				let ring = first_ring.ok_or(GeometryError::WrongType)?;
				let rep = ring_mean(&ring).ok_or(GeometryError::WrongType)?;
				Ok((rep, all_bbox))
			}
			Shape::Fixed(geometry) => representative_of_world_geometry(geometry).ok_or(GeometryError::WrongType),
		}
	}

	fn way_coordinates(&self, ids: &[i64]) -> Result<Vec<Coord>, GeometryError> {
		ids.iter()
			.map(|&id| {
				let [x, y] = decode_world(self.nodes.get(id).ok_or(GeometryError::MissingNode(id))?);
				Ok(Coord { x, y })
			})
			.collect()
	}

	/// Returns the feature as a line in world coordinates.
	pub fn line(&self) -> Result<LineString, GeometryError> {
		match &self.shape {
			Shape::Way(ids) if self.can_be_line => Ok(LineString::from(self.way_coordinates(ids)?)),
			Shape::Fixed(Geometry::LineString(line)) if self.can_be_line => Ok(line.clone()),
			Shape::Fixed(Geometry::Polygon(poly)) if self.can_be_line => Ok(poly.exterior().clone()),
			_ => Err(GeometryError::WrongType),
		}
	}

	/// Returns the feature as a polygon or multipolygon in world coordinates.
	pub fn polygon(&self) -> Result<Geometry, GeometryError> {
		match &self.shape {
			Shape::Way(ids) if self.can_be_polygon => Ok(Geometry::Polygon(Polygon::new(
				LineString::from(self.way_coordinates(ids)?),
				vec![],
			))),
			Shape::Multipolygon(ways) => {
				let multipolygon = multipolygon::build(ways, self.nodes).map_err(GeometryError::Multipolygon)?;
				Ok(if multipolygon.0.len() == 1 {
					Geometry::Polygon(multipolygon.0.into_iter().next().unwrap())
				} else {
					Geometry::MultiPolygon(multipolygon)
				})
			}
			Shape::Fixed(geometry @ (Geometry::Polygon(_) | Geometry::MultiPolygon(_))) => Ok(geometry.clone()),
			_ => Err(GeometryError::WrongType),
		}
	}

	/// Returns the feature's default geometry in world coordinates: the point, the polygon when the way can be one,
	/// else the line.
	pub fn world_geometry(&self) -> Result<Geometry, GeometryError> {
		match &self.shape {
			Shape::Point(location) => {
				let [x, y] = decode_world(*location);
				Ok(Geometry::Point(Point::new(x, y)))
			}
			Shape::Way(_) if self.can_be_polygon => self.polygon(),
			Shape::Way(_) => self.line().map(Geometry::LineString),
			Shape::Multipolygon(_) => self.polygon(),
			Shape::Fixed(geometry) => Ok(geometry.clone()),
		}
	}
}

/// Element counts from pass 2.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Pass2Counts {
	pub tagged_nodes: u64,
	pub ways: u64,
	pub multipolygons: u64,
}

#[derive(Default)]
struct Pass2Block {
	multipolygon_ways: Vec<(i64, Box<[i64]>)>,
	multipolygons: Vec<Relation>,
}

/// Runs pass 2 over `path`, calling `emit` with each source feature from rayon's threads.
///
/// Untagged nodes are left out. Planetiler offers them to the profile, and no profile rule matches an element
/// without tags.
pub fn pass2(path: &Path, state: &Pass1, emit: impl Fn(&SourceFeature<'_>) + Sync) -> io::Result<Pass2Counts> {
	let tagged_nodes = AtomicU64::new(0);
	let ways = AtomicU64::new(0);
	let mut stored_ways: HashMap<i64, Box<[i64]>> = HashMap::with_capacity(state.multipolygon_ways.len());
	let mut multipolygons = Vec::new();

	crate::pbf::for_each_block(
		path,
		|block| {
			let mut out = Pass2Block::default();
			for element in block.elements() {
				match element {
					Element::DenseNode(node) => {
						let tags = Tags::collect(node.tags());
						if !tags.is_empty() {
							tagged_nodes.fetch_add(1, Ordering::Relaxed);
							let location = encode_flat_location(
								nano_to_degrees(node.nano_lon()),
								nano_to_degrees(node.nano_lat()),
							);
							emit(&point_feature(node.id(), &tags, location, &state.nodes));
						}
					}
					Element::Node(node) => {
						let tags = Tags::from(node.tags());
						if !tags.is_empty() {
							tagged_nodes.fetch_add(1, Ordering::Relaxed);
							let location = encode_flat_location(
								nano_to_degrees(node.nano_lon()),
								nano_to_degrees(node.nano_lat()),
							);
							emit(&point_feature(node.id(), &tags, location, &state.nodes));
						}
					}
					Element::Way(way) => {
						ways.fetch_add(1, Ordering::Relaxed);
						let refs: Vec<i64> = way.refs().collect();
						let tags = Tags::from(way.tags());
						let closed = refs.len() > 1 && refs[0] == refs[refs.len() - 1];
						let area = tags.get("area");
						let feature = SourceFeature {
							id: way.id(),
							kind: ElementKind::Way,
							source: OSM_SOURCE,
							source_layer: "",
							tags: &tags,
							relations: state.memberships(way.id()),
							can_be_line: can_be_line(closed, area, refs.len()),
							can_be_polygon: can_be_polygon(closed, area, refs.len()),
							shape: Shape::Way(&refs),
							nodes: &state.nodes,
						};
						emit(&feature);
						if state.multipolygon_ways.contains(&way.id()) {
							out.multipolygon_ways.push((way.id(), refs.into_boxed_slice()));
						}
					}
					Element::Relation(pbf_relation) => {
						let relation = Relation::from_pbf(&pbf_relation);
						if relation.is_multipolygon() {
							out.multipolygons.push(relation);
						}
					}
				}
			}
			out
		},
		|block| {
			// A way listed twice in the file keeps its last node list, as Planetiler's replaceValues does.
			stored_ways.extend(block.multipolygon_ways);
			multipolygons.extend(block.multipolygons);
		},
	)?;

	// The relations with the most members start first. A relation's assembly time grows with its ring count, and in file
	// order the largest ones can land last, running on a few threads while the rest sit idle. The renderer's output
	// does not depend on this order: the sort orders every record by its key and then its bytes.
	multipolygons.sort_by_key(|relation| std::cmp::Reverse(relation.members.len()));
	multipolygons.par_iter().with_max_len(1).for_each(|relation| {
		let mut added = HashSet::new();
		let ways: Vec<&[i64]> = relation
			.members
			.iter()
			.filter(|member| member.kind == ElementKind::Way && added.insert(member.id))
			.filter_map(|member| stored_ways.get(&member.id).filter(|nodes| !nodes.is_empty()))
			.map(Box::as_ref)
			.collect();
		let feature = SourceFeature {
			id: relation.id,
			kind: ElementKind::Relation,
			source: OSM_SOURCE,
			source_layer: "",
			tags: &relation.tags,
			// Planetiler looks a multipolygon's parents up in its way-membership table by the relation's own id.
			relations: state.memberships(relation.id),
			can_be_line: false,
			can_be_polygon: true,
			shape: Shape::Multipolygon(ways),
			nodes: &state.nodes,
		};
		emit(&feature);
	});

	Ok(Pass2Counts {
		tagged_nodes: tagged_nodes.into_inner(),
		ways: ways.into_inner(),
		multipolygons: multipolygons.len() as u64,
	})
}

fn point_feature<'a>(id: i64, tags: &'a Tags, location: u64, nodes: &'a NodeStore) -> SourceFeature<'a> {
	SourceFeature {
		id,
		kind: ElementKind::Node,
		source: OSM_SOURCE,
		source_layer: "",
		tags,
		relations: Vec::new(),
		can_be_line: false,
		can_be_polygon: false,
		shape: Shape::Point(location),
		nodes,
	}
}

fn extend_bbox(bbox: &mut [f64; 4], points: &[[f64; 2]]) {
	for &[lon, lat] in points {
		bbox[0] = bbox[0].min(lon);
		bbox[1] = bbox[1].min(lat);
		bbox[2] = bbox[2].max(lon);
		bbox[3] = bbox[3].max(lat);
	}
}

fn bbox_of_points(points: &[[f64; 2]]) -> [f64; 4] {
	let mut bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
	extend_bbox(&mut bbox, points);
	bbox
}

/// Arithmetic mean of a ring's distinct vertices, excluding the closing duplicate vertex when present.
fn ring_mean(ring: &[[f64; 2]]) -> Option<[f64; 2]> {
	if ring.is_empty() {
		return None;
	}
	let closed = ring.len() > 1
		&& (ring[0][0] - ring[ring.len() - 1][0]).abs() <= 1e-12
		&& (ring[0][1] - ring[ring.len() - 1][1]).abs() <= 1e-12;
	let count = if closed { ring.len() - 1 } else { ring.len() };
	if count == 0 {
		return None;
	}
	let mut sum_lon = 0.0;
	let mut sum_lat = 0.0;
	for &[lon, lat] in &ring[..count] {
		sum_lon += lon;
		sum_lat += lat;
	}
	Some([sum_lon / count as f64, sum_lat / count as f64])
}

/// Halfway point by cumulative segment length along a polyline.
fn polyline_midpoint(points: &[[f64; 2]]) -> Option<[f64; 2]> {
	if points.is_empty() {
		return None;
	}
	if points.len() == 1 {
		return Some(points[0]);
	}
	let mut total = 0.0;
	for pair in points.windows(2) {
		total += (pair[1][0] - pair[0][0]).hypot(pair[1][1] - pair[0][1]);
	}
	if total == 0.0 {
		return Some(points[0]);
	}
	let half = total * 0.5;
	let mut walked = 0.0;
	for pair in points.windows(2) {
		let seg = (pair[1][0] - pair[0][0]).hypot(pair[1][1] - pair[0][1]);
		if walked + seg >= half && seg > 0.0 {
			let t = (half - walked) / seg;
			return Some([
				pair[0][0] + t * (pair[1][0] - pair[0][0]),
				pair[0][1] + t * (pair[1][1] - pair[0][1]),
			]);
		}
		walked += seg;
	}
	points.last().copied()
}

fn world_coords_to_lon_lat(coords: &[Coord]) -> Vec<[f64; 2]> {
	coords.iter().map(|c| [world_lon(c.x), world_lat(c.y)]).collect()
}

fn representative_of_world_geometry(geometry: &Geometry) -> Option<([f64; 2], [f64; 4])> {
	match geometry {
		Geometry::Point(point) => {
			let p = [world_lon(point.x()), world_lat(point.y())];
			Some((p, [p[0], p[1], p[0], p[1]]))
		}
		Geometry::MultiPoint(points) => {
			let pts: Vec<[f64; 2]> = points.0.iter().map(|p| [world_lon(p.x()), world_lat(p.y())]).collect();
			let first = *pts.first()?;
			Some((first, bbox_of_points(&pts)))
		}
		Geometry::LineString(line) => {
			let pts = world_coords_to_lon_lat(&line.0);
			let rep = polyline_midpoint(&pts)?;
			Some((rep, bbox_of_points(&pts)))
		}
		Geometry::MultiLineString(lines) => {
			let mut all_bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
			let mut first_rep = None;
			for line in &lines.0 {
				let pts = world_coords_to_lon_lat(&line.0);
				if pts.is_empty() {
					continue;
				}
				extend_bbox(&mut all_bbox, &pts);
				if first_rep.is_none() {
					first_rep = polyline_midpoint(&pts);
				}
			}
			Some((first_rep?, all_bbox))
		}
		Geometry::Polygon(polygon) => {
			let pts = world_coords_to_lon_lat(&polygon.exterior().0);
			let rep = ring_mean(&pts)?;
			Some((rep, bbox_of_points(&pts)))
		}
		Geometry::MultiPolygon(polygons) => {
			let mut all_bbox = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
			let mut first_ring = None;
			for polygon in &polygons.0 {
				let pts = world_coords_to_lon_lat(&polygon.exterior().0);
				if pts.is_empty() {
					continue;
				}
				extend_bbox(&mut all_bbox, &pts);
				if first_ring.is_none() {
					first_ring = Some(pts);
				}
			}
			let rep = ring_mean(&first_ring?)?;
			Some((rep, all_bbox))
		}
		_ => None,
	}
}
