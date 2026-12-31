// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ResolutionTier } from "@mailwoman/annotations/geo"
import type { PostalStandard } from "@mailwoman/codex/address/standardize"
import { decodeAsJSON, slotNodes, type AddressNode, type AddressTree } from "@mailwoman/core/decoder"
import {
	type AddressPosition,
	type AdminChoice,
	type CoordinateSource,
	type GeocodeCandidate,
	type GeocodeResult,
	isOpenStreetMapSource,
	type MatchedKey,
	resultKindForTier,
	type Rooftop,
	type SourceCorroboration,
} from "@mailwoman/core/geocode"
import {
	ADDRESS_LIFECYCLE_STATUSES,
	ADDRESS_PLACEMENTS,
	type AddressLifecycleStatus,
	type AddressPlacement,
	formatPlaceID,
	landmarkPlaceID,
	NUMBER_MATCH_KINDS,
	type NumberMatchKind,
	ScoreUnmeasuredReason,
	STREET_MATCH_KINDS,
	type StreetMatchKind,
} from "@mailwoman/core/resolver"
import type { OutcomeMembership } from "@mailwoman/core/resolver/outcome"
import { isPresent } from "@mailwoman/core/values/objects"
import type { NameMatch, TranscriptionCandidate } from "@mailwoman/evidence"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import {
	adminLadderForNodes,
	ladderWithContainedDependentLocality,
	resolvedUnitPostcodeNode,
} from "@mailwoman/resolver"
import { normalizeLocalityForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { readExtentWinner } from "@mailwoman/resolver/extent-winner"
import { OUTCOME_SET_KEY } from "@mailwoman/resolver/outcome/fetch"
import { isLatLonBounds, latLonBoundsContain } from "@mailwoman/spatial/bbox"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"

import { adminCoherenceField } from "#geocode/result/admin-coherence"
import { effectiveStreetLocalityOf, orderDuplicateLocalities } from "#geocode/result/duplicate-locality"
import { epistemicStatusFor } from "#geocode/result/epistemic-status"
import { assembleHierarchy, type HierarchySourceNode, lineageAnchorNode } from "#geocode/result/hierarchy-lineage"
import { attachStandardizedProjection } from "#geocode/result/standardized"
import { collectUnfollowedComponents } from "#geocode/result/unfollowed"
import { capitalPromotionOf, postcodeCountryScopeOf, variantAliasExemptionOf } from "#geocode/tree-reads"
import { assembleStreetName } from "#street/name-assembly"

/**
 * Ranks resolver-labeled admin nodes from finest settlement to coarsest country fallback.
 *
 * Used when the answer's coordinate came from a street, address point, or venue rather than
 * an admin centroid so a resolved locality precedes a country node regardless of tree order.
 */
function resolverNamedAdminRank(node: AddressNode): number {
	const placetype = node.sourceID?.split(":")[0] || node.tag

	switch (placetype) {
		case "locality":
		case "municipality":
			return 0
		case "localadmin":
			return 1
		case "neighbourhood":
		case "dependent_locality":
		case "borough":
		case "district":
			return 2
		case "county":
		case "subregion":
		case "macrocounty":
			return 3
		case "region":
		case "prefecture":
		case "macroregion":
			return 4
		case "postalcode":
		case "postcode":
			return 5
		case "country":
		case "dependency":
			return 6
		default:
			return 7
	}
}

/**
 * The node the resolver labeled at the answer's coordinate, else the finest
 * resolver-labeled admin node with a coordinate.
 */
function resolverNamedNode(
	allNodes: readonly AddressNode[],
	lat: number | null,
	lon: number | null
): AddressNode | null {
	const exactCoord = allNodes.find((n) => n.metadata?.["resolver_name"] && n.lat === lat && n.lon === lon)

	if (exactCoord) return exactCoord

	let best: AddressNode | null = null
	let bestRank = Number.POSITIVE_INFINITY

	for (const node of allNodes) {
		if (!node.metadata?.["resolver_name"] || node.lat == null) continue

		const rank = resolverNamedAdminRank(node)

		if (rank < bestRank) {
			best = node
			bestRank = rank
		}
	}

	return best
}

function hierarchySourceNodeOf(node: AddressNode): HierarchySourceNode {
	return {
		tag: node.tag,
		value: node.value,
		lat: node.lat ?? null,
		lon: node.lon ?? null,
		placeID: node.placeID ?? null,
		metadata: node.metadata ?? null,
	}
}

/**
 * The coordinate and provenance the street tier writes for an address-point or interpolated hit.
 */
interface RegisterRowPoint {
	lat: number
	lon: number
	source?: unknown
	release?: unknown
	source_snapshot_date?: unknown
	matched_number?: unknown
	number_match?: unknown
	matched_street?: unknown
	street_match?: unknown
}

function isAddressPlacement(value: unknown): value is AddressPlacement {
	return typeof value === "string" && (ADDRESS_PLACEMENTS as readonly string[]).includes(value)
}

function addressPositionsOf(value: unknown): AddressPosition[] | undefined {
	if (!Array.isArray(value) || !value.length) return undefined

	const positions: AddressPosition[] = []

	for (const entry of value) {
		if (!entry || typeof entry !== "object") continue

		const row = entry as Record<string, unknown>

		if (typeof row["lat"] !== "number" || typeof row["lon"] !== "number" || typeof row["source"] !== "string") {
			continue
		}

		positions.push({
			lat: row["lat"],
			lon: row["lon"],
			placement: isAddressPlacement(row["placement"]) ? row["placement"] : null,
			rawPlacement: typeof row["rawPlacement"] === "string" ? row["rawPlacement"] : null,
			source: row["source"],
			authority: typeof row["authority"] === "string" ? row["authority"] : null,
			unit: typeof row["unit"] === "string" ? row["unit"] : null,
			distanceM: typeof row["distanceM"] === "number" ? row["distanceM"] : null,
			chosen: Boolean(row["chosen"]),
		})
	}

	return positions.length ? positions : undefined
}

function isNumberMatchKind(value: unknown): value is NumberMatchKind {
	return typeof value === "string" && (NUMBER_MATCH_KINDS as readonly string[]).includes(value)
}

function isStreetMatchKind(value: unknown): value is StreetMatchKind {
	return typeof value === "string" && (STREET_MATCH_KINDS as readonly string[]).includes(value)
}

function isAddressLifecycleStatus(value: unknown): value is AddressLifecycleStatus {
	return typeof value === "string" && (ADDRESS_LIFECYCLE_STATUSES as readonly string[]).includes(value)
}

function matchedNumberKeyOf(point: RegisterRowPoint): MatchedKey | null {
	if (typeof point.matched_number !== "string" || !isNumberMatchKind(point.number_match)) return null

	return { matchedNumber: point.matched_number, numberMatch: point.number_match }
}

function matchedStreetKeyOf(point: RegisterRowPoint): MatchedKey | null {
	if (typeof point.matched_street !== "string" || !isStreetMatchKind(point.street_match)) return null

	return { matchedStreet: point.matched_street, streetMatch: point.street_match }
}

function matchedKeysOf(point: RegisterRowPoint): MatchedKey | null {
	const num = matchedNumberKeyOf(point)
	const street = matchedStreetKeyOf(point)

	if (!num && !street) return null

	return { ...num, ...street }
}

/**
 * The register row's own provenance stamp and release, or `null` when the tree has no stamp.
 *
 * The stamp is copied rather than derived, so a row is reported as its recorded source.
 * A coordinate with no recorded source is reported as unstamped rather than given a guessed source.
 */
function coordinateSourceOf(point: RegisterRowPoint): CoordinateSource | null {
	if (typeof point.source !== "string" || !point.source) return null

	const sourceSnapshotDate =
		typeof point.source_snapshot_date === "string" && point.source_snapshot_date.trim()
			? point.source_snapshot_date.trim()
			: undefined

	return {
		source: point.source,
		release: typeof point.release === "string" ? point.release : null,
		...(sourceSnapshotDate ? { source_snapshot_date: sourceSnapshotDate } : {}),
	}
}

/**
 * Half the diagonal of a resolved place's bounding box, in meters, or `null`
 * when the resolver recorded no extent for the place.
 */
function halfDiagonalM(bbox: unknown): number | null {
	if (!isLatLonBounds(bbox)) return null

	const { minLat, minLon, maxLat, maxLon } = bbox

	return Math.round((haversine(minLat, minLon, maxLat, maxLon) * 1000) / 2)
}

/**
 * Reports whether a resolved `district` sits inside a resolved `municipality`'s extent
 * or stores `contained_by_parent`, so Japanese `chō` hits answer ahead of the ward.
 */
function hasContainedDistrict(allNodes: readonly AddressNode[]): boolean {
	const municipality = allNodes.find((n) => n.tag === "municipality" && n.lat != null && n.lon != null)
	const muniBox = municipality?.metadata?.["resolver_bbox"]

	return allNodes.some(
		(n) =>
			n.tag === "district" &&
			n.lat != null &&
			n.lon != null &&
			(n.metadata?.["contained_by_parent"] === true ||
				(isLatLonBounds(muniBox) && latLonBoundsContain(muniBox, n.lat, n.lon)))
	)
}

/**
 * The admin ladder for a tree.
 *
 * Moves a `dependent_locality` inside its parent ahead of `locality` (#2804)
 * and moves a contained `district` ahead of `municipality`.
 *
 * A tree without either containment signal keeps the ladder as it stands.
 */
function adminPriorityFor(allNodes: readonly AddressNode[]): ReadonlyArray<string> {
	let ladder = adminLadderForNodes(allNodes)

	const contained = allNodes.some(
		(n) =>
			n.tag === "dependent_locality" && n.lat != null && n.lon != null && n.metadata?.["contained_by_parent"] === true
	)

	if (contained) {
		ladder = ladderWithContainedDependentLocality(ladder)
	}

	if (hasContainedDistrict(allNodes)) {
		const districtIdx = ladder.indexOf("district")
		const municipalityIdx = ladder.indexOf("municipality")

		if (districtIdx > municipalityIdx && municipalityIdx !== -1) {
			const moved = ladder.filter((rung) => rung !== "district")

			moved.splice(moved.indexOf("municipality"), 0, "district")
			ladder = moved
		}
	}

	return ladder
}

/**
 * Moves a resolved node made of words from the venue's name behind the other nodes of its tag.
 *
 * A parse can tag a word of a venue's name with the town's tag, as `Federal` in
 * `Federal Building Oxnard Post Office, Oxnard, CA`, and the result reads the first node of each tag.
 * A node moves back when the comma-separated segment holding it also holds the venue
 * and the node's value differs from every whole segment of the input.
 *
 * A node in a segment without a venue keeps its place, as `Barcelona` in `Barcelona 6001`
 * keeps its place ahead of a state that the parse tagged as a locality.
 *
 * Each node keeps a position its tag already held, so the order between tags is unchanged.
 */
function venueWordsLast(nodes: readonly AddressNode[], input: string): AddressNode[] {
	const segments = computeQueryShape(input)
		.segments.map(({ body }) => normalizeLocalityForKey(body))
		.filter(isPresent)

	const venues = nodes
		.filter((node) => node.tag === "venue")
		.map((node) => normalizeLocalityForKey(node.value))
		.filter(isPresent)

	if (!venues.length) return [...nodes]

	const isVenueWord = (node: AddressNode): boolean => {
		const key = normalizeLocalityForKey(node.value)

		if (!key || segments.includes(key)) return false

		return segments.some((body) => body.includes(key) && venues.some((venue) => body.includes(venue)))
	}

	const reordered = [...nodes]

	for (const tag of new Set(nodes.map((node) => node.tag))) {
		const positions = nodes.flatMap((node, index) => (node.tag === tag && node.lat != null ? [index] : []))

		if (positions.length < 2) continue

		const members = positions.map((index) => nodes[index]!)
		const ordered = [...members.filter((node) => !isVenueWord(node)), ...members.filter(isVenueWord)]

		positions.forEach((index, i) => {
			reordered[index] = ordered[i]!
		})
	}

	return reordered
}

/**
 * A candidate's score, or null with the reason the score is unmeasured.
 *
 * The resolver keeps an unmeasured score as a ranking key, so the reason decides before the value does.
 */
function scoreFieldsOf(value: unknown, unmeasured: unknown): Pick<GeocodeCandidate, "score" | "scoreUnmeasured"> {
	if (typeof unmeasured === "string") {
		return { score: null, scoreUnmeasured: unmeasured as ScoreUnmeasuredReason }
	}

	return typeof value === "number" && Number.isFinite(value)
		? { score: value }
		: { score: null, scoreUnmeasured: ScoreUnmeasuredReason.Unrecorded }
}

/**
 * The fields of a resolver alternative the candidate list reads.
 */
interface CandidateAlternative {
	name?: string
	placetype?: string
	lat?: number
	lon?: number
	country?: string | null
	id?: number | string
	score?: number
	scoreUnmeasured?: ScoreUnmeasuredReason | null
	matchedAlias?: true | null
	outsideScope?: true | null
	outcomes?: readonly OutcomeMembership[] | null
	match?: NameMatch | null
}

/**
 * A candidate's `outcomes` field: the set the resolver read, copied, or no field when it read none.
 */
function outcomesFieldOf(value: unknown): Pick<GeocodeCandidate, "outcomes"> {
	if (!Array.isArray(value)) return {}

	return {
		outcomes: (value as readonly OutcomeMembership[]).map((m) => ({
			outcome: m.outcome,
			contested: m.contested,
			sources: [...m.sources],
		})),
	}
}

/**
 * The most places the candidate list reports for one parsed span, its winner included.
 *
 * A default lookup retrieves 5 rows and the bare-toponym race probes 2 more,
 * so 10 holds every place a default lookup weighed plus one re-pick's displaced place.
 * A caller that raises the retrieval count past that sees the span's top 10.
 */
const CANDIDATES_PER_SPAN = 10

/**
 * The most places the candidate list reports across all spans.
 *
 * It bounds the response for an input with several resolved spans: the primary span's
 * 10 plus up to 15 places from the region, county and postcode spans beside it.
 */
const CANDIDATE_LIMIT = 25

/**
 * The places the resolver weighed, grouped by parsed span: the primary node's winner
 * and the places it passed over, then the passed-over places of every other resolved node.
 *
 * Within a span, the ranked runner-ups (`alternatives`) precede the probe losers
 * and replaced places (`considered`), each in the order the resolver kept them.
 * A place reported under an earlier span is skipped by place ID.
 *
 * A synthetic place without an ID is skipped by coordinate instead.
 *
 * A primary node without a coordinate answers an empty list.
 */
function candidatesOf(primaryNode: AddressNode | null, allNodes: readonly AddressNode[]): GeocodeCandidate[] {
	if (primaryNode?.lat == null || primaryNode.lon == null) return []

	const metadata = primaryNode.metadata ?? {}
	const winnerPlacetype = primaryNode.sourceID?.split(":")[0] || primaryNode.tag

	const candidates: GeocodeCandidate[] = [
		{
			name: (metadata["resolver_name"] as string | null)?.trim() || primaryNode.value.trim(),
			tag: primaryNode.tag,
			value: primaryNode.value,
			placetype: winnerPlacetype,
			lat: primaryNode.lat,
			lon: primaryNode.lon,
			countryCode: (metadata["resolver_country"] as string | null)?.trim()?.toUpperCase() ?? null,
			placeID: primaryNode.placeID || null,
			...scoreFieldsOf(metadata["resolver_score"], metadata["resolver_score_unmeasured"]),
			...(metadata["resolver_matched_alias"] ? { matchedAlias: true as const } : {}),
			...outcomesFieldOf(metadata[OUTCOME_SET_KEY]),
			...(metadata["resolver_name_match"] ? { match: metadata["resolver_name_match"] as NameMatch } : {}),
		},
	]

	const seen = new Set([primaryNode.placeID || `${primaryNode.lat},${primaryNode.lon}`])

	const spans = [primaryNode, ...allNodes.filter((n) => n !== primaryNode && n.lat != null && n.lon != null)]

	for (const node of spans) {
		let listed = node === primaryNode ? 1 : 0

		const weighed = [...(node.alternatives ?? []), ...(node.considered ?? [])] as ReadonlyArray<CandidateAlternative>

		for (const a of weighed) {
			if (listed === CANDIDATES_PER_SPAN || candidates.length === CANDIDATE_LIMIT) break

			if (a.lat == null || a.lon == null || !a.name) continue

			const hasID = a.id != null && a.id !== 0 && a.id !== ""

			const placeID = hasID
				? a.placetype === "venue"
					? landmarkPlaceID(a.id!)
					: typeof a.id === "number"
						? formatPlaceID(a.id)
						: `wof:${a.id}`
				: null

			const key = placeID ?? `${a.lat},${a.lon}`

			if (seen.has(key)) continue

			seen.add(key)

			listed++

			candidates.push({
				name: String(a.name).trim(),
				tag: node.tag,
				value: node.value,
				placetype: a.placetype || node.tag,
				lat: a.lat,
				lon: a.lon,
				countryCode: a.country ? String(a.country).trim().toUpperCase() : null,
				placeID,
				...scoreFieldsOf(a.score, a.scoreUnmeasured),
				...(a.matchedAlias ? { matchedAlias: true as const } : {}),
				...(a.outsideScope ? { outsideScope: true as const } : {}),
				...outcomesFieldOf(a.outcomes),
				...(a.match ? { match: a.match } : {}),
			})
		}
	}

	return candidates
}

function placeCorroborationOf(node: AddressNode | null | undefined): SourceCorroboration | null {
	return (node?.metadata?.["place_corroboration"] as SourceCorroboration | undefined) ?? null
}

function osmPlaceCoordinateSourceOf(node: AddressNode | null | undefined): CoordinateSource | null {
	const raw = node?.metadata?.["osm_place_source"]
	const release = node?.metadata?.["osm_place_release"]

	return typeof raw === "string" && raw.length
		? { source: raw, release: typeof release === "string" && release.length ? release : null }
		: null
}

function variantEvidenceFieldsOf(
	primaryNode: AddressNode | null,
	streetNode: AddressNode | undefined
): Pick<GeocodeResult, "match" | "transcriptions"> {
	const match = primaryNode?.metadata?.["resolver_name_match"] as NameMatch | undefined
	const streetTranscription = streetNode?.metadata?.["street_transcription"] as TranscriptionCandidate | undefined

	return {
		...(match ? { match } : {}),
		...(streetTranscription ? { transcriptions: [streetTranscription] } : {}),
	}
}

function streetCrossingPointOf(
	allNodes: readonly AddressNode[]
): { point: RegisterRowPoint; uncertaintyM: number | null } | null {
	const crossingNode = allNodes.find((n) => n.metadata?.["resolution_tier"] === "intersection")
	const point = crossingNode?.metadata?.["street_crossing"] as RegisterRowPoint | undefined

	if (!crossingNode || !point) return null

	return { point, uncertaintyM: (crossingNode.metadata?.["uncertainty_m"] as number | null) ?? null }
}

function streetCentroidPointOf(
	streetNode: AddressNode | undefined,
	allNodes: readonly AddressNode[]
): RegisterRowPoint | null {
	if (streetNode?.metadata?.["resolution_tier"] !== "street") return null

	if (resolvedUnitPostcodeNode(allNodes)) return null

	return (streetNode.metadata["street_centroid"] as RegisterRowPoint | undefined) ?? null
}

interface StreetTierSelection {
	lat: number
	lon: number
	tier: "address_point" | "interpolated" | "intersection" | "street"
	uncertaintyM: number | null
	rooftop: Rooftop | null
	placement: AddressPlacement | null
	positions: AddressPosition[] | null
	answeringBasis: string | null
	coordinateSource: CoordinateSource | null
	matchedKey: MatchedKey | null
	disputed: boolean
}

function externalIDsOf(value: unknown): Record<string, string> | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) return undefined

	const entries: Array<[string, string]> = []

	for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
		if (typeof entry === "string" && entry.trim()) {
			entries.push([key, entry.trim()])
		}
	}

	return entries.length ? Object.fromEntries(entries) : undefined
}

function selectStreetTierCoordinate(
	streetNode: AddressNode | undefined,
	allNodes: readonly AddressNode[]
): StreetTierSelection | null {
	if (streetNode?.metadata?.["resolution_tier"] === "address_point") {
		const ap = streetNode.metadata["address_point"] as
			| (RegisterRowPoint & {
					locality_norm?: string
					postcode?: string
					placement?: unknown
					positions?: unknown
					basis?: string
					source_record_id?: string
					external_ids?: Record<string, string>
					matched_status?: unknown
					current_street?: unknown
					disputed?: unknown
					record?: { disputed?: unknown }
			  })
			| undefined

		if (ap) {
			const sourceRecordID =
				typeof ap.source_record_id === "string" && ap.source_record_id.trim() ? ap.source_record_id.trim() : undefined

			const externalIDs = externalIDsOf(ap.external_ids)
			const placement = isAddressPlacement(ap.placement) ? ap.placement : undefined
			const positions = addressPositionsOf(ap.positions)
			const matchedStatus = isAddressLifecycleStatus(ap.matched_status) ? ap.matched_status : undefined

			const currentStreet =
				typeof ap.current_street === "string" && ap.current_street.trim() ? ap.current_street.trim() : undefined

			const disputed = ap.disputed === true || ap.record?.disputed === true

			return {
				lat: ap.lat,
				lon: ap.lon,
				tier: "address_point",
				uncertaintyM: 1,
				answeringBasis: ap.basis ?? null,
				coordinateSource: coordinateSourceOf(ap),
				placement: placement ?? null,
				positions: positions ?? null,
				rooftop:
					ap.locality_norm ||
					ap.postcode ||
					placement ||
					sourceRecordID ||
					externalIDs ||
					matchedStatus ||
					currentStreet ||
					disputed
						? {
								localityNorm: ap.locality_norm || null,
								postcode: ap.postcode || null,
								...(placement ? { placement } : {}),
								...(sourceRecordID ? { sourceRecordID } : {}),
								...(externalIDs ? { externalIDs } : {}),
								...(matchedStatus ? { matched_status: matchedStatus } : {}),
								...(currentStreet ? { current_street: currentStreet } : {}),
								...(disputed ? { disputed: true } : {}),
							}
						: null,
				matchedKey: matchedKeysOf(ap),
				disputed,
			}
		}
	}

	if (streetNode?.metadata?.["resolution_tier"] === "interpolated") {
		const ip = streetNode.metadata["interpolated_point"] as RegisterRowPoint | undefined

		if (ip) {
			return {
				lat: ip.lat,
				lon: ip.lon,
				tier: "interpolated",
				uncertaintyM: (streetNode.metadata["uncertainty_m"] as number | null) ?? null,
				rooftop: null,
				placement: null,
				positions: null,
				answeringBasis: null,
				coordinateSource: coordinateSourceOf(ip),
				matchedKey: matchedStreetKeyOf(ip),
				disputed: false,
			}
		}
	}

	const crossing = streetCrossingPointOf(allNodes)

	if (crossing) {
		return {
			lat: crossing.point.lat,
			lon: crossing.point.lon,
			tier: "intersection",
			uncertaintyM: crossing.uncertaintyM,
			rooftop: null,
			placement: null,
			positions: null,
			answeringBasis: null,
			coordinateSource: coordinateSourceOf(crossing.point),
			matchedKey: null,
			disputed: false,
		}
	}

	const sc = streetCentroidPointOf(streetNode, allNodes)

	if (sc) {
		return {
			lat: sc.lat,
			lon: sc.lon,
			tier: "street",
			uncertaintyM: (streetNode?.metadata?.["uncertainty_m"] as number | null) ?? null,
			rooftop: null,
			placement: null,
			positions: null,
			answeringBasis: null,
			coordinateSource: coordinateSourceOf(sc),
			matchedKey: matchedStreetKeyOf(sc),
			disputed: false,
		}
	}

	return null
}

function streetTierExtraFields(
	selection: StreetTierSelection | null
): Pick<GeocodeResult, "placement" | "positions" | "disputed" | "matched_key"> {
	if (!selection) return {}

	return {
		...(selection.placement ? { placement: selection.placement } : {}),
		...(selection.positions ? { positions: selection.positions } : {}),
		...(selection.disputed ? { disputed: true } : {}),
		...(selection.matchedKey ? { matched_key: selection.matchedKey } : {}),
	}
}

/**
 * Builds the `admin_choice` provenance record from the node that supplied the result's coordinate.
 *
 * Returns `null` when extent-based selection didn't run or didn't select the answering tier.
 */
function adminChoiceOf(
	tier: ResolutionTier,
	streetNode: AddressNode | undefined,
	adminWinnerNode: AddressNode | null
): AdminChoice | null {
	if (tier === "street" && streetNode) {
		const winner = readExtentWinner(streetNode)

		if (winner?.chosenTier === "street") {
			const resolverName = streetNode.metadata?.["resolver_name"]

			const chosenName =
				(typeof resolverName === "string" && resolverName.trim()) ||
				assembleStreetName(streetNode) ||
				streetNode.value.trim() ||
				null

			return {
				chosen_tier: winner.chosenTier,
				chosen_name: chosenName,
				chosen_area_km2: winner.chosenAreaKm2,
				over_tier: winner.overTier,
				over_area_km2: winner.overAreaKm2,
				rule: "smaller_extent",
				containment: winner.containment,
			}
		}

		return null
	}

	if ((tier === "postcode" || tier === "admin") && adminWinnerNode) {
		const winner = readExtentWinner(adminWinnerNode)

		if (winner && winner.chosenTier === adminWinnerNode.tag) {
			const resolverName = adminWinnerNode.metadata?.["resolver_name"]

			const chosenName =
				(typeof resolverName === "string" && resolverName.trim()) || adminWinnerNode.value.trim() || null

			return {
				chosen_tier: winner.chosenTier,
				chosen_name: chosenName,
				chosen_area_km2: winner.chosenAreaKm2,
				over_tier: winner.overTier,
				over_area_km2: winner.overAreaKm2,
				rule: "smaller_extent",
				containment: winner.containment,
			}
		}
	}

	return null
}

function landmarkEntityOf(
	tier: ResolutionTier,
	landmarkNode: AddressNode | undefined,
	countryCode: string | null
): GeocodeResult["entity"] {
	if (tier !== "venue" || !landmarkNode) return null

	const source = (landmarkNode.metadata?.["landmark_source"] as string | undefined) ?? "wikidata"
	const license = isOpenStreetMapSource(source) ? "ODbL-1.0" : "CC0-1.0"

	return {
		name: (landmarkNode.metadata?.["resolver_name"] as string | undefined) ?? landmarkNode.value,
		categoryID: null,
		confidence: 1,
		country: countryCode ?? "",
		source,
		license,
		obligations: summarizeLicense(license).obligations,
		brand_wikidata: null,
		source_record_id: landmarkNode.placeID ?? null,
	}
}

/**
 * Optional standardized projection controls for {@link extractGeocodeResult}.
 */
export interface ExtractGeocodeResultOptions {
	includeStandardized?: boolean
	postalStandard?: PostalStandard
	allowOSMStandardization?: boolean
	country?: string | null
	budgetTruncated?: boolean
}

/**
 * Projects a resolved address tree into a geocode result.
 *
 * The coordinate comes from the most precise tier present, in the order address point,
 * interpolated point, street crossing, exact unit-grade postcode, street centroid, and admin ladder.
 * An admin-ladder coordinate taken from the postcode node reports the `postcode` tier.
 */
export function extractGeocodeResult(
	input: string,
	tree: AddressTree,
	options?: ExtractGeocodeResultOptions
): GeocodeResult {
	const projected = decodeAsJSON(tree, { includeDropped: true })
	const { dropped, ...components } = projected

	const allNodes = orderDuplicateLocalities(venueWordsLast(slotNodes(tree.roots), input))

	const streetNode =
		allNodes.find(
			(n) =>
				n.tag === "street" &&
				(n.metadata?.["resolution_tier"] === "address_point" ||
					n.metadata?.["resolution_tier"] === "interpolated" ||
					n.metadata?.["resolution_tier"] === "intersection" ||
					n.metadata?.["resolution_tier"] === "street")
		) ?? allNodes.find((n) => n.tag === "street")

	const addressTierNode =
		streetNode ??
		allNodes.find(
			(n) =>
				(n.metadata?.["resolution_tier"] === "address_point" && n.metadata?.["address_point"] != null) ||
				(n.metadata?.["resolution_tier"] === "street" && n.metadata?.["street_centroid"] != null)
		)

	const streetSelection = selectStreetTierCoordinate(addressTierNode, allNodes)

	let lat: number | null = streetSelection?.lat ?? null
	let lon: number | null = streetSelection?.lon ?? null
	let tier: ResolutionTier = streetSelection?.tier ?? "admin"
	let uncertaintyM: number | null = streetSelection?.uncertaintyM ?? null
	const rooftop = streetSelection?.rooftop ?? null
	const answeringBasis = streetSelection?.answeringBasis ?? null
	let coordinateSource: CoordinateSource | null = streetSelection?.coordinateSource ?? null
	const matchedKey = streetSelection?.matchedKey ?? null
	let adminWinnerNode: AddressNode | null = null

	// A landmark answer is its own place, finer than any admin node the input states beside it.
	const landmarkNode = allNodes.find((n) => typeof n.metadata?.["landmark_sitelinks"] === "number")
	let placeCorroboration: SourceCorroboration | null = null

	if (tier === "admin" && landmarkNode) {
		lat = landmarkNode.lat ?? null
		lon = landmarkNode.lon ?? null
		tier = "venue"

		const landmarkRelease = landmarkNode.metadata?.["landmark_release"]

		coordinateSource = {
			source: (landmarkNode.metadata?.["landmark_source"] as string | undefined) ?? "wikidata",
			release: typeof landmarkRelease === "string" && landmarkRelease.length ? landmarkRelease : null,
		}

		placeCorroboration = placeCorroborationOf(landmarkNode)
	}

	if (tier === "admin") {
		for (const tag of adminPriorityFor(allNodes)) {
			const node = allNodes.find((n) => n.tag === tag && n.lat != null && n.lon != null)

			if (node) {
				lat = node.lat!
				lon = node.lon!
				adminWinnerNode = node

				break
			}
		}

		// A coordinate from the postcode's own row locates the postcode.
		// A postcode is finer than its locality.
		if (adminWinnerNode?.tag === "postcode") {
			tier = "postcode"
			uncertaintyM = halfDiagonalM(adminWinnerNode.metadata?.["resolver_bbox"])
		}

		coordinateSource = osmPlaceCoordinateSourceOf(adminWinnerNode) ?? coordinateSource
		placeCorroboration = placeCorroborationOf(adminWinnerNode) ?? placeCorroboration
	}

	const streetLocality =
		tier === "street" ? (streetNode?.metadata?.["street_locality"] as string | null)?.trim() || null : null

	const primaryLocalityNode = allNodes.find((n) => n.tag === "locality")
	const effectiveStreetLocality = effectiveStreetLocalityOf(streetLocality, primaryLocalityNode, allNodes)

	// The locality field holds the town, so a district written ahead of it fills the field only when no town is stated.
	const locality =
		effectiveStreetLocality ??
		(primaryLocalityNode ?? allNodes.find((n) => n.tag === "dependent_locality"))?.value?.trim() ??
		null

	const region = allNodes.find((n) => n.tag === "region")?.value?.trim() || null
	const postcode = allNodes.find((n) => n.tag === "postcode")?.value?.trim() || null

	const houseNumber = allNodes.find((n) => n.tag === "house_number")?.value?.trim() || null
	const street = streetNode ? assembleStreetName(streetNode) || null : null

	let countryCode: string | null = null

	for (const n of allNodes) {
		const c = (n.metadata?.["resolver_country"] as string | null)?.trim()

		if (c) {
			countryCode = c.toUpperCase()

			break
		}
	}

	const primaryNode = resolverNamedNode(allNodes, lat, lon)

	const sourceNodes = allNodes.map(hierarchySourceNodeOf)

	const hierarchy = assembleHierarchy(
		sourceNodes,
		streetLocality,
		adminWinnerNode ? hierarchySourceNodeOf(adminWinnerNode) : lineageAnchorNode(sourceNodes)
	)

	const excludedPlaceIDs = new Set<string>()

	for (const entry of hierarchy) {
		if (entry.in_winner_lineage === false && entry.placeID) {
			excludedPlaceIDs.add(entry.placeID)
		}
	}

	const unfollowed = collectUnfollowedComponents({
		tree,
		allNodes,
		excludedPlaceIDs,
		tier,
		matchedKey,
		addressTierNode,
		street,
		postcode,
		locality,
	})

	const candidates = candidatesOf(primaryNode, allNodes)

	const extracted: GeocodeResult = {
		input,
		components,
		dropped_components: dropped?.length ? dropped : null,
		unfollowed_components: unfollowed.length ? unfollowed : null,
		lat,
		lon,
		resolution_tier: tier,
		kind: resultKindForTier(tier),
		epistemic_status: epistemicStatusFor(tier, lat, answeringBasis),
		uncertainty_m: uncertaintyM,
		locality,
		region,
		postcode,
		house_number: houseNumber,
		street,
		venue: allNodes.find((n) => n.tag === "venue")?.value ?? null,
		dependent_locality: allNodes.find((n) => n.tag === "dependent_locality")?.value?.trim() || null,
		unit: allNodes.find((n) => n.tag === "unit")?.value?.trim() || null,
		countryCode,
		hierarchy,
		candidates,
		...streetTierExtraFields(streetSelection),
		rooftop,
		coordinate_source: coordinateSource,
		...(placeCorroboration ? { corroboration: placeCorroboration } : {}),

		admin_coherence: adminCoherenceField(allNodes, adminWinnerNode, primaryNode),
		admin_choice: adminChoiceOf(tier, streetNode, adminWinnerNode),
		postcode_country_scope: postcodeCountryScopeOf(tree) ?? null,
		capital_promotion: capitalPromotionOf(tree),
		variant_alias_exemption: variantAliasExemptionOf(tree),

		intent_markers: [],
		derivation: null,
		entity: landmarkEntityOf(tier, landmarkNode, countryCode),
		authoritative: null,
		...variantEvidenceFieldsOf(primaryNode, streetNode),
	}

	attachStandardizedProjection(extracted, tree, options)

	return extracted
}
