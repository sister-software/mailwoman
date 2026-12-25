// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Commercial logistics access-point snapping diagnostic comparing bare centroid snapping against
 * hint-assisted snapping (`RoutableAccessHint` + Valhalla/GraphHopper-style search filters).
 */

import {
	AccessPointKind,
	deriveRoutableAccessHint,
	type RoutableAccessHint,
	toGraphHopperHint,
	toOSRMHint,
	toValhallaLocation,
} from "@mailwoman/core/geocode/access-hint"
import type { OSMHighwayWay } from "@mailwoman/osm/sdk/extract/highway"

import { extractRoadTokens, OSMHighwaySpatialIndex } from "#tools/dev-tools/logistics/nbi/audit"

const DEFAULT_SNAP_RADIUS_M = 250
const DEFAULT_HINT_STREET_BONUS_M = 180
const SERVICE_OR_ALLEY_PENALTY_M = 90
const OVERPASS_OR_RAMP_PENALTY_M = 200

const LIMITED_ACCESS_OR_RAMP = new Set(["motorway", "motorway_link", "trunk_link"])
const SERVICE_OR_TRACK = new Set(["service", "track", "living_street"])

/**
 * One non-ODbL ground-truth commercial logistics site in the committed access-point gauntlet.
 */
export interface AccessGauntletCase {
	id: string
	facilityKind: "rail_ramp" | "marine_roro" | "air_cargo" | "warehouse"
	terminal: string
	port: string | null
	mailingAddress: string
	accessRoad: string
	city: string
	state: string
	postcode: string | null
	latitude: number
	longitude: number
	provenance: string
	license: "LicenseRef-USGov-Public-Domain"
}

/**
 * Classification of one snapping attempt against a road network.
 */
export const SnappingVerdict = {
	OK: "ok",
	WrongStreetOrAlley: "wrong_street_or_alley",
	OverpassOrLimitedAccessLock: "overpass_or_limited_access_lock",
	WrongCarriageway: "wrong_carriageway",
	PassengerVsTruckEntrance: "passenger_vs_truck_entrance",
	Unmatched: "unmatched",
} as const

export type SnappingVerdict = (typeof SnappingVerdict)[keyof typeof SnappingVerdict]

export interface SnapEvaluation {
	matchedOSMID: string | null
	matchedHighway: string | null
	matchedName: string | null
	matchedRef: string | null
	distanceMeters: number | null
	verdict: SnappingVerdict
}

export interface AccessGauntletRowResult {
	case: AccessGauntletCase
	hint: RoutableAccessHint
	baseline: SnapEvaluation
	hintAssisted: SnapEvaluation
	improved: boolean
	regressed: boolean
}

export interface SnappingVerdictCounts {
	total: number
	ok: number
	wrong_street_or_alley: number
	overpass_or_limited_access_lock: number
	wrong_carriageway: number
	passenger_vs_truck_entrance: number
	unmatched: number
}

/**
 * Aggregate gauntlet report comparing bare centroid snapping against hint-assisted snapping.
 */
export interface AccessGauntletReport {
	generatedAt: string
	snapRadiusMeters: number
	evaluatedCases: number
	baseline: SnappingVerdictCounts
	hintAssisted: SnappingVerdictCounts
	improvedCount: number
	regressedCount: number
	fixedExamples: AccessGauntletRowResult[]
	residualFailures: AccessGauntletRowResult[]
}

function tokensOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
	for (const token of a) {
		if (b.has(token)) return true
	}

	return false
}

function isBridgeOrTunnel(way: OSMHighwayWay): boolean {
	return (
		(way.bridge != null && way.bridge !== "no") ||
		(way.tunnel != null && way.tunnel !== "no") ||
		(way.layer != null && way.layer !== 0)
	)
}

/**
 * Classifies whether a snapped OSM highway matches the facility's expected truck access road.
 */
export function classifySnappedWay(
	way: OSMHighwayWay | null,
	accessTokens: ReadonlySet<string>,
	mailingTokens: ReadonlySet<string>
): SnappingVerdict {
	if (way == null) return SnappingVerdict.Unmatched

	const wayTokens = extractRoadTokens(
		[way.name, way.ref].filter((part): part is string => part != null && Boolean(part.length)).join(" ")
	)

	const matchesAccess = tokensOverlap(accessTokens, wayTokens)
	const matchesMailing = tokensOverlap(mailingTokens, wayTokens)

	if (LIMITED_ACCESS_OR_RAMP.has(way.highway) || (isBridgeOrTunnel(way) && !matchesAccess)) {
		return SnappingVerdict.OverpassOrLimitedAccessLock
	}

	if (matchesAccess) {
		if (way.oneway === "yes" && way.highway === "trunk") {
			return SnappingVerdict.WrongCarriageway
		}

		return SnappingVerdict.OK
	}

	if (matchesMailing && !matchesAccess) {
		return SnappingVerdict.PassengerVsTruckEntrance
	}

	return SnappingVerdict.WrongStreetOrAlley
}

function emptyCounts(): SnappingVerdictCounts {
	return {
		total: 0,
		ok: 0,
		wrong_street_or_alley: 0,
		overpass_or_limited_access_lock: 0,
		wrong_carriageway: 0,
		passenger_vs_truck_entrance: 0,
		unmatched: 0,
	}
}

/**
 * Evaluates bare coordinate snapping versus `RoutableAccessHint`-assisted snapping over OSM ways.
 */
export function evaluateAccessGauntlet(
	cases: readonly AccessGauntletCase[],
	ways: readonly OSMHighwayWay[] | OSMHighwaySpatialIndex,
	options: { snapRadiusMeters?: number; generatedAt?: string } = {}
): { report: AccessGauntletReport; results: AccessGauntletRowResult[] } {
	const snapRadiusMeters = options.snapRadiusMeters ?? DEFAULT_SNAP_RADIUS_M

	let index: OSMHighwaySpatialIndex

	if (ways instanceof OSMHighwaySpatialIndex) {
		index = ways
	} else {
		index = new OSMHighwaySpatialIndex()

		for (const way of ways) {
			index.add(way)
		}
	}

	const baselineCounts = emptyCounts()
	const hintCounts = emptyCounts()
	const results: AccessGauntletRowResult[] = []

	for (const item of cases) {
		const hint = deriveRoutableAccessHint({
			lat: item.latitude,
			lon: item.longitude,
			street: item.mailingAddress,
			accessRoad: item.accessRoad,
			provenance: item.provenance,
		})!

		// Exercise all three router serializers to ensure every gauntlet case produces valid payloads.
		const valhalla = toValhallaLocation(hint)
		toGraphHopperHint(hint)
		toOSRMHint(hint)

		const accessTokens = extractRoadTokens(item.accessRoad)
		const mailingTokens = extractRoadTokens(item.mailingAddress)
		const streetHintTokens = extractRoadTokens(valhalla.street)

		const nearby = index.nearby(item.latitude, item.longitude, snapRadiusMeters)

		// Arm 1: baseline bare coordinate snapping (nearest drivable way, ignoring filters and street hint).
		const baselineHit = nearby.toSorted((a, b) => a.distanceMeters - b.distanceMeters)[0] ?? null
		const baselineVerdict = classifySnappedWay(baselineHit?.entry.way ?? null, accessTokens, mailingTokens)

		const baseline: SnapEvaluation = {
			matchedOSMID: baselineHit?.entry.way.osmID ?? null,
			matchedHighway: baselineHit?.entry.way.highway ?? null,
			matchedName: baselineHit?.entry.way.name ?? null,
			matchedRef: baselineHit?.entry.way.ref ?? null,
			distanceMeters: baselineHit != null ? Math.round(baselineHit.distanceMeters * 10) / 10 : null,
			verdict: baselineVerdict,
		}

		// Arm 2: hint-assisted snapping applying Valhalla search_filter + street hint + service de-prioritization.
		const scored = nearby
			.map((hit) => {
				const way = hit.entry.way
				const matchesStreetHint = tokensOverlap(streetHintTokens, hit.entry.tokens)

				const filteredBadRoad =
					(valhalla.search_filter.exclude_bridge && way.bridge != null && way.bridge !== "no") ||
					(valhalla.search_filter.exclude_tunnel && way.tunnel != null && way.tunnel !== "no") ||
					(valhalla.search_filter.exclude_ramp && LIMITED_ACCESS_OR_RAMP.has(way.highway))

				const effectiveCost =
					hit.distanceMeters -
					(matchesStreetHint ? DEFAULT_HINT_STREET_BONUS_M : 0) +
					(filteredBadRoad ? OVERPASS_OR_RAMP_PENALTY_M : 0) +
					(SERVICE_OR_TRACK.has(way.highway) && !matchesStreetHint ? SERVICE_OR_ALLEY_PENALTY_M : 0)

				return { ...hit, effectiveCost }
			})
			.toSorted((a, b) => a.effectiveCost - b.effectiveCost)

		const hintHit = scored[0] ?? null
		const hintVerdict = classifySnappedWay(hintHit?.entry.way ?? null, accessTokens, mailingTokens)

		const hintAssisted: SnapEvaluation = {
			matchedOSMID: hintHit?.entry.way.osmID ?? null,
			matchedHighway: hintHit?.entry.way.highway ?? null,
			matchedName: hintHit?.entry.way.name ?? null,
			matchedRef: hintHit?.entry.way.ref ?? null,
			distanceMeters: hintHit != null ? Math.round(hintHit.distanceMeters * 10) / 10 : null,
			verdict: hintVerdict,
		}

		const improved = baselineVerdict !== SnappingVerdict.OK && hintVerdict === SnappingVerdict.OK
		const regressed = baselineVerdict === SnappingVerdict.OK && hintVerdict !== SnappingVerdict.OK

		baselineCounts.total += 1
		baselineCounts[baselineVerdict] += 1
		hintCounts.total += 1
		hintCounts[hintVerdict] += 1

		results.push({
			case: item,
			hint: { ...hint, accessKind: AccessPointKind.Terminal },
			baseline,
			hintAssisted,
			improved,
			regressed,
		})
	}

	const report: AccessGauntletReport = {
		generatedAt: options.generatedAt ?? new Date().toISOString(),
		snapRadiusMeters,
		evaluatedCases: results.length,
		baseline: baselineCounts,
		hintAssisted: hintCounts,
		improvedCount: results.filter((r) => r.improved).length,
		regressedCount: results.filter((r) => r.regressed).length,
		fixedExamples: results.filter((r) => r.improved).slice(0, 15),
		residualFailures: results.filter((r) => r.hintAssisted.verdict !== SnappingVerdict.OK).slice(0, 15),
	}

	return { report, results }
}

function pct(n: number, d: number): string {
	return d ? `${((n / d) * 100).toFixed(1)}%` : "0.0%"
}

/**
 * Formats an {@link AccessGauntletReport} as a concise Markdown comparison table.
 */
export function formatAccessGauntletMarkdown(report: AccessGauntletReport): string {
	const b = report.baseline
	const h = report.hintAssisted

	const lines = [
		`# Commercial Logistics Access-Point Snapping Gauntlet Report`,
		"",
		`- Generated: \`${report.generatedAt}\` | Snap radius: \`${report.snapRadiusMeters} m\` | Evaluated facilities: **${report.evaluatedCases}**`,
		`- Improved (baseline fail -> hint ok): **${report.improvedCount}** | Regressed (baseline ok -> hint fail): **${report.regressedCount}**`,
		"",
		`| Verdict | Baseline (bare coordinate) | Hint-assisted (\`RoutableAccessHint\`) |`,
		`| :--- | ---: | ---: |`,
		`| \`ok\` | ${b.ok} (${pct(b.ok, b.total)}) | ${h.ok} (${pct(h.ok, h.total)}) |`,
		`| \`wrong_street_or_alley\` | ${b.wrong_street_or_alley} (${pct(b.wrong_street_or_alley, b.total)}) | ${h.wrong_street_or_alley} (${pct(h.wrong_street_or_alley, h.total)}) |`,
		`| \`overpass_or_limited_access_lock\` | ${b.overpass_or_limited_access_lock} (${pct(b.overpass_or_limited_access_lock, b.total)}) | ${h.overpass_or_limited_access_lock} (${pct(h.overpass_or_limited_access_lock, h.total)}) |`,
		`| \`passenger_vs_truck_entrance\` | ${b.passenger_vs_truck_entrance} (${pct(b.passenger_vs_truck_entrance, b.total)}) | ${h.passenger_vs_truck_entrance} (${pct(h.passenger_vs_truck_entrance, h.total)}) |`,
		`| \`wrong_carriageway\` | ${b.wrong_carriageway} (${pct(b.wrong_carriageway, b.total)}) | ${h.wrong_carriageway} (${pct(h.wrong_carriageway, h.total)}) |`,
		`| \`unmatched\` | ${b.unmatched} (${pct(b.unmatched, b.total)}) | ${h.unmatched} (${pct(h.unmatched, h.total)}) |`,
		"",
		`## Fixed examples (baseline failure -> hint-assisted ok)`,
		"",
		`| Facility | Mailing address | Expected access road | Baseline snapped | Hint snapped |`,
		`| :--- | :--- | :--- | :--- | :--- |`,
	]

	for (const r of report.fixedExamples) {
		const bDesc = `${r.baseline.verdict} (${r.baseline.matchedHighway ?? "?"}, ${r.baseline.matchedName ?? "unnamed"}, ${r.baseline.distanceMeters ?? "?"} m)`
		const hDesc = `${r.hintAssisted.verdict} (${r.hintAssisted.matchedHighway ?? "?"}, ${r.hintAssisted.matchedName ?? "unnamed"}, ${r.hintAssisted.distanceMeters ?? "?"} m)`

		lines.push(
			`| ${r.case.terminal} (${r.case.city}, ${r.case.state}) | ${r.case.mailingAddress} | ${r.case.accessRoad} | ${bDesc} | ${hDesc} |`
		)
	}

	lines.push(
		"",
		`## Residual failures`,
		"",
		`| Facility | Mailing address | Expected access road | Hint verdict | Matched highway / name |`,
		`| :--- | :--- | :--- | :--- | :--- |`
	)

	for (const r of report.residualFailures) {
		const hDesc = `${r.hintAssisted.matchedHighway ?? "none"} / ${r.hintAssisted.matchedName ?? "unnamed"} (${r.hintAssisted.distanceMeters ?? "—"} m)`

		lines.push(
			`| ${r.case.terminal} (${r.case.city}, ${r.case.state}) | ${r.case.mailingAddress} | ${r.case.accessRoad} | \`${r.hintAssisted.verdict}\` | ${hDesc} |`
		)
	}

	return `${lines.join("\n")}\n`
}
