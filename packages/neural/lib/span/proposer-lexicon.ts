// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Codex-backed lexicon for the Stage 2.7 span proposer (`@mailwoman/core/pipeline`'s `proposeSpans`).
 *
 *   Core stays codex-free. this module assembles the proposer's designator vocabulary from the
 *   provenance-tracked `@mailwoman/codex` tables — USPS Pub-28 C2 secondary unit designators,
 *   USPS PO-box designators, Australia Post amas delivery types, NZ Post ADV358 delivery-service types.
 *   Which systems are loaded conditions the proposer's locale-dependent readings
 *   (the AU/NZ `Flat 2/14` split exists only when those tables are present).
 *
 *   No entry here is hand-invented (the provenance-first rule): every token/pattern
 *   derives from a codex table row.
 *   AU `MS` (Mail Service) and the identifier-less counter types
 *   (care PO, CMA, CPA, Counter Delivery, Poste Restante) are excluded from the mid-text scan regex —
 *   a bare two-letter designator with no required number is exactly the false-positive shape
 *   ("Ms Smith") the AU matcher special-cases. the scan keeps only number-carrying forms.
 */

import type { SystemCode } from "@mailwoman/codex"
import { AU_DELIVERY_SERVICE_DESIGNATORS } from "@mailwoman/codex/au/delivery/service"
import { VENUE_STRUCTURE_MODIFIERS } from "@mailwoman/codex/labels/venue-modifiers"
import { NZ_DELIVERY_SERVICE_TYPES } from "@mailwoman/codex/nz/delivery-service"
import { US_PO_BOX_DESIGNATORS } from "@mailwoman/codex/us/po-box"
import { US_UNIT_DESIGNATOR_VARIANTS, type USUnitDesignator } from "@mailwoman/codex/us/unit/designator"
import type { SpanProposerLexicon } from "@mailwoman/core/pipeline"
import { escapeRegExp } from "@mailwoman/core/strings/regexp"

import {
	AIRPORT_CONTEXT_TERMS,
	MODIFIER_ELIGIBLE_STRUCTURE_DESIGNATORS,
	STREET_FORMING_STRUCTURE_DESIGNATORS,
	VENUE_STRUCTURE_DESIGNATORS,
} from "#labels/venue/structure"

/**
 * USPS Pub-28 C2 canonicals whose designator is descriptive rather than addressing
 * ("Building A" describes the building; "Suite 9" addresses a unit).
 *
 * Inside a bracketed group, these read as annotation content
 * (gold convention 2 of the punctuation-stress eval).
 */
const WEAK_CANONICALS: ReadonlySet<string> = new Set([
	"BUILDING",
	"FRONT",
	"REAR",
	"SIDE",
	"UPPER",
	"LOWER",
	"KEY",
	"STOP",
])

/**
 * USPS canonicals that name a level of the building rather than a numbered unit on it.
 */
const LEVEL_CANONICALS: ReadonlySet<string> = new Set(["FLOOR", "BASEMENT", "PENTHOUSE", "LOBBY"])

/**
 * AU/NZ delivery types excluded from the scan regex (no required number / two-letter ambiguity).
 */
const SCAN_EXCLUDED_DELIVERY: ReadonlySet<string> = new Set([
	"MS",
	"CARE PO",
	"CMA",
	"CPA",
	"Counter Delivery",
	"Poste Restante",
])

/**
 * Convert one designator phrase from a codex table into a scan-pattern fragment.
 *
 * Short alphabetic words (≤ 3 chars: "PO", "GPO", "RMB") are treated as
 * initialisms with optional periods/spacing.
 * The punctuation amas tells mailers to strip but deliverable mail still
 * includes ("P.O. Box", "R.M.B 4600").
 *
 * Longer words match literally, with any run of whitespace between them.
 */
function phraseToPattern(phrase: string): string {
	return phrase
		.trim()
		.split(/\s+/)
		.map((word) =>
			/^[A-Za-z]{1,3}$/.test(word) && word.toLowerCase() !== "box" && word.toLowerCase() !== "bag"
				? word
						.split("")
						.map((ch) => `${ch}\\.?`)
						.join("\\s*")
				: escapeRegExp(word)
		)
		.join("\\s+")
}

/**
 * Build the span-proposer lexicon from the codex tables of the requested systems.
 *
 * The result is pure data — safe to share across parses.
 *
 * @defaultValue every system with designator tables in the codex today.
 */
export function buildCodexSpanLexicon(systems: readonly SystemCode[] = ["us", "au", "nz"]): SpanProposerLexicon {
	const sys = new Set<string>(systems)
	// Venue-interior designators (WOF placetypes + OSM aeroway) join the unit vocabulary
	// unconditionally: unlike the postal tables above they're not a property of any mail
	// system, so keying them on a codex `system` would make "Terminal 5" parse in the US
	// and not in the UK for no reason anyone could defend.
	// The formatter still renders through Pub 28.
	// See core/resources/whosonfirst/placetypes/venue-structure.ts for why the decode
	// and format vocabularies are deliberately different sizes.
	const unitDesignators = new Set<string>(VENUE_STRUCTURE_DESIGNATORS)
	const levelDesignators = new Set<string>()
	const weakDesignators = new Set<string>()
	const deliveryPhrases = new Set<string>()

	if (sys.has("us")) {
		for (const canonical of Object.keys(US_UNIT_DESIGNATOR_VARIANTS)) {
			const variants = [canonical, ...US_UNIT_DESIGNATOR_VARIANTS[canonical as USUnitDesignator]]
			const target = LEVEL_CANONICALS.has(canonical) ? levelDesignators : unitDesignators

			for (const v of variants) {
				target.add(v.toLowerCase())

				if (WEAK_CANONICALS.has(canonical)) {
					weakDesignators.add(v.toLowerCase())
				}
			}
		}

		for (const phrase of US_PO_BOX_DESIGNATORS) {
			deliveryPhrases.add(phrase)
		}
	}

	if (sys.has("au")) {
		for (const row of AU_DELIVERY_SERVICE_DESIGNATORS) {
			if (SCAN_EXCLUDED_DELIVERY.has(row.abbreviation)) continue

			if (!row.requiresNumber) continue
			deliveryPhrases.add(row.abbreviation)
			deliveryPhrases.add(row.name)
		}
	}

	if (sys.has("nz")) {
		for (const row of NZ_DELIVERY_SERVICE_TYPES) {
			if (SCAN_EXCLUDED_DELIVERY.has(row.type)) continue

			if (row.identifier === "not-used") continue
			deliveryPhrases.add(row.type)
		}
	}

	// Longest-first so "GPO Box" beats "Box", "Private Bag" beats "Bag".
	// oxlint-disable-next-line unicorn/no-array-sort -- sorts a freshly-built array. toSorted would double-allocate on a hot path
	const alternatives = [...deliveryPhrases].sort((a, b) => b.length - a.length).map(phraseToPattern)

	const deliveryService = alternatives.length
		? new RegExp(String.raw`\b(?:${alternatives.join("|")})\s*#?\s*([A-Za-z]?\d[\dA-Za-z-]*)\b`, "gi")
		: null

	return {
		systems: sys,
		unitDesignators,
		levelDesignators,
		weakDesignators,
		// The venue-interior subset, kept addressable after the merge above so the consuming
		// prior can weight it separately from the postal designators it now shares a set with.
		venueStructureDesignators: new Set<string>(VENUE_STRUCTURE_DESIGNATORS),
		venueStructureModifiers: new Set<string>(VENUE_STRUCTURE_MODIFIERS),
		modifierEligibleStructureDesignators: new Set<string>(MODIFIER_ELIGIBLE_STRUCTURE_DESIGNATORS),
		streetFormingStructureDesignators: new Set<string>(STREET_FORMING_STRUCTURE_DESIGNATORS),
		airportContextTerms: new Set<string>(AIRPORT_CONTEXT_TERMS),
		...(deliveryService ? { deliveryService } : {}),
	}
}
