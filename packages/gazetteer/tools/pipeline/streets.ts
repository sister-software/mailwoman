// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds the street table from a source's road network: merged streets, the places
 *   that hold them, and the crossings where two streets share a node.
 *
 *   A source supplies network edges and every step below reads only those,
 *   so one method serves every country.
 *   The build holds the network in memory, and one country's source fits.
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

import { readPlaceGrid } from "#tools/pipeline/place-grid"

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
	edges: AsyncIterable<StreetNetworkEdge>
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

const round = (value: number) => Math.round(value * POINT_DECIMALS) / POINT_DECIMALS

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
 */
function mergeStreets(links: readonly Link[]): Link[][] {
	const parents = links.map((_, index) => index)

	const find = (index: number): number => {
		let current = index

		while (parents[current] !== current) {
			parents[current] = parents[parents[current]!]!
			current = parents[current]!
		}

		return current
	}

	const seenAtNode = new Map<string, number>()

	links.forEach((link, index) => {
		for (const node of link.nodes) {
			const key = `${node}|${link.key}`
			const other = seenAtNode.get(key)

			if (typeof other === "number") {
				parents[find(index)] = find(other)
			} else {
				seenAtNode.set(key, index)
			}
		}
	})

	const streets = new Map<number, Link[]>()

	links.forEach((link, index) => {
		const root = find(index)
		const held = streets.get(root)

		if (held) {
			held.push(link)
		} else {
			streets.set(root, [link])
		}
	})

	return [...streets.values()]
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

/**
 * Builds the sealed street table and reports what it read.
 */
export async function buildStreetTable(options: BuildStreetTableOptions): Promise<StreetTableCounts> {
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
			: readPlaceGrid({
					candidatePath: options.candidatePath ?? wofDatabasePath("candidate.db"),
					boundariesPath: options.boundariesPath,
					countries: options.countries,
				})

		if (placeGrid) {
			counts.places = placeGrid.places
			counts.placesWithBoundary = placeGrid.placesWithBoundary
		}

		const placesAt = (lat: number, lon: number) => (placeGrid ? placeGrid.assign(lat, lon).places : [])

		report()

		const nodeIDs = new Map<string, number>()
		const nodes: Array<{ lat: number; lon: number; exact: boolean; keys: string[]; wofIDs: number[] }> = []
		const interned = new Map<string, string>()

		// A substring from the parser can hold its whole source chunk in memory.
		// A fresh copy of each distinct string releases the chunk, and one copy
		// serves every row that repeats it.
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
			let id = nodeIDs.get(reference)

			if (typeof id !== "number") {
				id = nodes.length
				nodeIDs.set(Buffer.from(reference).toString(), id)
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

		counts.stage = "read"

		const links: Link[] = []

		for await (const edge of options.edges) {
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

		nodeIDs.clear()
		interned.clear()
		counts.stage = "merge"
		report()

		const streets = mergeStreets(links)
		const coverage = new Map<number, number>()

		return await buildSealedArtifact<StreetLayerDatabase, StreetTableCounts, StreetTableCounts>({
			out: String(options.out),
			createTables: async (db) => {
				db.exec("PRAGMA page_size = 8192")
				db.exec(STREET_TABLE_DDL)

				if (options.manifest) {
					await createLayerManifestTable(db)
					await createLayerCoverageTable(db)
				}
			},
			ingest: async (db) => {
				const insertStreet = db.prepare("INSERT INTO street VALUES (?, ?, ?, ?, ?, ?)")
				const insertName = db.prepare("INSERT INTO street_name VALUES (?, ?, ?, ?, ?, ?)")
				const insertPlace = db.prepare("INSERT OR IGNORE INTO street_place VALUES (?, ?, ?, ?, ?)")
				const insertCrossing = db.prepare("INSERT INTO street_crossing VALUES (?, ?, ?, ?, ?, ?)")
				const insertCrossingPlace = db.prepare("INSERT OR IGNORE INTO street_crossing_place VALUES (?, ?)")

				counts.stage = "streets"
				db.exec("BEGIN")

				for (const street of streets) {
					const id = ++counts.streets
					const first = street[0]!
					const center = middleLink(street)

					const bounds: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity]

					for (const { lat, lon } of street) {
						bounds[0] = Math.min(bounds[0], lat)
						bounds[1] = Math.max(bounds[1], lat)
						bounds[2] = Math.min(bounds[2], lon)
						bounds[3] = Math.max(bounds[3], lon)
					}

					insertStreet.run(
						id,
						first.name,
						center.lat,
						center.lon,
						street.reduce((sum, { meters }) => sum + meters, 0),
						stringifyJSON(street.flatMap(({ lat, lon }) => [round(lat), round(lon)]))
					)

					if (options.manifest && Number.isFinite(center.lat) && Number.isFinite(center.lon)) {
						const cell = shortCellToInt(
							cellToParent(
								latLngToCell(center.lat, center.lon, STAGING_SPINE_H3_RESOLUTION),
								STAGING_COVERAGE_H3_RESOLUTION
							)
						)

						coverage.set(cell, (coverage.get(cell) ?? 0) + 1)
					}

					const keys = new Set(street.flatMap(({ key, alternateKey }) => (alternateKey ? [key, alternateKey] : [key])))

					for (const key of keys) {
						insertName.run(key, id, ...bounds)
					}

					const inPlace = new Map<number, Link[]>()

					for (const link of street) {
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
							insertPlace.run(key, placeID, id, point.lat, point.lon)

							counts.streetPlaceRows++
						}
					}

					if (id % 100_000 === 0) {
						db.exec("COMMIT")
						db.exec("BEGIN")
					}
				}

				counts.stage = "crossings"
				report()

				const pairs = new Map<string, number[]>()

				nodes.forEach(({ keys }, node) => {
					if (keys.length < 2) return

					counts.crossingNodes++

					const sorted = keys.toSorted()

					for (let first = 0; first < sorted.length; first++) {
						for (let second = first + 1; second < sorted.length; second++) {
							const pair = `${sorted[first]}|${sorted[second]}`
							const held = pairs.get(pair)

							if (held) {
								held.push(node)
							} else {
								pairs.set(pair, [node])
							}
						}
					}
				})

				for (const [pair, pairNodes] of pairs) {
					const [a, b] = pair.split("|") as [string, string]
					const clusters: Array<{ lat: number; lon: number; nodes: number; wofIDs: Set<number> }> = []

					for (const node of pairNodes) {
						const { lat, lon, wofIDs } = nodes[node]!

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
						} else {
							clusters.push({ lat, lon, nodes: 1, wofIDs: new Set(wofIDs) })
						}
					}

					for (const cluster of clusters) {
						const id = ++counts.crossings

						insertCrossing.run(a, b, id, cluster.lat, cluster.lon, cluster.nodes)

						const placeIDs = useEdgeWOFIDs
							? [...cluster.wofIDs]
							: placesAt(cluster.lat, cluster.lon).map((place) => place.id)

						for (const placeID of placeIDs) {
							insertCrossingPlace.run(id, placeID)

							counts.crossingPlaceRows++
						}
					}
				}

				db.exec("COMMIT")

				return counts
			},
			finish: async (db, streamed) => {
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
