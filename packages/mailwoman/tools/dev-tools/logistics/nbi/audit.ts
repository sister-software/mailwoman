// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Conflation audit comparing FHWA bridge clearances and weight postings against OSM highways.
 *
 * Vertical clearance agreement (`<= 0.15 m`) is graded separately from load-posting tag presence
 * (`OPEN_CLOSED_POSTED_041 === "P"`), because NBI ratings do not represent posted sign tonnage.
 */

import type { OSMHighwayWay } from "@mailwoman/osm/sdk/extract/highway"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import type { BridgeClearanceRecord } from "#tools/dev-tools/logistics/nbi/parser"

const CELL_DEG = 0.0025
const DENSIFY_KM = 0.025
const LOW_CLEARANCE_13_6_M = 4.115
const MID_CLEARANCE_14_0_M = 4.267
const MIN_ROAD_TOKEN_LEN = 4

const NON_VEHICULAR_HIGHWAYS = new Set([
	"footway",
	"path",
	"cycleway",
	"steps",
	"bridleway",
	"pedestrian",
	"corridor",
	"elevator",
	"proposed",
	"construction",
	"abandoned",
	"razed",
])

/**
 * Vertical-clearance audit verdict for one bridge record.
 */
export const ClearanceAuditBucket = {
	OSMTaggedAgree: "osm_tagged_agree",
	OSMTaggedConflict: "osm_tagged_conflict",
	OSMMissingRestriction: "osm_missing_restriction",
	UnmatchedGeometry: "unmatched_geometry",
	UnrestrictedOrNA: "unrestricted_or_na",
} as const

export type ClearanceAuditBucket = (typeof ClearanceAuditBucket)[keyof typeof ClearanceAuditBucket]

/**
 * Weight-posting tag-presence verdict for a bridge with `isWeightPosted === true`.
 */
export const WeightPostingAuditBucket = {
	OSMMaxweightPresent: "osm_maxweight_present",
	OSMMaxweightMissing: "osm_maxweight_missing",
	UnmatchedGeometry: "unmatched_geometry",
	NotPosted: "not_posted",
} as const

export type WeightPostingAuditBucket = (typeof WeightPostingAuditBucket)[keyof typeof WeightPostingAuditBucket]

/**
 * Clearance band bucket in US freight units (`< 13'6"`, `13'6"-14'0"`, `>= 14'0"`).
 */
export const ClearanceBand = {
	Under13Ft6In: "under_13ft_6in",
	Between13Ft6InAnd14Ft: "13ft_6in_to_14ft",
	AtLeast14Ft: "at_least_14ft",
	None: "none",
} as const

export type ClearanceBand = (typeof ClearanceBand)[keyof typeof ClearanceBand]

/**
 * One bridge crossing audit outcome for reporting and manual spot checks.
 */
export interface BridgeAuditRow {
	stateCode: string
	stateAbbr: string | null
	structureNumber: string
	facilityCarried: string | null
	featuresIntersected: string | null
	functionalClassLabel: string
	latitude: number
	longitude: number
	clearanceKind: string
	nbiClearanceMeters: number | null
	clearanceBand: ClearanceBand
	clearanceBucket: ClearanceAuditBucket
	isWeightPosted: boolean
	weightPostingBucket: WeightPostingAuditBucket
	matchedOSMID: string | null
	matchedOSMHighway: string | null
	matchedOSMName: string | null
	matchedOSMRef: string | null
	matchedOSMMaxheightRaw: string | null
	matchedOSMMaxheightMeters: number | null
	matchedOSMMaxweightRaw: string | null
	matchedDistanceMeters: number | null
	roadTokenMatch: boolean
	nearbyWaysEvaluated: number
}

export interface ClearanceCounts {
	total: number
	restrictedDenominator: number
	osm_tagged_agree: number
	osm_tagged_conflict: number
	osm_missing_restriction: number
	unmatched_geometry: number
	unrestricted_or_na: number
}

export interface WeightPostingCounts {
	postedDenominator: number
	osm_maxweight_present: number
	osm_maxweight_missing: number
	unmatched_geometry: number
}

/**
 * Complete structured audit summary for one or more US states.
 */
export interface NBIAuditReport {
	generatedAt: string
	sourceVintage: string
	maxDistanceMeters: number
	clearanceToleranceMeters: number
	totalBridges: number
	totalOSMWaysIndexed: number
	clearance: ClearanceCounts
	weightPosting: WeightPostingCounts
	byState: Record<string, { clearance: ClearanceCounts; weightPosting: WeightPostingCounts }>
	byFunctionalClass: Record<string, { clearance: ClearanceCounts; weightPosting: WeightPostingCounts }>
	byClearanceBand: Record<string, ClearanceCounts>
	spotCheckSample: BridgeAuditRow[]
}

export interface AuditBridgesOptions {
	/**
	 * Maximum bridge-to-way snapping distance in meters.
	 *
	 * @defaultValue 50
	 */
	maxDistanceMeters?: number
	/**
	 * Agreement tolerance between NBI vertical clearance and OSM `maxheight`, in meters.
	 *
	 * @defaultValue 0.15
	 */
	clearanceToleranceMeters?: number
	/**
	 * Number of stratified spot-check crossings to select.
	 *
	 * @defaultValue 25
	 */
	spotCheckCount?: number
	sourceVintage?: string
	generatedAt?: string
}

interface IndexedWay {
	way: OSMHighwayWay
	tokens: Set<string>
}

/**
 * Normalizes highway names and route numbers into comparable alphanumeric tokens (`I-5` -> `i5`).
 */
export function extractRoadTokens(text: string | null | undefined): Set<string> {
	const tokens = new Set<string>()

	if (!text) return tokens

	const cleaned = text.toLowerCase().replaceAll(/[^a-z0-9\s-]/g, " ")

	for (const match of cleaned.matchAll(/\b(?:i|us|or|pa|wa|ca|sr|sh|cr|hwy|rte)[-\s]?(\d+[a-z]?)\b/g)) {
		tokens.add(match[0].replaceAll(/[-\s]/g, ""))

		if (match[1]) {
			tokens.add(match[1])
		}
	}

	for (const word of cleaned.split(/[\s-]+/)) {
		if (
			word.length >= MIN_ROAD_TOKEN_LEN &&
			!/^(?:road|street|avenue|blvd|lane|drive|bridge|creek|river|over|north|south|east|west)$/.test(word)
		) {
			tokens.add(word)
		}
	}

	return tokens
}

function shareToken(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
	for (const token of a) {
		if (b.has(token)) return true
	}

	return false
}

/**
 * Classifies a finite vertical clearance in meters into US freight clearance bands.
 */
export function classifyClearanceBand(meters: number | null): ClearanceBand {
	if (meters == null) return ClearanceBand.None

	if (meters < LOW_CLEARANCE_13_6_M) return ClearanceBand.Under13Ft6In

	if (meters < MID_CLEARANCE_14_0_M) return ClearanceBand.Between13Ft6InAnd14Ft

	return ClearanceBand.AtLeast14Ft
}

/**
 * Computes minimum distance in meters from `(lat, lon)` to a LineString's densified vertices/segments.
 */
function minDistanceToWayMeters(lat: number, lon: number, coords: ReadonlyArray<readonly [number, number]>): number {
	let bestMeters = Number.POSITIVE_INFINITY
	const cosLat = Math.cos((lat * Math.PI) / 180)

	for (let i = 0; i < coords.length - 1; i++) {
		const [lon1, lat1] = coords[i]!
		const [lon2, lat2] = coords[i + 1]!

		// Local equirectangular projection for fast segment projection within < 500 m.
		const dx = (lon2 - lon1) * cosLat
		const dy = lat2 - lat1
		const lenSq = dx * dx + dy * dy
		let t = 0

		if (lenSq > 0) {
			const px = (lon - lon1) * cosLat
			const py = lat - lat1
			t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq))
		}

		const projLon = lon1 + (lon2 - lon1) * t
		const projLat = lat1 + (lat2 - lat1) * t
		const distMeters = haversine(lat, lon, projLat, projLon) * 1000

		if (distMeters < bestMeters) {
			bestMeters = distMeters
		}
	}

	return bestMeters
}

/**
 * Grid-indexed spatial lookup over drivable OSM highway ways.
 */
export class OSMHighwaySpatialIndex {
	readonly #grid = new Map<string, IndexedWay[]>()
	#wayCount = 0

	get wayCount(): number {
		return this.#wayCount
	}

	#cellKey(cx: number, cy: number): string {
		return `${cx}:${cy}`
	}

	add(way: OSMHighwayWay): void {
		if (NON_VEHICULAR_HIGHWAYS.has(way.highway)) return

		const tokens = extractRoadTokens(
			[way.name, way.ref].filter((part): part is string => part != null && Boolean(part.length)).join(" ")
		)

		const entry: IndexedWay = { way, tokens }
		const seenCells = new Set<string>()

		for (let i = 0; i < way.coordinates.length; i++) {
			const [lon, lat] = way.coordinates[i]!

			const addPoint = (pLon: number, pLat: number) => {
				const key = this.#cellKey(Math.floor(pLon / CELL_DEG), Math.floor(pLat / CELL_DEG))

				if (seenCells.has(key)) return

				seenCells.add(key)
				let bucket = this.#grid.get(key)

				if (!bucket) {
					bucket = []
					this.#grid.set(key, bucket)
				}

				bucket.push(entry)
			}

			addPoint(lon, lat)

			if (i + 1 < way.coordinates.length) {
				const [lon2, lat2] = way.coordinates[i + 1]!
				const km = haversine(lat, lon, lat2, lon2)
				const steps = Math.floor(km / DENSIFY_KM)

				for (let s = 1; s < steps; s++) {
					const t = s / steps
					addPoint(lon + (lon2 - lon) * t, lat + (lat2 - lat) * t)
				}
			}
		}

		this.#wayCount++
	}

	nearby(lat: number, lon: number, maxDistanceMeters: number): Array<{ entry: IndexedWay; distanceMeters: number }> {
		const cx = Math.floor(lon / CELL_DEG)
		const cy = Math.floor(lat / CELL_DEG)
		const seenWays = new Set<IndexedWay>()
		const hits: Array<{ entry: IndexedWay; distanceMeters: number }> = []

		for (let dx = -1; dx <= 1; dx++) {
			for (let dy = -1; dy <= 1; dy++) {
				const bucket = this.#grid.get(this.#cellKey(cx + dx, cy + dy))

				if (!bucket) continue

				for (const entry of bucket) {
					if (seenWays.has(entry)) continue

					seenWays.add(entry)
					const distanceMeters = minDistanceToWayMeters(lat, lon, entry.way.coordinates)

					if (distanceMeters <= maxDistanceMeters) {
						hits.push({ entry, distanceMeters })
					}
				}
			}
		}

		return hits
	}
}

function emptyClearanceCounts(): ClearanceCounts {
	return {
		total: 0,
		restrictedDenominator: 0,
		osm_tagged_agree: 0,
		osm_tagged_conflict: 0,
		osm_missing_restriction: 0,
		unmatched_geometry: 0,
		unrestricted_or_na: 0,
	}
}

function emptyWeightCounts(): WeightPostingCounts {
	return {
		postedDenominator: 0,
		osm_maxweight_present: 0,
		osm_maxweight_missing: 0,
		unmatched_geometry: 0,
	}
}

function recordClearance(counts: ClearanceCounts, bucket: ClearanceAuditBucket): void {
	counts.total++

	counts[bucket]++

	if (bucket !== ClearanceAuditBucket.UnrestrictedOrNA) {
		counts.restrictedDenominator++
	}
}

function recordWeight(counts: WeightPostingCounts, bucket: WeightPostingAuditBucket): void {
	if (bucket === WeightPostingAuditBucket.NotPosted) return

	counts.postedDenominator++

	counts[bucket]++
}

function effectiveOSMHeight(way: OSMHighwayWay): number | null {
	return way.maxheightMeters ?? way.maxheightPhysicalMeters
}

/**
 * Selects a deterministic stratified sample of crossings across buckets for manual spot checking.
 */
export function selectSpotCheckSample(rows: readonly BridgeAuditRow[], targetCount: number): BridgeAuditRow[] {
	const strata: BridgeAuditRow[][] = [
		rows.filter((r) => r.clearanceBucket === ClearanceAuditBucket.OSMTaggedAgree),
		rows.filter((r) => r.clearanceBucket === ClearanceAuditBucket.OSMTaggedConflict),
		rows.filter(
			(r) =>
				r.clearanceBucket === ClearanceAuditBucket.OSMMissingRestriction &&
				r.clearanceBand === ClearanceBand.Under13Ft6In
		),
		rows.filter(
			(r) =>
				r.clearanceBucket === ClearanceAuditBucket.OSMMissingRestriction &&
				r.clearanceBand !== ClearanceBand.Under13Ft6In
		),
		rows.filter((r) => r.weightPostingBucket === WeightPostingAuditBucket.OSMMaxweightPresent),
		rows.filter((r) => r.weightPostingBucket === WeightPostingAuditBucket.OSMMaxweightMissing),
		rows.filter(
			(r) =>
				r.clearanceBucket === ClearanceAuditBucket.UnmatchedGeometry ||
				r.weightPostingBucket === WeightPostingAuditBucket.UnmatchedGeometry
		),
	]

	const picked: BridgeAuditRow[] = []
	const seen = new Set<string>()
	const quotaPerStratum = Math.max(2, Math.ceil(targetCount / strata.length))

	for (const group of strata) {
		const sorted = group.toSorted((a, b) =>
			`${a.stateCode}:${a.structureNumber}`.localeCompare(`${b.stateCode}:${b.structureNumber}`)
		)

		const step = Math.max(1, Math.floor(sorted.length / quotaPerStratum))

		for (let i = 0; i < sorted.length && picked.length < targetCount; i += step) {
			const row = sorted[i]!
			const key = `${row.stateCode}:${row.structureNumber}`

			if (seen.has(key)) continue

			seen.add(key)
			picked.push(row)

			if (picked.filter((p) => group.includes(p)).length >= quotaPerStratum) break
		}
	}

	if (picked.length < targetCount) {
		const remaining = rows
			.filter((r) => !seen.has(`${r.stateCode}:${r.structureNumber}`))
			.toSorted((a, b) => `${a.stateCode}:${a.structureNumber}`.localeCompare(`${b.stateCode}:${b.structureNumber}`))

		const step = Math.max(1, Math.floor(remaining.length / Math.max(1, targetCount - picked.length)))

		for (let i = 0; i < remaining.length && picked.length < targetCount; i += step) {
			picked.push(remaining[i]!)
		}
	}

	return picked.slice(0, targetCount)
}

/**
 * Audits normalized FHWA bridge records against an indexed set of OSM highway ways.
 */
export function auditBridgesAgainstOSM(
	bridges: readonly BridgeClearanceRecord[],
	ways: readonly OSMHighwayWay[] | OSMHighwaySpatialIndex,
	options: AuditBridgesOptions = {}
): { report: NBIAuditReport; rows: BridgeAuditRow[] } {
	const maxDistanceMeters = options.maxDistanceMeters ?? 50
	const clearanceToleranceMeters = options.clearanceToleranceMeters ?? 0.15
	const spotCheckCount = options.spotCheckCount ?? 25

	let index: OSMHighwaySpatialIndex

	if (ways instanceof OSMHighwaySpatialIndex) {
		index = ways
	} else {
		index = new OSMHighwaySpatialIndex()

		for (const way of ways) {
			index.add(way)
		}
	}

	const clearance = emptyClearanceCounts()
	const weightPosting = emptyWeightCounts()
	const byState: Record<string, { clearance: ClearanceCounts; weightPosting: WeightPostingCounts }> = {}
	const byFunctionalClass: Record<string, { clearance: ClearanceCounts; weightPosting: WeightPostingCounts }> = {}
	const byClearanceBand: Record<string, ClearanceCounts> = {}
	const rows: BridgeAuditRow[] = []

	for (const bridge of bridges) {
		const band = classifyClearanceBand(bridge.effectiveMinClearanceMeters)
		const needsCheck = bridge.effectiveMinClearanceMeters != null || bridge.isWeightPosted
		const nearby = needsCheck ? index.nearby(bridge.latitude, bridge.longitude, maxDistanceMeters) : []

		const bridgeTokens = extractRoadTokens(
			[bridge.facilityCarried, bridge.featuresIntersected, bridge.routeNumber]
				.filter((part): part is string => part != null && Boolean(part.length))
				.join(" ")
		)

		const scored = nearby
			.map((hit) => {
				const tokenHit = shareToken(bridgeTokens, hit.entry.tokens)
				const heightMeters = effectiveOSMHeight(hit.entry.way)
				const hasHeight = heightMeters != null
				const hasWeight = hit.entry.way.hasWeightRestriction

				// Prefer matching tagged ways within radius, then road-name/route-ref match, then closest distance.
				const score =
					(tokenHit ? 100 : 0) +
					(bridge.effectiveMinClearanceMeters != null && hasHeight ? 40 : 0) +
					(bridge.isWeightPosted && hasWeight ? 40 : 0) -
					hit.distanceMeters

				return { ...hit, tokenHit, heightMeters, score }
			})
			.toSorted((a, b) => b.score - a.score)

		let clearanceBucket: ClearanceAuditBucket = ClearanceAuditBucket.UnrestrictedOrNA
		let clearanceMatch = scored[0] ?? null

		if (bridge.effectiveMinClearanceMeters != null) {
			if (!scored.length) {
				clearanceBucket = ClearanceAuditBucket.UnmatchedGeometry
			} else {
				// Any matched way within maxDistanceMeters that holds a numeric maxheight governs clearance grading.
				const taggedWays = scored.filter((s) => s.heightMeters != null)

				if (!taggedWays.length) {
					clearanceBucket = ClearanceAuditBucket.OSMMissingRestriction
				} else {
					const agreeing = taggedWays.find(
						(s) => Math.abs(s.heightMeters! - bridge.effectiveMinClearanceMeters!) <= clearanceToleranceMeters
					)

					if (agreeing) {
						clearanceBucket = ClearanceAuditBucket.OSMTaggedAgree
						clearanceMatch = agreeing
					} else {
						clearanceBucket = ClearanceAuditBucket.OSMTaggedConflict
						clearanceMatch = taggedWays[0]!
					}
				}
			}
		}

		let weightPostingBucket: WeightPostingAuditBucket = WeightPostingAuditBucket.NotPosted

		if (bridge.isWeightPosted) {
			if (!scored.length) {
				weightPostingBucket = WeightPostingAuditBucket.UnmatchedGeometry
			} else {
				const weightHit = scored.find((s) => s.entry.way.hasWeightRestriction)

				if (weightHit) {
					weightPostingBucket = WeightPostingAuditBucket.OSMMaxweightPresent

					if (bridge.effectiveMinClearanceMeters == null) {
						clearanceMatch = weightHit
					}
				} else {
					weightPostingBucket = WeightPostingAuditBucket.OSMMaxweightMissing
				}
			}
		}

		const stateKey = bridge.stateAbbr ?? bridge.stateCode

		const stateBucket = (byState[stateKey] ??= {
			clearance: emptyClearanceCounts(),
			weightPosting: emptyWeightCounts(),
		})

		const classBucket = (byFunctionalClass[bridge.functionalClassLabel] ??= {
			clearance: emptyClearanceCounts(),
			weightPosting: emptyWeightCounts(),
		})

		const bandBucket = (byClearanceBand[band] ??= emptyClearanceCounts())

		recordClearance(clearance, clearanceBucket)
		recordClearance(stateBucket.clearance, clearanceBucket)
		recordClearance(classBucket.clearance, clearanceBucket)
		recordClearance(bandBucket, clearanceBucket)

		recordWeight(weightPosting, weightPostingBucket)
		recordWeight(stateBucket.weightPosting, weightPostingBucket)
		recordWeight(classBucket.weightPosting, weightPostingBucket)

		if (needsCheck) {
			const way = clearanceMatch?.entry.way ?? null

			rows.push({
				stateCode: bridge.stateCode,
				stateAbbr: bridge.stateAbbr,
				structureNumber: bridge.structureNumber,
				facilityCarried: bridge.facilityCarried,
				featuresIntersected: bridge.featuresIntersected,
				functionalClassLabel: bridge.functionalClassLabel,
				latitude: bridge.latitude,
				longitude: bridge.longitude,
				clearanceKind: bridge.clearanceKind,
				nbiClearanceMeters: bridge.effectiveMinClearanceMeters,
				clearanceBand: band,
				clearanceBucket,
				isWeightPosted: bridge.isWeightPosted,
				weightPostingBucket,
				matchedOSMID: way?.osmID ?? null,
				matchedOSMHighway: way?.highway ?? null,
				matchedOSMName: way?.name ?? null,
				matchedOSMRef: way?.ref ?? null,
				matchedOSMMaxheightRaw: way?.maxheightRaw ?? way?.maxheightPhysicalRaw ?? null,
				matchedOSMMaxheightMeters: way ? effectiveOSMHeight(way) : null,
				matchedOSMMaxweightRaw: way?.maxweightRaw ?? way?.maxweightHGVRaw ?? null,
				matchedDistanceMeters: clearanceMatch != null ? Math.round(clearanceMatch.distanceMeters * 10) / 10 : null,
				roadTokenMatch: clearanceMatch?.tokenHit ?? false,
				nearbyWaysEvaluated: scored.length,
			})
		}
	}

	const report: NBIAuditReport = {
		generatedAt: options.generatedAt ?? new Date().toISOString(),
		sourceVintage: options.sourceVintage ?? "unknown",
		maxDistanceMeters,
		clearanceToleranceMeters,
		totalBridges: bridges.length,
		totalOSMWaysIndexed: index.wayCount,
		clearance,
		weightPosting,
		byState,
		byFunctionalClass,
		byClearanceBand,
		spotCheckSample: selectSpotCheckSample(rows, spotCheckCount),
	}

	return { report, rows }
}

function pct(numerator: number, denominator: number): string {
	if (denominator === 0) return "0.0%"

	return `${((numerator / denominator) * 100).toFixed(1)}%`
}

/**
 * Formats an {@link NBIAuditReport} as a concise Markdown coverage table with spot checks.
 */
export function formatNBIAuditMarkdown(report: NBIAuditReport): string {
	const c = report.clearance
	const w = report.weightPosting

	const lines: string[] = [
		`# FHWA NBI vs. OpenStreetMap Clearance & Weight-Posting Audit`,
		"",
		`- Generated: \`${report.generatedAt}\` | NBI vintage: \`${report.sourceVintage}\``,
		`- Matching radius: \`${report.maxDistanceMeters} m\` | Clearance agreement tolerance: \`<= ${report.clearanceToleranceMeters} m\``,
		`- Total NBI structures evaluated: **${report.totalBridges.toLocaleString("en-US")}** | Drivable OSM ways indexed: **${report.totalOSMWaysIndexed.toLocaleString("en-US")}**`,
		"",
		`## Vertical clearance summary (restricted highway crossings denominator: ${c.restrictedDenominator})`,
		"",
		`| Bucket | Count | Share of restricted |`,
		`| :--- | ---: | ---: |`,
		`| \`osm_tagged_agree\` | ${c.osm_tagged_agree} | ${pct(c.osm_tagged_agree, c.restrictedDenominator)} |`,
		`| \`osm_tagged_conflict\` | ${c.osm_tagged_conflict} | ${pct(c.osm_tagged_conflict, c.restrictedDenominator)} |`,
		`| \`osm_missing_restriction\` | ${c.osm_missing_restriction} | ${pct(c.osm_missing_restriction, c.restrictedDenominator)} |`,
		`| \`unmatched_geometry\` | ${c.unmatched_geometry} | ${pct(c.unmatched_geometry, c.restrictedDenominator)} |`,
		`| \`unrestricted_or_na\` (excluded from denominator) | ${c.unrestricted_or_na} | — |`,
		"",
		`## Weight-posting tag-presence summary (\`OPEN_CLOSED_POSTED_041='P'\` denominator: ${w.postedDenominator})`,
		"",
		`| Bucket | Count | Share of posted |`,
		`| :--- | ---: | ---: |`,
		`| \`osm_maxweight_present\` | ${w.osm_maxweight_present} | ${pct(w.osm_maxweight_present, w.postedDenominator)} |`,
		`| \`osm_maxweight_missing\` | ${w.osm_maxweight_missing} | ${pct(w.osm_maxweight_missing, w.postedDenominator)} |`,
		`| \`unmatched_geometry\` | ${w.unmatched_geometry} | ${pct(w.unmatched_geometry, w.postedDenominator)} |`,
		"",
		`## Breakdown by clearance band`,
		"",
		`| Band | Denominator | Agree | Conflict | Missing restriction | Unmatched |`,
		`| :--- | ---: | ---: | ---: | ---: | ---: |`,
	]

	for (const band of [ClearanceBand.Under13Ft6In, ClearanceBand.Between13Ft6InAnd14Ft, ClearanceBand.AtLeast14Ft]) {
		const b = report.byClearanceBand[band] ?? emptyClearanceCounts()

		lines.push(
			`| \`${band}\` | ${b.restrictedDenominator} | ${b.osm_tagged_agree} (${pct(b.osm_tagged_agree, b.restrictedDenominator)}) | ${b.osm_tagged_conflict} | ${b.osm_missing_restriction} (${pct(b.osm_missing_restriction, b.restrictedDenominator)}) | ${b.unmatched_geometry} |`
		)
	}

	lines.push(
		"",
		`## Breakdown by functional road class`,
		"",
		`| Class | Clearance denom | Agree | Conflict | Missing | Weight posted | Maxweight present | Maxweight missing |`,
		`| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`
	)

	for (const [cls, entry] of Object.entries(report.byFunctionalClass).toSorted((a, b) => a[0].localeCompare(b[0]))) {
		const cc = entry.clearance
		const ww = entry.weightPosting

		lines.push(
			`| \`${cls}\` | ${cc.restrictedDenominator} | ${cc.osm_tagged_agree} | ${cc.osm_tagged_conflict} | ${cc.osm_missing_restriction} | ${ww.postedDenominator} | ${ww.osm_maxweight_present} | ${ww.osm_maxweight_missing} |`
		)
	}

	lines.push(
		"",
		`## Stratified spot-check sample (${report.spotCheckSample.length} crossings)`,
		"",
		`| State | Structure | Facility / Intersected | NBI (m) | Clearance verdict | Weight verdict | Matched OSM way | OSM maxheight / maxweight | Dist (m) |`,
		`| :--- | :--- | :--- | ---: | :--- | :--- | :--- | :--- | ---: |`
	)

	for (const row of report.spotCheckSample) {
		const label = `${row.facilityCarried ?? "?"} / ${row.featuresIntersected ?? "?"}`.replaceAll("|", "/")

		const osmLabel = row.matchedOSMID
			? `${row.matchedOSMID} (${row.matchedOSMHighway ?? "?"}, ${row.matchedOSMName ?? row.matchedOSMRef ?? "unnamed"})`.replaceAll(
					"|",
					"/"
				)
			: "none"

		const tags = `${row.matchedOSMMaxheightRaw ?? "—"} / ${row.matchedOSMMaxweightRaw ?? "—"}`.replaceAll("|", "/")

		lines.push(
			`| ${row.stateAbbr ?? row.stateCode} | \`${row.structureNumber}\` | ${label} | ${row.nbiClearanceMeters ?? "—"} | \`${row.clearanceBucket}\` | \`${row.weightPostingBucket}\` | ${osmLabel} | ${tags} | ${row.matchedDistanceMeters ?? "—"} |`
		)
	}

	return `${lines.join("\n")}\n`
}
