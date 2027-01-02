// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Containment rule for the address tree.
 *
 *   Each tag lists permitted parents in priority order (most-preferred first).
 *   The tree builder resolves each span's parent by walking this list and picking the
 *   first tag that has at least one labeled span. if multiple spans share that tag,
 *   the one nearest to this span in char distance wins.
 *
 *   Spans whose tag is absent from this map (or has no labeled parent) become roots.
 *
 *   Tags absent from a map are treated as root-only (no parent ever accepted).
 *
 *   ## Per-system containment (anti-lock-in)
 *
 *   Address systems disagree on hierarchy: a US street address nests `house_number → street →
 *   locality`, while a Japanese block address nests `building_number → sub_block → block →
 *   district` — there's no `street` parent at all. Today a single global map suffices only because
 *   the tag sets don't collide, but the moment the resolver or tree builder hardcodes the Western
 *   shape, retrofitting a second system gets expensive (DeepSeek resolver consult, 2026-05-30).
 *
 *   The cheap insurance is this indirection: callers ask `containmentFor(system)`
 *   rather than importing one global constant.
 *   Every system resolves to `WESTERN_PARENT_OF`, and a country that numbers houses
 *   inside settlements to `SETTLEMENT_PARENT_OF`.
 *
 *   When a distinct system map lands (Phase 6 JP), it slots in here with zero call-site churn.
 *   See `AddressSystem` in `./types.ts`.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import {
	numbersHousesInSettlements,
	SETTLEMENT_HOUSE_NUMBER_PARENTS,
} from "@mailwoman/codex/labels/house-number/settlement"
import type { AddressSystem } from "@mailwoman/sdk/wire/geocode"
/**
 * Preferred-parent ordering for each tag.
 *
 * Empty / missing = always root.
 */
export const WESTERN_PARENT_OF: Partial<Record<ComponentTag, ComponentTag[]>> = {
	// Universal coarse — containment follows geographic granularity.
	region: ["country"],
	subregion: ["region", "country"],
	locality: ["subregion", "region", "country"],
	dependent_locality: ["locality"],
	postcode: ["locality", "subregion", "region", "country"],
	cedex: ["postcode", "locality"],

	// Street-level — street nests inside locality. house_number/unit/intersections nest inside street.
	street: ["locality_unit", "dependent_locality", "locality", "subregion", "region"],
	street_prefix: ["street"],
	street_prefix_particle: ["street_prefix", "street"],
	street_suffix: ["street"],
	// A CN production team can include a house number with no street (`古北口村南关生产队6号`).
	// A JP block address anchors its house number to `sub_block`, `block`, or `district`.
	house_number: ["street", "locality_unit", "sub_block", "block", "district"],
	// `venue` is here for the SUB-venue case — `Terminal 5` of `Heathrow Airport`,
	// `Gate 12` of `Manchester Airport`.
	// The table modeled `attention: ["venue"]` but not a unit of a venue, so `validateTree`
	// reported a correct, passing parse (gb-subvenue-heathrow-terminal) as a stranded dependent:
	// the interface was narrower than the capability the board already tests.
	unit: ["street", "house_number", "venue"],
	intersection_a: ["street", "locality"],
	intersection_b: ["street", "locality"],

	// Venue / mailing — separate top-level concepts.
	// Attach to street if labeled.
	venue: ["street", "locality"],
	attention: ["venue"],
	po_box: ["locality", "subregion", "region"],

	// JP — declared for forward-compat.
	// This mapping is provisional and may be replaced in Phase 6 by a dedicated `japanese`
	// system map likely supersedes these entries with a no-street hierarchy.
	prefecture: ["country"],
	municipality: ["prefecture"],
	district: ["municipality"],
	block: ["district"],
	sub_block: ["block"],
	building_number: ["sub_block", "block"],
	building_name: ["building_number", "sub_block", "block"],
	// CN — the ordinal chain nests under its parent unit (`孟定农场` → `三分场二队`), else the settlement.
	locality_unit: ["dependent_locality", "locality", "subregion", "region"],
}

/**
 * {@link WESTERN_PARENT_OF} with a house number that may also attach to a dependent locality
 * or a locality, for the countries whose addresses number a building inside a settlement with no street.
 */
const SETTLEMENT_PARENT_OF: Partial<Record<ComponentTag, ComponentTag[]>> = {
	...WESTERN_PARENT_OF,
	house_number: [...(WESTERN_PARENT_OF.house_number ?? []), ...SETTLEMENT_HOUSE_NUMBER_PARENTS],
}

/**
 * The containment map for a given addressing system and country.
 *
 * Every system maps to {@link WESTERN_PARENT_OF} today.
 * The indirection exists so a system-specific map (e.g. Japanese block addressing)
 * can be introduced without touching the tree builder or validator.
 *
 * A country the codex lists in `settlement-house-numbers` gets {@link SETTLEMENT_PARENT_OF}, whose extra
 * house-number parents come after the street, so a number beside a street attaches to it as before.
 * `undefined` (the common case — system not yet detected) uses the default.
 */
export function containmentFor(
	_system?: AddressSystem | null,
	country?: string | null
): Partial<Record<ComponentTag, ComponentTag[]>> {
	return numbersHousesInSettlements(country) ? SETTLEMENT_PARENT_OF : WESTERN_PARENT_OF
}
