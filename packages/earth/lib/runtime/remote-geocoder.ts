// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Earth's projection over `@mailwoman/maplibre-geocoder/api`.
 *
 * The engine runs the classifier, the gazetteer cascade and the street tiers.
 * The browser sends the address through `@mailwoman/maplibre-geocoder/api` and projects the
 * answer into Earth's `ParseResult` view without downloading a model, FST or gazetteer database.
 */

import type { GeocodeBiasPoint, GeocodeRequest, GeocodeResponse } from "@mailwoman/api/operations/geocode/address"
import { type AddressTree, flattenTreeNodes } from "@mailwoman/core/decoder"
import type { GeocodeCandidate } from "@mailwoman/core/geocode"
import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { isPresent } from "@mailwoman/core/values/objects"
import {
	createMailwomanAPIClient,
	type MailwomanAPIClient,
	MailwomanAPIError,
	REMOTE_GEOCODE_STAGE_LABELS,
	type StampedGeocodeResponse,
} from "@mailwoman/maplibre-geocoder/api"
import type { EngineStamp } from "@mailwoman/sdk/wire/geocode"

/**
 * The progress labels {@link remoteGeocode} reports through `onStage`.
 */
export const REMOTE_PARSE_STAGE_LABELS: string[] = [...REMOTE_GEOCODE_STAGE_LABELS]

/**
 * A native API response the client couldn't use: a non-2xx status or a body that's not JSON.
 */
export class RemoteGeocoderError extends MailwomanAPIError {
	constructor(route: string, status: number, detail: string) {
		super(route, status, detail)
		this.name = "RemoteGeocoderError"
	}
}

/**
 * The numeric Who's On First ID in a `wof:<id>` place URI, or 0 for any other source.
 *
 * Earth's candidate views use 0 for a place that has no gazetteer record, such as a street-tier pin.
 */
function wofNumber(placeID: string | null): number {
	const match = placeID?.match(/^wof:(\d+)$/)

	return match ? Number(match[1]) : 0
}

/**
 * The tiers whose coordinate comes from a register row, street table,
 * or computed point rather than a gazetteer place.
 */
const NON_GAZETTEER_TIERS = new Set<GeocodeResponse["resolution_tier"]>([
	"address_point",
	"interpolated",
	"intersection",
	"street",
	"venue",
	"plus_code",
	"digipin",
	"spatial_id",
	"coordinate",
	"h3",
	"geohash",
])

function candidateView(candidate: GeocodeCandidate): ResolvedPlaceView {
	return {
		id: wofNumber(candidate.placeID),
		name: candidate.name,
		placetype: candidate.placetype,
		lat: candidate.lat,
		lon: candidate.lon,
		score: candidate.score,
		bbox: null,
		tier: null,
		uncertaintyM: null,
	}
}

/**
 * Project a native geocode answer onto Earth's candidate list, with the answer's coordinate first.
 *
 * A gazetteer answer keeps its winning candidate's score.
 * A street, venue or plus-code answer is a point the gazetteer didn't rank, so it reads `null`.
 */
export function candidatesFromGeocode(response: GeocodeResponse): ResolvedPlaceView[] {
	const ranked = response.candidates.map(candidateView)

	if (response.lat == null || response.lon == null) return ranked

	const tier = response.resolution_tier
	const street = [response.house_number, response.street].filter(isPresent).join(" ")
	const gazetteerAnswer = !NON_GAZETTEER_TIERS.has(tier)
	const top = gazetteerAnswer ? response.candidates[0] : undefined

	const answer: ResolvedPlaceView = {
		id: top ? wofNumber(top.placeID) : 0,
		name: top?.name ?? response.entity?.name ?? (street || response.input),
		placetype: top?.placetype ?? tier,
		lat: response.lat,
		lon: response.lon,
		score: top?.score ?? null,
		bbox: null,
		tier: tier === "address_point" || tier === "interpolated" ? tier : null,
		uncertaintyM: response.uncertainty_m,
	}

	return [answer, ...(top ? ranked.slice(1) : ranked)]
}

/**
 * Geocode one address through the hosted native API via `@mailwoman/maplibre-geocoder/api`.
 *
 * The request asks for the decoded tree, so the response holds the spans and confidences
 * the parse view renders beside the coordinate and the candidates.
 * `bias` holds the points the resolver prefers candidates near, such as the
 * viewport center and the device location.
 */
export async function remoteGeocode(
	apiOrClient: URL | MailwomanAPIClient,
	input: string,
	bias: readonly GeocodeBiasPoint[],
	hooks: {
		onStage: (stage: number) => void
		includeStandardized?: boolean
		postalStandard?: GeocodeRequest["postal_standard"]
	},
	signal?: AbortSignal
): Promise<{ result: ParseResult; engine: EngineStamp | null }> {
	const client = apiOrClient instanceof URL ? createMailwomanAPIClient({ apiURL: apiOrClient }) : apiOrClient
	let response: StampedGeocodeResponse

	try {
		response = await client.geocode(input, {
			bias,
			includeTree: true,
			...(hooks.includeStandardized ? { includeStandardized: true } : {}),
			...(hooks.postalStandard ? { postalStandard: hooks.postalStandard } : {}),
			onStage: hooks.onStage,
			signal,
		})
	} catch (error) {
		if (error instanceof MailwomanAPIError) {
			const prefix = `${error.route} answered ${error.status}: `
			const detail = error.message.startsWith(prefix) ? error.message.slice(prefix.length) : error.message

			throw new RemoteGeocoderError(error.route, error.status, detail)
		}

		throw error
	}

	if (!response.tree) {
		throw new RemoteGeocoderError("/geocode", 200, "the response omitted the requested tree")
	}

	const tree = response.tree as AddressTree
	const candidates = candidatesFromGeocode(response)

	return {
		result: {
			input,
			tree,
			nodes: flattenTreeNodes(tree).map((node) => ({
				tag: node.tag,
				value: node.value,
				confidence: node.confidence,
				start: node.start,
				end: node.end,
			})),
			kindResult: null,
			timing: null,
			resolved: candidates[0] ?? null,
			candidates,
			fstActive: false,
			fstProvenance: null,
			...(response.standardized ? { standardized: response.standardized } : {}),
		},
		engine: response.engine ?? null,
	}
}
