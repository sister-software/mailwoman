// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   This function checks a postcode string against every address system's pattern.
 *
 *   It returns the systems the postcode could belong to.
 *   Each codex address system owns its postcode shape
 *   (`us` accepts `\d{5}(-\d{4})?`, `ca` accepts `A1A 1A1`, `jp` accepts `NNN-nnnn`, …);
 *   this is the single place that asks all of them at once and collects the matches.
 *
 *   This function provides the shared answer to "which systems can this shape be".
 *   The postcode anchor consumes that answer to narrow the street vocabularies it checks.
 *
 *   Callers depend on this pure function rather than on one another.
 *
 *   This is a shape test rather than a gazetteer-membership test: a bare `68161` matches the US,
 *   German, French, Spanish and Italian 5-digit shapes, so it returns `["us", "de", "fr", "es", "it"]`
 *   and the shape by itself cannot split the numeric-postcode systems.
 *   The anchor uses real gazetteer membership for the finer call.
 */

import type { SystemCode } from "@mailwoman/codex/address/system/code"
import { normalizeAuPostcode } from "@mailwoman/codex/au"
import { CA_URBAN_POSTCODE_PATTERN, normalizeCaPostalCode } from "@mailwoman/codex/ca"
import { normalizePLZ } from "@mailwoman/codex/de"
import { normalizeCodigoPostal } from "@mailwoman/codex/es"
import { normalizeCodePostal } from "@mailwoman/codex/fr"
import { normalizeUkPostcode, UK_POSTCODE_PATTERN } from "@mailwoman/codex/gb"
import { normalizeCAP } from "@mailwoman/codex/it"
import { normalizeJpPostalCode } from "@mailwoman/codex/jp"
import { SG_POSTCODE_PATTERN } from "@mailwoman/codex/labels/postcode/compact"
import { NL_PC6_SURFACE_PATTERN } from "@mailwoman/codex/nl/postcode"
import { normalizeNZPostcode } from "@mailwoman/codex/nz"
import { isZipCode } from "@mailwoman/codex/us"

import { COUNTRY_POSTCODE_AUTHORITY_PATTERNS } from "#country-formats/authority-patterns"

/**
 * Per-system membership test: each entry returns true when the string is accepted by that
 * system's own postcode shape (after that system's normalization — so `D-68161` reaches `de`,
 * `1012 LM` reaches no system here since NL has no system yet, etc.).
 *
 * Ordered for a stable, alphabetical-ish result.
 */
const SYSTEM_ACCEPTS: ReadonlyArray<readonly [SystemCode, (s: string) => boolean]> = [
	["us", (s) => isZipCode(s)],
	["de", (s) => normalizePLZ(s) !== null],
	["fr", (s) => normalizeCodePostal(s) !== null],
	["es", (s) => normalizeCodigoPostal(s) !== null],
	["it", (s) => normalizeCAP(s) !== null],
	["ca", (s) => normalizeCaPostalCode(s) !== null],
	["gb", (s) => normalizeUkPostcode(s) !== null],
	["jp", (s) => normalizeJpPostalCode(s) !== null],
	["au", (s) => normalizeAuPostcode(s) !== null],
	["nz", (s) => normalizeNZPostcode(s) !== null],
]

/**
 * Every address system with a postcode shape, in {@link SYSTEM_ACCEPTS} order.
 *
 * It is the one list a consumer that needs the universe of systems should read,
 * so it cannot drift from the table.
 */
export const SYSTEM_CODES: readonly SystemCode[] = SYSTEM_ACCEPTS.map(([system]) => system)

/**
 * Every address system whose own postcode shape accepts `postcode`.
 *
 * The result is empty when no system recognizes it, as for a bare `27` or a 7-digit run.
 * The function takes O(number of systems) time and runs only on the few
 * postcode-shaped spans an address contains.
 */
export function candidateSystemsForPostcode(postcode: string): SystemCode[] {
	if (typeof postcode !== "string" || !postcode) return []
	const out: SystemCode[] = []

	for (const [system, accepts] of SYSTEM_ACCEPTS) {
		if (accepts(postcode)) {
			out.push(system)
		}
	}

	return out
}

/**
 * Postcode shapes whose code is unit-grade — a delivery-walk or street-block unit,
 * categorically tighter than any locality centroid, so an exact hit on one may lead the
 * admin ladder instead of following the locality-first epoch convention.
 *
 * The convention exists because most postal systems are area-class: an FR 5-digit zone is coarser
 * than the commune it contains, so promoting it would trade a good answer for a worse one.
 * Membership here follows measured code granularity.
 *
 * NL PC6 (`1012 LG`) covers roughly eight addresses.
 * GB unit (`N7 0BT`) covers roughly fifteen addresses in OS Code-Point Open.
 *
 * A CA urban LDU (`M1J 1A8`) covers a block face.
 * Each area is finer than the locality containing it.
 *
 * A CA rural LDU is excluded.
 * Canada Post puts a `0` in the second position of a rural forward sortation area (`T0H 1M0`).
 *
 * A rural LDU serves a delivery route with similar granularity.
 * The `[1-9]` in the pattern below excludes those codes.
 *
 * A single pooled number would hide the difference between the two populations.
 *
 * Lives in codex (per-address-system postal reference) so the Node result assembly
 * (`mailwoman/geocode-core`) and the demo's pin ranking consume one tier definition.
 */
export const UNIT_GRADE_POSTCODE: ReadonlyArray<RegExp> = [
	NL_PC6_SURFACE_PATTERN,
	UK_POSTCODE_PATTERN,
	// Rural forward sortation areas have a `0` in second position.
	// `[1-9]` excludes them.
	CA_URBAN_POSTCODE_PATTERN,
	// IE Eircode identifies a single unique address.
	// A bare routing key (`D02`) doesn't match.
	new RegExp(`^${COUNTRY_POSTCODE_AUTHORITY_PATTERNS["IE"]!}$`, "i"),
]

/**
 * Country-qualified postcode shapes that identify a single building or delivery unit
 * when the bare numeric pattern is shared with area-grade systems in other countries.
 *
 * A Singapore six-digit code (`217988`) identifies one building, whereas six-digit
 * numeric codes in countries such as CN, IN, and RU cover postal districts.
 * Callers pass the resolved ISO 3166-1 alpha-2 country so only confirmed hits enter.
 *
 * country-branch: Singapore's six-digit numeric shape collides with area-grade six-digit
 * codes in other countries, so unit granularity requires the country.
 */
export const COUNTRY_UNIT_GRADE_POSTCODE: Readonly<Record<string, RegExp>> = {
	SG: SG_POSTCODE_PATTERN,
}

/**
 * Strip everything but letters and digits, upper-cased: `N7 0BT` and `N70BT` are
 * the same code, while the stem `N7` isn't.
 */
const alnum = (s: string): string => s.replaceAll(/[^\p{L}\p{N}]/gu, "").toUpperCase()

/**
 * Returns true when a resolved postcode exactly matches a unit-grade code.
 *
 * The parsed span must match a shape in {@link UNIT_GRADE_POSTCODE} or, when `country`
 * is given, that country's entry in {@link COUNTRY_UNIT_GRADE_POSTCODE}.
 * The resolver hit name must match the full parsed code rather than a prefix.
 *
 * The caller must also confirm that a coordinate is present.
 * The Node ladder, street-tier guard, and demo pin ranking share this check.
 */
export function isUnitGradePostcodeHit(parsed: string, resolverName: string | null, country?: string | null): boolean {
	const value = parsed.trim()

	if (!value) return false

	const matchesShape =
		UNIT_GRADE_POSTCODE.some((re) => re.test(value)) ||
		(country != null && (COUNTRY_UNIT_GRADE_POSTCODE[country.trim().toUpperCase()]?.test(value) ?? false))

	if (!matchesShape) return false

	return alnum(resolverName ?? "") === alnum(value)
}

/**
 * Address systems whose area-grade postcode is still finer than the locality containing it —
 * the third granularity tier, between {@link UNIT_GRADE_POSTCODE} and the locality-first default.
 *
 * Whether a postal zone is coarser than its locality depends on the country's administrative geography.
 * Postcode length doesn't predict it.
 *
 * FR and DE both use five-digit codes, but those codes fall on opposite sides of this comparison.
 * France has ~35,000 communes and one code postal can span several, so the commune is finer.
 *
 * A German Gemeinde can be enormous (Berlin is one WOF locality), so the PLZ is finer by a wide margin.
 *
 * Japan's postcode 町域 is finer than its municipality.
 * A six-digit Singapore postcode identifies one building, so its point represents the address.
 *
 * Membership is earned by a full-panel measurement against the locality-first default.
 * The US is absent on purpose.
 *
 * Its rooftop cascade runs only for US addresses, so only rows it cannot place
 * reach an administrative decision.
 * Those rows skew rural, where a locality centroid sits close and a ZIP zone is wide.
 */
export const AREA_POSTCODE_FINER_THAN_LOCALITY: ReadonlySet<string> = new Set(["DE", "JP", "SG"])

/**
 * Returns true when this country's area-grade postcode outranks its locality.
 *
 * An absent or unknown country returns false.
 * An unscoped query therefore uses the locality-first convention.
 */
export function areaPostcodeLeadsLocality(country: string | null): boolean {
	return country != null && AREA_POSTCODE_FINER_THAN_LOCALITY.has(country.trim().toUpperCase())
}
