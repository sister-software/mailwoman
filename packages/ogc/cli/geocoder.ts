// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The forward geocoder behind `mailwoman-ogc serve`: the data layers the server composes,
 *   and the geocode of one query through its session.
 *
 *   The module is separate from `main.ts` because that file runs the command line when it loads.
 */

import { pathExists } from "@mailwoman/core/fs/readers/stat"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { failScript } from "@mailwoman/core/scripting/utils"
import { type DropInGeocoder, openDropInGeocoder } from "mailwoman/cli/kit/dropin"
import type { LayerContribution } from "mailwoman/geocode/layers/contributions"
import type { GeocodeRequestOptions } from "mailwoman/geocode/session"
import {
	createForkEntityProbeLayer,
	customerAddressPointsLayer,
	nationalRegistersLayer,
	observationRoutes,
	osmLayer,
	regionDatabases,
} from "mailwoman/services/entry/node"

/**
 * Builds the data layers the OGC server composes.
 *
 * The server consults customer-local BYOD address points, national open registers,
 * and then the OpenStreetMap tier.
 * POI loading stays off unless `--poi-db <path>` is explicitly supplied, keeping default memory unchanged.
 */
function ogcLayers(poiDBFlag: string | null): readonly LayerContribution[] {
	return [
		customerAddressPointsLayer,
		nationalRegistersLayer,
		osmLayer,
		regionDatabases,
		createForkEntityProbeLayer(poiDBFlag ? { forkEntity: true, poiDB: poiDBFlag } : { forkEntity: false }),
		observationRoutes,
	]
}

/**
 * What `mailwoman-ogc serve` opens to answer `/search` and to list its collections.
 */
export interface OGCGeocoder extends DropInGeocoder {
	/**
	 * Geocodes one query.
	 */
	geocode(
		query: string,
		options?: Pick<GeocodeRequestOptions, "includePositions" | "positionPreference" | "profile">
	): Promise<GeocodeResult>
}

/**
 * Opens the gazetteer and the server's session, and ends the process when either is unavailable.
 *
 * @param candidateDBFlag The `--candidate-db` value, or `null` to read the conventional path.
 * @param poiDBFlag The opt-in `--poi-db` path for the `venues` collection, or `null` to skip POI loading.
 */
export async function openOGCGeocoder(
	candidateDBFlag: string | null,
	poiDBFlag: string | null = null
): Promise<OGCGeocoder> {
	if (poiDBFlag && !(await pathExists(poiDBFlag))) {
		failScript(`✗ --poi-db not found: ${poiDBFlag}`)
	}

	const opened = await openDropInGeocoder(candidateDBFlag, ogcLayers(poiDBFlag))

	return { ...opened, geocode: async (query, options) => (await opened.session.geocode(query, options)).result }
}
