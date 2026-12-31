// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Family definition for the `route` grammar family: country-scoped highway
 *   and route designators across IT, FR, DE, GB, US, ES, CA, AU, and NZ.
 *
 *   Each shape uses `scope: "whole_or_embedded"` and `boundary: "token"`
 *   and declares `metadata: { countries, form }`:
 *
 *   - `form: "explicit"` covers multi-character and multi-word route designators
 *     (`I-95`, `US-101`, `Highway 54`, `State Route 9`, `County Road 14`, `Farm to Market 1638`,
 *     `SP49a`, `SS 16`, `RN 7`, `RD 2`, `Autoroute A6`, `Autobahn A7`, `AP-7`, `CV-35`, `RR 1`).
 *   - `form: "code"` covers compact single-letter + digits designators
 *     (`A40`, `M1`, `B10`, `D940`, `N7`, `L123`, `K45`, `C-32`, `M-30`).
 *     Anti-collision readers drop `code` hits contained in `alnum`/`designated` postal spans
 *     or preceded by unit leaders (`Apt B2`, `#A4`).
 */

/**
 * Recognizer family identifier for the compiled `route` automaton.
 */
export const ROUTE_FAMILY_ID = "route"

/**
 * Filename of the generated JSON definition written under `packages/recognizer/data/definitions/`.
 */
export const ROUTE_DEFINITION_FILE = "route.definition.json"

export type RouteForm = "explicit" | "code"

export interface RouteShapeMetadata {
	readonly countries: readonly string[]
	readonly form: RouteForm
}

export interface RouteShapeDefinition {
	id: string
	pattern: string
	scope: "whole_or_embedded"
	boundary: "token"
	overlaps?: string[]
	metadata: RouteShapeMetadata
}

export interface RouteDefinitionDocument {
	format: "mailwoman.recognizer.family-definition"
	version: 1
	family: string
	generator: string
	shapes: RouteShapeDefinition[]
}

const BASE_SHAPES: readonly RouteShapeDefinition[] = [
	// Explicit multi-character and multi-word route designators.
	{
		id: "route.us.interstate",
		pattern: "(?i-u:(?:I-[0-9]{1,3}[A-Z]?|Interstate[- ]+[0-9]{1,3}[A-Z]?))",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: US Interstate numbering convention.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["US"], form: "explicit" },
	},
	{
		id: "route.us.highway",
		pattern:
			"(?i-u:(?:(?:U\\.?S\\.?|United[- ]+States|State|County)[- ]+)?(?:Highway|Hwy\\.?|Route|Rte\\.?)[- ]+[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: English highway/route word prefixes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["AU", "CA", "NZ", "US"], form: "explicit" },
	},
	{
		id: "route.us.us_code",
		pattern: "(?i-u:U\\.?S\\.?[- ]+[0-9]{1,3}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: US numbered highway prefix.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["US"], form: "explicit" },
	},
	{
		id: "route.us.county_road",
		pattern: "(?i-u:(?:County[- ]+Road|CR)[- ]+[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: US county-road numbering convention.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["US"], form: "explicit" },
	},
	{
		id: "route.us.farm_market",
		pattern: "(?i-u:(?:(?:Farm|Ranch)[- ]+to[- ]+Market|FM|RM)[- ]+[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: US farm/ranch-to-market road prefix.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["US"], form: "explicit" },
	},
	{
		id: "route.sh_code",
		pattern: "(?i-u:SH[- ]+[0-9]{1,3}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: NZ and US state-highway prefix.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["NZ", "US"], form: "explicit" },
	},
	{
		id: "route.sr_code",
		pattern: "(?i-u:SR[- ]?[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: IT Strada Regionale and US State Route prefix.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["IT", "US"], form: "explicit" },
	},
	{
		id: "route.it.provincial_state",
		pattern: "(?i-u:(?:(?:SP|SS)[- ]?[0-9]{1,4}[A-Z]?|SC[- ]?[0-9]{1,3}[A-Z]?))",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: Italian SP/SS/SC road prefixes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["IT"], form: "explicit" },
	},
	{
		id: "route.fr.national_dept",
		pattern: "(?i-u:(?:(?:RN|RD)[- ]?[0-9]{1,4}[A-Z]?|Autoroute[- ]+A[0-9]{1,3}[A-Z]?))",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: French RN/RD/Autoroute prefixes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["FR"], form: "explicit" },
	},
	{
		id: "route.de.autobahn",
		pattern: "(?i-u:(?:Autobahn|BAB)[- ]+A?[0-9]{1,3}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: German Autobahn/BAB prefixes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["DE"], form: "explicit" },
	},
	{
		id: "route.es.explicit",
		pattern: "(?i-u:(?:AP|CV)[- ]?[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: Spanish AP/CV motorway prefixes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["ES"], form: "explicit" },
	},
	{
		id: "route.ca.rural",
		pattern: "(?i-u:(?:RR|Rural[- ]+Route)[- ]+[0-9]{1,3})",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: Canadian and US rural-route prefixes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["CA", "US"], form: "explicit" },
	},
	// Compact single-letter + digits route codes.
	{
		id: "route.code.a",
		pattern: "(?i-u:A-?[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: A-prefixed trunk/motorway codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["AU", "DE", "ES", "FR", "GB", "IT", "NZ"], form: "code" },
	},
	{
		id: "route.code.b",
		pattern: "(?i-u:B-?[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: B-prefixed secondary/Bundesstraße codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["AU", "DE", "ES", "GB"], form: "code" },
	},
	{
		id: "route.code.m",
		pattern: "(?i-u:M-?[0-9]{1,3}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: M-prefixed motorway codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["AU", "ES", "GB"], form: "code" },
	},
	{
		id: "route.code.d",
		pattern: "(?i-u:D-?[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: French D-prefixed departmental road codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["FR"], form: "code" },
	},
	{
		id: "route.code.n",
		pattern: "(?i-u:N-?[0-9]{1,4}[A-Z]?)",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: Spanish and French N-prefixed national road codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["ES", "FR"], form: "code" },
	},
	{
		id: "route.code.l",
		pattern: "(?i-u:L-?[0-9]{1,4})",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: German L-prefixed Landesstraße codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["DE"], form: "code" },
	},
	{
		id: "route.code.k",
		pattern: "(?i-u:K-?[0-9]{1,4})",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: German K-prefixed Kreisstraße codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["DE"], form: "code" },
	},
	{
		id: "route.code.c",
		pattern: "(?i-u:C-[0-9]{1,4})",
		scope: "whole_or_embedded",
		boundary: "token",
		// country-branch: Catalan C-prefixed road codes.
		// No planetary road-designator standard replaces per-country syntax.
		metadata: { countries: ["ES"], form: "code" },
	},
]

/**
 * Builds the `route` family definition, attaching any declared `overlaps` map keyed by shape ID.
 */
export function routeDefinition(overlaps: ReadonlyMap<string, readonly string[]> = new Map()): RouteDefinitionDocument {
	return {
		format: "mailwoman.recognizer.family-definition",
		version: 1,
		family: ROUTE_FAMILY_ID,
		generator: "node packages/recognizer/tools/generate.run.ts",
		shapes: BASE_SHAPES.map((shape) => {
			const declared = overlaps.get(shape.id)

			return declared?.length ? { ...shape, overlaps: [...declared].toSorted() } : { ...shape }
		}),
	}
}
