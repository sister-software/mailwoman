// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Forward geocoder and deterministic autocomplete engine behind `mailwoman-photon serve`.
 *
 * It composes `NODE_LAYER_CONTRIBUTIONS` and exposes prefix autocomplete with neural fallback.
 *
 * This module stays separate from `main.ts` because `main.ts` runs the CLI on import.
 */

import type { GeocodeResult } from "@mailwoman/core/geocode"
import type { AutocompleteRouterOptions, AutocompleteRouterResult } from "@mailwoman/resolver/autocomplete"
import { NodeAutocompleteEngine } from "mailwoman/autocomplete/engine"
import { type DropInGeocoder, openDropInGeocoder } from "mailwoman/cli/kit/dropin"
import type { LayerContribution } from "mailwoman/geocode/layers/contributions"
import type { GeocodeRequestOptions } from "mailwoman/geocode/session"
import { NODE_LAYER_CONTRIBUTIONS } from "mailwoman/services/entry/node"

/**
 * The data layers Photon composes from the full Node layer stack.
 *
 * It includes BYOD points, national open registers, national street tables, Overture, and OSM.
 */
export const PHOTON_LAYERS: readonly LayerContribution[] = NODE_LAYER_CONTRIBUTIONS

/**
 * What `mailwoman-photon serve` opens to answer `/api`.
 */
export interface PhotonGeocoder extends DropInGeocoder {
	/**
	 * Fast deterministic prefix autocomplete across places, streets, intersections,
	 * address prefixes, postcodes, and landmarks without invoking the neural parser.
	 */
	autocomplete(query: string, options?: AutocompleteRouterOptions): Promise<AutocompleteRouterResult>
	/**
	 * Geocodes one query as a fragment a person is typing, preferring candidates near `bias`.
	 */
	geocode(query: string, bias?: GeocodeRequestOptions["bias"]): Promise<GeocodeResult>
}

/**
 * Opens the gazetteer, the server's session, and the deterministic autocomplete engine,
 * ending the process when either is unavailable.
 *
 * @param candidateDBFlag The `--candidate-db` value, or `null` to read the conventional path.
 */
export async function openPhotonGeocoder(candidateDBFlag: string | null): Promise<PhotonGeocoder> {
	const opened = await openDropInGeocoder(candidateDBFlag, PHOTON_LAYERS)

	const autocompleteEngine = opened.gazetteer.candidateDB
		? await NodeAutocompleteEngine.open({ candidateDB: opened.gazetteer.candidateDB }).catch(() => null)
		: null

	return {
		...opened,
		autocomplete: async (query, options) => {
			if (!autocompleteEngine) {
				return { shape: "general", suggestions: [], usesOSM: false }
			}

			return autocompleteEngine.suggest(query, options)
		},
		// Full neural parse→resolve fallback for multi-component addresses that need neural parsing.
		geocode: async (query, bias) =>
			(await opened.session.geocode(query, { inputMode: "fragmented", ...(bias ? { bias } : {}) })).result,
	}
}
