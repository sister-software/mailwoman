// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The shape of `env` and `exports` inside the test isolate: the Worker's bindings
 *   plus the fixture vitest.config.ts hands in, and the main module's entry point,
 *   so `exports.default.findPlace` is typed.
 *   Declared once so no test re-asserts it with a cast.
 */

import type { GazetteerWorkerEnv } from "@mailwoman/gazetteer-worker/services"

declare global {
	namespace Cloudflare {
		interface Env extends GazetteerWorkerEnv {
			/**
			 * The fixture candidate database, base64-encoded.
			 */
			CANDIDATE_FIXTURE_BASE64: string
			/**
			 * The fixture WOF polygon database, base64-encoded.
			 */
			POLYGONS_FIXTURE_BASE64: string
			/**
			 * The fixture Wikidata landmark database, base64-encoded.
			 */
			LANDMARK_FIXTURE_BASE64: string
			/**
			 * The fixture OpenStreetMap place database, base64-encoded.
			 */
			OSM_PLACES_FIXTURE_BASE64: string
			/**
			 * The fixture permissive GB street table, base64-encoded.
			 */
			STREET_FIXTURE_BASE64: string
			/**
			 * The fixture global OpenStreetMap street table, base64-encoded.
			 */
			OSM_STREET_FIXTURE_BASE64: string
			/**
			 * The fixture OpenStreetMap POI database, base64-encoded.
			 */
			OSM_POI_FIXTURE_BASE64: string
			/**
			 * The fixture address-layer lookup.db, base64-encoded.
			 */
			ADDRESS_LOOKUP_FIXTURE_BASE64: string
			/**
			 * The fixture address-layer detail.db, base64-encoded.
			 */
			ADDRESS_DETAIL_FIXTURE_BASE64: string
			/**
			 * JSON array of expected Node `AddressKeyPointLookup` answers for cross-runtime parity assertions.
			 */
			ADDRESS_EXPECTED_JSON: string
			/**
			 * The fixture OpenStreetMap DE address-layer lookup.db, base64-encoded.
			 */
			OSM_DE_ADDRESS_LOOKUP_FIXTURE_BASE64: string
			/**
			 * The fixture OpenStreetMap DE address-layer detail.db, base64-encoded.
			 */
			OSM_DE_ADDRESS_DETAIL_FIXTURE_BASE64: string
			/**
			 * The fixture OpenStreetMap US address-layer lookup.db, base64-encoded.
			 */
			OSM_US_ADDRESS_LOOKUP_FIXTURE_BASE64: string
			/**
			 * The fixture OpenStreetMap US address-layer detail.db, base64-encoded.
			 */
			OSM_US_ADDRESS_DETAIL_FIXTURE_BASE64: string
		}

		interface GlobalProps {
			mainModule: typeof import("@mailwoman/gazetteer-worker")
		}
	}
}
