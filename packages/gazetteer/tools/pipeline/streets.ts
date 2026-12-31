// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds the street table from a source's road network: merged streets, the places
 *   that hold them, and the crossings where two streets share a node.
 *
 *   A source supplies network edges and every step below reads only those,
 *   so one method serves every country.
 *   Multi-country builds pass partitioned edge batches so peak JS heap stays bounded to one country.
 */

import {
	createLayerCoverageTable,
	createLayerManifestTable,
	sourcePresentCoverageCells,
	writeLayerCoverage,
	writeLayerManifest,
	type LayerManifest,
	type layerschemadatabase,
} from "@mailwoman/core/layers"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { STAGING_COVERAGE_H3_RESOLUTION, STAGING_SPINE_H3_RESOLUTION } from "@mailwoman/osm/tools/staging/types"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { STREET_TABLE_DDL, type StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { shortCellToInt } from "@mailwoman/spatial"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { cellToParent, latLngToCell } from "@sister.software/h3"
import type { PathBuilderLike } from "path-ts"

import { readPlaceGrid, type PlaceGrid } from "#tools/pipeline/place-grid"

/**
 * One road link from a source, already in latitude and longitude.
 */
export interface StreetNetworkEdge {
	name: string
	/**
	 * A second name the same road is read under, such as its name in a second language.
	 */
	alternateName?: string | null
	startNode: string
	endNode: string
	/**
	 * Ordered interior node identifiers between {@link startNode} and {@link endNode} for multi-node ways.
	 *
	 * Each entry may be a bare node identifier or an `{ id, fraction }` pair giving its normalized
	 * position along the original way when unshared curvature nodes were pruned upstream.
	 */
	interiorNodes?: ReadonlyArray<string | { id: string; fraction: number }>
	start: { lat: number; lon: number }
	middle: { lat: number; lon: number }
	end: { lat: number; lon: number }
	meters: number
	/**
	 * Pre-assigned Who's On First place IDs for this road link when built from enriched staging data.
	 */
	wofIDs?: readonly number[]
}

export interface BuildStreetTableOptions {
	/**
	 * Single stream of road edges (for one-country builds).
	 * Required unless {@link edgeBatches} is provided.
	 */
	edges?: AsyncIterable<StreetNetworkEdge>
	/**
	 * Partitioned road-edge streams, each merged and flushed to SQLite independently
	 * before the next starts so peak JS heap stays bounded to a single partition.
	 */
	edgeBatches?: AsyncIterable<AsyncIterable<StreetNetworkEdge>> | Iterable<AsyncIterable<StreetNetworkEdge>>
	/**
	 * The upper-case country codes whose gazetteer places the rows tie to.
	 */
	countries: readonly string[]
	out: PathBuilderLike
	/**
	 * The gazetteer whose places hold the streets.
	 *
	 * @defaultValue `<data-root>/db/wof/candidate.db`
	 */
	candidatePath?: PathBuilderLike
	/**
	 * The boundary file.
	 *
	 * A place with a boundary holds what lies inside it, and any other place holds what
	 * lies inside its bounding box, because a box can reach far past the place itself.
	 */
	boundariesPath?: PathBuilderLike
	/**
	 * Pre-loaded place containment grid reused across multi-region builds of one country.
	 */
	placeGrid?: PlaceGrid
	/**
	 * Read place memberships directly from each edge's pre-assigned `wofIDs` instead of
	 * running polygon containment against `candidate.db` and `wof-polygons.db`.
	 */
	useEdgeWOFIDs?: boolean
	/**
	 * Optional `layer_manifest` row to write beside res-6 `layer_coverage` measured from kept streets.
	 */
	manifest?: LayerManifest
	/**
	 * Called once a minute, and at the end of each stage.
	 */
	onProgress?: (counts: StreetTableCounts) => void
}

export interface StreetTableCounts {
	stage: "places" | "read" | "merge" | "streets" | "crossings" | "done"
	places: number
	placesWithBoundary: number
	edges: number
	skippedEdges: number
	streets: number
	streetsWithoutPlace: number
	streetPlaceRows: number
	crossingNodes: number
	crossings: number
	crossingPlaceRows: number
	coverageCells: number
}

interface Link {
	key: string
	alternateKey: string | null
	name: string
	lat: number
	lon: number
	meters: number
	nodes: number[]
	wofIDs: readonly number[]
}

interface StreetLayerDatabase extends StreetTableDatabase, layerschemadatabase {}

/**
 * Crossings of one pair of names within this distance are one location,
 * as a dual carriageway meets a road twice.
 */
const CROSSING_MERGE_METERS = 30

const POINT_DECIMALS = 1e5
const PROGRESS_INTERVAL_MS = 60_000
const SQLITE_CACHE_KIB = -2_000_000
const MAP_BUCKETS = 16
const AUTOCOMPLETE_H3_RESOLUTION = 5

const STREET_STAGE_DDL = `
	CREATE TABLE street_name_stage (
		name_key TEXT NOT NULL,
		street_id INTEGER NOT NULL,
		min_lat REAL NOT NULL,
		max_lat REAL NOT NULL,
		min_lon REAL NOT NULL,
		max_lon REAL NOT NULL
	);
	CREATE TABLE street_place_stage (
		name_key TEXT NOT NULL,
		place_id INTEGER NOT NULL,
		street_id INTEGER NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL
	);
	CREATE TABLE street_crossing_stage (
		a_key TEXT NOT NULL,
		b_key TEXT NOT NULL,
		id INTEGER NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		nodes INTEGER NOT NULL
	);
	CREATE TABLE street_crossing_adj_stage (
		street_id INTEGER NOT NULL,
		other_key TEXT NOT NULL,
		other_name TEXT NOT NULL,
		crossing_id INTEGER NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		nodes INTEGER NOT NULL
	);
	CREATE TABLE street_h3_prefix_stage (
		h3_res5 INTEGER NOT NULL,
		name_key TEXT NOT NULL,
		street_id INTEGER NOT NULL,
		name TEXT NOT NULL,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		meters REAL NOT NULL
	);
`

const round = (value: number) => Math.round(value * POINT_DECIMALS) / POINT_DECIMALS

function bucketIndex(key: string): number {
	const len = key.length

	if (len === 0) return 0

	return (key.charCodeAt(len - 1) + key.charCodeAt(0) * 31) & (MAP_BUCKETS - 1)
}

/**
 * Returns the link nearest the mean position of the given links, the point that stands for them.
 */
function middleLink(links: readonly Link[]): Link {
	const lat = links.reduce((sum, link) => sum + link.lat, 0) / links.length
	const lon = links.reduce((sum, link) => sum + link.lon, 0) / links.length
	let best = links[0]!
	let bestDistance = Infinity

	for (const link of links) {
		const distance = (link.lat - lat) ** 2 + (link.lon - lon) ** 2

		if (distance < bestDistance) {
			bestDistance = distance
			best = link
		}
	}

	return best
}

/**
 * Joins links with one name that share a node, returning each merged street's links.
 *
 * Groups links by normalized street key first so union-find runs per street name with
 * integer node keys, avoiding a global map that can exceed V8's ceiling on large countries.
 */
function mergeStreets(links: readonly Link[]): Link[][] {
	const byKey = new Map<string, number[]>()

	for (let index = 0; index < links.length; index++) {
		const key = links[index]!.key
		const list = byKey.get(key)

		if (list) {
			list.push(index)
		} else {
			byKey.set(key, [index])
		}
	}

	const merged: Link[][] = []

	for (const indices of byKey.values()) {
		if (indices.length === 1) {
			merged.push([links[indices[0]!]!])

			continue
		}

		const parents = new Int32Array(indices.length)

		for (let i = 0; i < indices.length; i++) {
			parents[i] = i
		}

		const find = (index: number): number => {
			let current = index

			while (parents[current] !== current) {
				parents[current] = parents[parents[current]!]!
				current = parents[current]!
			}

			return current
		}

		const seenAtNode = new Map<number, number>()

		for (let local = 0; local < indices.length; local++) {
			const link = links[indices[local]!]!

			for (const node of link.nodes) {
				const other = seenAtNode.get(node)

				if (typeof other === "number") {
					parents[find(local)] = find(other)
				} else {
					seenAtNode.set(node, local)
				}
			}
		}

		const components = new Map<number, Link[]>()

		for (let local = 0; local < indices.length; local++) {
			const root = find(local)
			const link = links[indices[local]!]!
			const held = components.get(root)

			if (held) {
				held.push(link)
			} else {
				components.set(root, [link])
			}
		}

		for (const component of components.values()) {
			merged.push(component)
		}
	}

	return merged
}

function interpolateAlongWay(
	start: { lat: number; lon: number },
	middle: { lat: number; lon: number },
	end: { lat: number; lon: number },
	fraction: number
): { lat: number; lon: number } {
	if (fraction <= 0.5) {
		const t = fraction * 2

		return {
			lat: start.lat + (middle.lat - start.lat) * t,
			lon: start.lon + (middle.lon - start.lon) * t,
		}
	}

	const t = (fraction - 0.5) * 2

	return {
		lat: middle.lat + (end.lat - middle.lat) * t,
		lon: middle.lon + (end.lon - middle.lon) * t,
	}
}

interface NodeRecord {
	lat: number
	lon: number
	exact: boolean
	keys: string[]
	wofIDs: number[]
	streets?: Array<{ streetID: number; key: string; name: string }>
}

interface StreetStatements {
	exec(sql: string): void
	insertStreet: { run(...params: unknown[]): unknown }
	insertName: { run(...params: unknown[]): unknown }
	insertPlace: { run(...params: unknown[]): unknown }
	insertCrossing: { run(...params: unknown[]): unknown }
	insertCrossingPlace: { run(...params: unknown[]): unknown }
	insertCrossingAdj: { run(...params: unknown[]): unknown }
	insertH3Prefix: { run(...params: unknown[]): unknown }
}

function flushMergedStreets(
	streets: readonly Link[][],
	nodes: readonly NodeRecord[],
	statements: StreetStatements,
	counts: StreetTableCounts,
	coverage: Map<number, number>,
	recordCoverage: boolean,
	useEdgeWOFIDs: boolean,
	placesAt: (lat: number, lon: number) => ReadonlyArray<{ id: number }>
): void {
	for (const street of streets) {
		const id = ++counts.streets
		const first = street[0]!
		const center = middleLink(street)
		const totalMeters = street.reduce((sum, { meters }) => sum + meters, 0)

		const bounds: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity]

		for (const { lat, lon } of street) {
			bounds[0] = Math.min(bounds[0], lat)
			bounds[1] = Math.max(bounds[1], lat)
			bounds[2] = Math.min(bounds[2], lon)
			bounds[3] = Math.max(bounds[3], lon)
		}

		statements.insertStreet.run(
			id,
			first.name,
			center.lat,
			center.lon,
			totalMeters,
			stringifyJSON(street.flatMap(({ lat, lon }) => [round(lat), round(lon)]))
		)

		if (recordCoverage && Number.isFinite(center.lat) && Number.isFinite(center.lon)) {
			const cell = shortCellToInt(
				cellToParent(latLngToCell(center.lat, center.lon, STAGING_SPINE_H3_RESOLUTION), STAGING_COVERAGE_H3_RESOLUTION)
			)

			coverage.set(cell, (coverage.get(cell) ?? 0) + 1)
		}

		const keys = new Set(street.flatMap(({ key, alternateKey }) => (alternateKey ? [key, alternateKey] : [key])))

		for (const key of keys) {
			statements.insertName.run(key, id, ...bounds)
		}

		const inPlace = new Map<number, Link[]>()
		const inH3 = new Map<number, Link[]>()

		for (const link of street) {
			for (const nodeIndex of link.nodes) {
				const node = nodes[nodeIndex]!

				if (node.keys.length >= 2) {
					node.streets ??= []

					if (!node.streets.some((entry) => entry.streetID === id && entry.key === link.key)) {
						node.streets.push({ streetID: id, key: link.key, name: first.name })
					}
				}
			}

			if (Number.isFinite(link.lat) && Number.isFinite(link.lon)) {
				const h3Res5 = shortCellToInt(latLngToCell(link.lat, link.lon, AUTOCOMPLETE_H3_RESOLUTION))
				const heldH3 = inH3.get(h3Res5)

				if (heldH3) {
					heldH3.push(link)
				} else {
					inH3.set(h3Res5, [link])
				}
			}

			const placeIDs = useEdgeWOFIDs ? link.wofIDs : placesAt(link.lat, link.lon).map((place) => place.id)

			for (const placeID of placeIDs) {
				const held = inPlace.get(placeID)

				if (held) {
					held.push(link)
				} else {
					inPlace.set(placeID, [link])
				}
			}
		}

		if (!inPlace.size) {
			counts.streetsWithoutPlace++
		}

		for (const [placeID, within] of inPlace) {
			const point = middleLink(within)

			for (const key of keys) {
				statements.insertPlace.run(key, placeID, id, point.lat, point.lon)

				counts.streetPlaceRows++
			}
		}

		for (const [h3Res5, within] of inH3) {
			const point = middleLink(within)

			for (const key of keys) {
				statements.insertH3Prefix.run(h3Res5, key, id, first.name, point.lat, point.lon, totalMeters)
			}
		}

		if (id % 100_000 === 0) {
			statements.exec("COMMIT")
			statements.exec("BEGIN")
		}
	}
}

interface CrossingCluster {
	lat: number
	lon: number
	nodes: number
	wofIDs: Set<number>
	streetsA: Map<number, string>
	streetsB: Map<number, string>
}

function recordClusterStreets(
	cluster: CrossingCluster,
	nodeStreets: readonly { streetID: number; key: string; name: string }[] | undefined,
	a: string,
	b: string
): void {
	if (!nodeStreets) return

	for (const entry of nodeStreets) {
		if (entry.key === a && !cluster.streetsA.has(entry.streetID)) {
			cluster.streetsA.set(entry.streetID, entry.name)
		} else if (entry.key === b && !cluster.streetsB.has(entry.streetID)) {
			cluster.streetsB.set(entry.streetID, entry.name)
		}
	}
}

function clusterCrossingPair(
	pairNodes: readonly number[],
	nodes: readonly NodeRecord[],
	a: string,
	b: string
): CrossingCluster[] {
	const clusters: CrossingCluster[] = []

	for (const node of pairNodes) {
		const { lat, lon, wofIDs, streets } = nodes[node]!

		const near = clusters.find(
			(cluster) => haversine(cluster.lat, cluster.lon, lat, lon, "meters") <= CROSSING_MERGE_METERS
		)

		if (near) {
			near.lat = (near.lat * near.nodes + lat) / (near.nodes + 1)
			near.lon = (near.lon * near.nodes + lon) / (near.nodes + 1)

			near.nodes++

			for (const wofID of wofIDs) {
				near.wofIDs.add(wofID)
			}

			recordClusterStreets(near, streets, a, b)
		} else {
			const created: CrossingCluster = {
				lat,
				lon,
				nodes: 1,
				wofIDs: new Set(wofIDs),
				streetsA: new Map(),
				streetsB: new Map(),
			}

			recordClusterStreets(created, streets, a, b)
			clusters.push(created)
		}
	}

	return clusters
}

function flushCrossings(
	nodes: readonly NodeRecord[],
	statements: StreetStatements,
	counts: StreetTableCounts,
	useEdgeWOFIDs: boolean,
	placesAt: (lat: number, lon: number) => ReadonlyArray<{ id: number }>
): void {
	const pairBuckets = Array.from({ length: MAP_BUCKETS }, () => new Map<string, number[]>())

	for (let node = 0; node < nodes.length; node++) {
		const { keys } = nodes[node]!

		if (keys.length < 2) continue

		counts.crossingNodes++

		const sorted = keys.toSorted()

		for (let first = 0; first < sorted.length; first++) {
			for (let second = first + 1; second < sorted.length; second++) {
				const pair = `${sorted[first]}|${sorted[second]}`
				const bucket = pairBuckets[bucketIndex(pair)]!
				const held = bucket.get(pair)

				if (held) {
					held.push(node)
				} else {
					bucket.set(pair, [node])
				}
			}
		}
	}

	for (const pairs of pairBuckets) {
		for (const [pair, pairNodes] of pairs) {
			const [a, b] = pair.split("|") as [string, string]
			const clusters = clusterCrossingPair(pairNodes, nodes, a, b)

			for (const cluster of clusters) {
				const id = ++counts.crossings

				statements.insertCrossing.run(a, b, id, cluster.lat, cluster.lon, cluster.nodes)

				for (const [streetIDA, nameA] of cluster.streetsA) {
					for (const [streetIDB, nameB] of cluster.streetsB) {
						statements.insertCrossingAdj.run(streetIDA, b, nameB, id, cluster.lat, cluster.lon, cluster.nodes)
						statements.insertCrossingAdj.run(streetIDB, a, nameA, id, cluster.lat, cluster.lon, cluster.nodes)
					}
				}

				const placeIDs = useEdgeWOFIDs
					? [...cluster.wofIDs].toSorted((left, right) => left - right)
					: placesAt(cluster.lat, cluster.lon)
							.map((place) => place.id)
							.toSorted((left, right) => left - right)

				for (const placeID of placeIDs) {
					statements.insertCrossingPlace.run(id, placeID)

					counts.crossingPlaceRows++
				}

				if (id % 100_000 === 0) {
					statements.exec("COMMIT")
					statements.exec("BEGIN")
				}
			}
		}

		pairs.clear()
	}
}

async function readEdgeBatch(
	edgeBatch: AsyncIterable<StreetNetworkEdge>,
	counts: StreetTableCounts,
	useEdgeWOFIDs: boolean
): Promise<{ links: Link[]; nodes: NodeRecord[] }> {
	const nodeIDBuckets = Array.from({ length: MAP_BUCKETS }, () => new Map<string, number>())
	const nodes: NodeRecord[] = []
	const interned = new Map<string, string>()

	// A substring from the parser can hold its whole source chunk in memory.
	// A fresh copy of each distinct string releases the chunk, and one copy serves every row that repeats it.
	const intern = (text: string): string => {
		const held = interned.get(text)

		if (typeof held === "string") return held

		const copy = Buffer.from(text).toString()

		interned.set(copy, copy)

		return copy
	}

	const nodeAt = (
		reference: string,
		position: { lat: number; lon: number },
		exact: boolean,
		key: string,
		edgeWOFIDs: readonly number[]
	) => {
		const bucket = nodeIDBuckets[bucketIndex(reference)]!
		let id = bucket.get(reference)

		if (typeof id !== "number") {
			id = nodes.length
			bucket.set(Buffer.from(reference).toString(), id)
			nodes.push({ lat: position.lat, lon: position.lon, exact, keys: [], wofIDs: [] })
		} else if (exact && !nodes[id]!.exact) {
			// Replace an interpolated interior-node position with the exact coordinate
			// when a side street starts or ends at the same node.
			nodes[id]!.lat = position.lat
			nodes[id]!.lon = position.lon
			nodes[id]!.exact = true
		}

		const record = nodes[id]!

		if (!record.keys.includes(key)) {
			record.keys.push(key)
		}

		if (useEdgeWOFIDs && edgeWOFIDs.length) {
			for (const wofID of edgeWOFIDs) {
				if (!record.wofIDs.includes(wofID)) {
					record.wofIDs.push(wofID)
				}
			}
		}

		return id
	}

	const links: Link[] = []

	for await (const edge of edgeBatch) {
		const key = intern(String(normalizeStreetForKey(edge.name)))

		if (!key) {
			counts.skippedEdges++

			continue
		}

		counts.edges++

		const edgeWOFIDs = edge.wofIDs ?? []
		const linkNodes: number[] = []

		if (edge.startNode) {
			linkNodes.push(nodeAt(edge.startNode, edge.start, true, key, edgeWOFIDs))
		}

		const interior = edge.interiorNodes

		if (interior?.length) {
			const divisor = interior.length + 1

			for (let index = 0; index < interior.length; index++) {
				const entry = interior[index]!
				const reference = typeof entry === "string" ? entry : entry.id
				const fraction = typeof entry === "string" ? (index + 1) / divisor : entry.fraction
				const position = interpolateAlongWay(edge.start, edge.middle, edge.end, fraction)

				linkNodes.push(nodeAt(reference, position, false, key, edgeWOFIDs))
			}
		}

		if (edge.endNode) {
			linkNodes.push(nodeAt(edge.endNode, edge.end, true, key, edgeWOFIDs))
		}

		links.push({
			key,
			alternateKey: edge.alternateName ? intern(String(normalizeStreetForKey(edge.alternateName))) || null : null,
			name: intern(edge.name),
			lat: edge.middle.lat,
			lon: edge.middle.lon,
			meters: edge.meters,
			nodes: linkNodes,
			wofIDs: edgeWOFIDs,
		})
	}

	for (const bucket of nodeIDBuckets) {
		bucket.clear()
	}

	interned.clear()

	return { links, nodes }
}

/**
 * Builds the sealed street table and reports what it read.
 *
 * When {@link BuildStreetTableOptions.edgeBatches} is supplied, each partition is read,
 * merged, flushed into SQLite, and released before the next partition begins
 * so peak JS heap stays bounded to one partition.
 */
export async function buildStreetTable(options: BuildStreetTableOptions): Promise<StreetTableCounts> {
	if (!options.edges && !options.edgeBatches) {
		throw new Error("buildStreetTable: pass either edges or edgeBatches")
	}

	const counts: StreetTableCounts = {
		stage: "places",
		places: 0,
		placesWithBoundary: 0,
		edges: 0,
		skippedEdges: 0,
		streets: 0,
		streetsWithoutPlace: 0,
		streetPlaceRows: 0,
		crossingNodes: 0,
		crossings: 0,
		crossingPlaceRows: 0,
		coverageCells: 0,
	}

	const report = () => options.onProgress?.(counts)
	const timer = setInterval(report, PROGRESS_INTERVAL_MS)

	try {
		const useEdgeWOFIDs = Boolean(options.useEdgeWOFIDs)

		const placeGrid = useEdgeWOFIDs
			? null
			: (options.placeGrid ??
				readPlaceGrid({
					candidatePath: options.candidatePath ?? wofDatabasePath("candidate.db"),
					boundariesPath: options.boundariesPath,
					countries: options.countries,
				}))

		if (placeGrid) {
			counts.places = placeGrid.places
			counts.placesWithBoundary = placeGrid.placesWithBoundary
		}

		const placesAt = (lat: number, lon: number) => (placeGrid ? placeGrid.assign(lat, lon).places : [])

		report()

		const batches: AsyncIterable<AsyncIterable<StreetNetworkEdge>> | Iterable<AsyncIterable<StreetNetworkEdge>> =
			options.edgeBatches ?? [options.edges!]

		const coverage = new Map<number, number>()

		return await buildSealedArtifact<StreetLayerDatabase, StreetTableCounts, StreetTableCounts>({
			out: String(options.out),
			createTables: async (db) => {
				db.exec("PRAGMA page_size = 8192")
				db.exec(STREET_TABLE_DDL)
				db.exec(STREET_STAGE_DDL)

				if (options.manifest) {
					await createLayerManifestTable(db)
					await createLayerCoverageTable(db)
				}
			},
			ingest: async (db) => {
				db.exec(`PRAGMA cache_size = ${SQLITE_CACHE_KIB}`)

				const statements: StreetStatements = {
					exec: (sql: string) => db.exec(sql),
					insertStreet: db.prepare("INSERT INTO street VALUES (?, ?, ?, ?, ?, ?)"),
					insertName: db.prepare("INSERT INTO street_name_stage VALUES (?, ?, ?, ?, ?, ?)"),
					insertPlace: db.prepare("INSERT INTO street_place_stage VALUES (?, ?, ?, ?, ?)"),
					insertCrossing: db.prepare("INSERT INTO street_crossing_stage VALUES (?, ?, ?, ?, ?, ?)"),
					insertCrossingPlace: db.prepare("INSERT OR IGNORE INTO street_crossing_place VALUES (?, ?)"),
					insertCrossingAdj: db.prepare("INSERT INTO street_crossing_adj_stage VALUES (?, ?, ?, ?, ?, ?, ?)"),
					insertH3Prefix: db.prepare("INSERT INTO street_h3_prefix_stage VALUES (?, ?, ?, ?, ?, ?, ?)"),
				}

				const recordCoverage = Boolean(options.manifest)

				for await (const edgeBatch of batches) {
					counts.stage = "read"

					const { links, nodes } = await readEdgeBatch(edgeBatch, counts, useEdgeWOFIDs)

					if (!links.length) {
						nodes.length = 0

						continue
					}

					counts.stage = "merge"
					report()

					db.exec("BEGIN")
					counts.stage = "streets"

					const streets = mergeStreets(links)
					links.length = 0

					flushMergedStreets(streets, nodes, statements, counts, coverage, recordCoverage, useEdgeWOFIDs, placesAt)
					streets.length = 0

					counts.stage = "crossings"
					report()

					flushCrossings(nodes, statements, counts, useEdgeWOFIDs, placesAt)
					nodes.length = 0

					db.exec("COMMIT")
				}

				return counts
			},
			finish: async (db, streamed) => {
				db.exec(`PRAGMA cache_size = ${SQLITE_CACHE_KIB}`)

				db.exec(
					"INSERT INTO street_name SELECT name_key, street_id, min_lat, max_lat, min_lon, max_lon FROM street_name_stage ORDER BY name_key, street_id"
				)

				db.exec("DROP TABLE street_name_stage")

				db.exec(
					"INSERT OR IGNORE INTO street_place SELECT name_key, place_id, street_id, latitude, longitude FROM street_place_stage ORDER BY name_key, place_id, street_id"
				)

				db.exec(
					"INSERT OR IGNORE INTO street_place_prefix SELECT p.place_id, p.name_key, p.street_id, s.name, p.latitude, p.longitude, s.meters FROM street_place_stage p JOIN street s ON s.id = p.street_id ORDER BY p.place_id, p.name_key, p.street_id"
				)

				db.exec("DROP TABLE street_place_stage")

				db.exec(
					"INSERT INTO street_crossing SELECT a_key, b_key, id, latitude, longitude, nodes FROM street_crossing_stage ORDER BY a_key, b_key, id"
				)

				db.exec("DROP TABLE street_crossing_stage")

				db.exec(
					"INSERT OR IGNORE INTO street_crossing_adj SELECT street_id, other_key, other_name, crossing_id, latitude, longitude, nodes FROM street_crossing_adj_stage ORDER BY street_id, other_key, crossing_id"
				)

				db.exec("DROP TABLE street_crossing_adj_stage")

				db.exec(
					"INSERT OR IGNORE INTO street_h3_prefix SELECT h3_res5, name_key, street_id, name, latitude, longitude, meters FROM street_h3_prefix_stage ORDER BY h3_res5, name_key, street_id"
				)

				db.exec("DROP TABLE street_h3_prefix_stage")
				db.exec("ANALYZE")

				if (options.manifest) {
					await writeLayerManifest(db, options.manifest)

					const cells = sourcePresentCoverageCells(coverage)

					await writeLayerCoverage(db, cells)

					streamed.coverageCells = cells.length
				}

				streamed.stage = "done"
				report()

				return streamed
			},
		})
	} finally {
		clearInterval(timer)
	}
}
