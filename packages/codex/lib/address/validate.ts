// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Validates address components against a country's registered postal layout.
 *
 * Required tags are derived from the layout's AST rather than from hard-coded country branches.
 * Fixed fallback slots, delivery-point alternations, postcode-less countries,
 * and block-based layouts stay aligned with the formatting tables.
 */

import { isAlternation, isLayout, isSlot, type AddressAtom, type AddressLayout } from "#address/layout"
import { layoutForCountry, type AddressScript } from "#address/layouts"
import { s42TemplateStatusOf, type S42TemplateStatus } from "#address/s42-templates"
import { COMPONENT_TAGS, type ComponentTag } from "#component"

/**
 * Outcome status returned by {@linkcode validateRequiredComponents}.
 *
 * @public
 */
export const RequiredComponentsStatus = {
	Valid: "valid",
	Incomplete: "incomplete",
	NoLayout: "no_layout",
} as const

/**
 * One of the {@link RequiredComponentsStatus} values.
 *
 * @public
 */
export type RequiredComponentsStatus = (typeof RequiredComponentsStatus)[keyof typeof RequiredComponentsStatus]

/**
 * Component map accepted by {@linkcode validateRequiredComponents}.
 *
 * Null, undefined, and whitespace-only values count as absent.
 *
 * @public
 */
export type ValidationComponentInput = Partial<Record<ComponentTag, string | null | undefined>>

/**
 * Optional settings for {@linkcode validateRequiredComponents}.
 *
 * @public
 */
export interface ValidateRequiredComponentsOptions {
	/**
	 * Script to select when a country defines distinct local and Latin layouts.
	 *
	 * Unset uses the default layout returned by {@linkcode layoutForCountry}.
	 */
	readonly script?: AddressScript
	/**
	 * Explicit layout to validate against instead of looking up `country` in the layout tables.
	 */
	readonly layout?: AddressLayout
}

/**
 * Structured result returned by {@linkcode validateRequiredComponents}.
 *
 * @public
 */
export interface RequiredComponentsValidation {
	/**
	 * `"valid"` when every required slot in the layout is satisfied.
	 *
	 * `"incomplete"` when one or more required slots are absent.
	 * `"no_layout"` when no layout is registered for `country`.
	 */
	readonly status: RequiredComponentsStatus
	/**
	 * Normalized uppercase ISO 3166-1 alpha-2 country code.
	 */
	readonly country: string
	/**
	 * Required component tags absent or whitespace-only in the input.
	 */
	readonly missing: ComponentTag[]
	/**
	 * Valid component tags present with non-empty text in the input.
	 */
	readonly present: ComponentTag[]
	/**
	 * Core required component tags derived from the country's postal layout.
	 */
	readonly expected: ComponentTag[]
	/**
	 * Whether this repository holds a read UPU S42 template for `country`.
	 */
	readonly s42TemplateStatus: S42TemplateStatus
}

const KNOWN_COMPONENT_TAGS: ReadonlySet<string> = new Set(COMPONENT_TAGS)

/**
 * Slots that remain optional even when a layout declares a position for them.
 *
 * Recipient lines, venues, trailing country names, sub-premise units, street modifiers,
 * sub-localities, and optional sorting markers print when provided.
 * Ordinary deliverable addresses omit them.
 */
const OPTIONAL_SLOTS: ReadonlySet<ComponentTag> = new Set([
	"attention",
	"venue",
	"country",
	"unit",
	"po_box",
	"cedex",
	"dependent_locality",
	"subregion",
	"street_prefix",
	"street_prefix_particle",
	"street_suffix",
	"building_name",
	"building_number",
])

/**
 * Jurisdictions whose postal layout includes a `region` slot for provincial
 * or outer-island mail while valid capital-city or urban domestic addresses omit it.
 *
 * - `AZ`: UPU PAS (2019-7) and SAFD (2015-2, 15 of 17 examples) omit region for Baku.
 * - `BY`: UPU PAS (2018-7) and SAFD (2013-10, 24 of 34 examples) omit oblast for Minsk.
 * - `CR`: UPU S42 SAFD (2021-7, 12 of 16 examples) omits region when the 5-digit
 *   postcode encodes the province.
 * - `EC`: UPU S42 SAFD (2019-3, 30 of 40 examples) omits province when the 6-digit postcode encodes it.
 * - `KM`: UPU S42 SAFD (2021-9, 13 of 17 examples) omits island name for Moroni
 *   and Grande Comore addresses.
 * - `RO`: Poșta Română and UPU S42 SAFD (2021-11, 6 of 38 Bucharest examples)
 *   omit județ for Bucharest sectors.
 */
// country-branch: each entry cites a primary postal document showing valid domestic addresses without region.
const OPTIONAL_REGION_COUNTRIES: ReadonlySet<string> = new Set(["AZ", "BY", "CR", "EC", "KM", "RO"])

interface SlotRequirement {
	readonly kind: "slot"
	readonly tag: ComponentTag
	readonly satisfiedBy: readonly ComponentTag[]
}

interface ChoiceRequirement {
	readonly kind: "choice"
	readonly branches: readonly (readonly ComponentTag[])[]
	readonly canonical: readonly ComponentTag[]
}

type LayoutRequirement = SlotRequirement | ChoiceRequirement

function collectLayoutFlags(layout: AddressLayout): {
	hasLocalitySlot: boolean
	hasSubregionSlot: boolean
	hasPoBoxSlot: boolean
} {
	let hasLocalitySlot = false
	let hasSubregionSlot = false
	let hasPoBoxSlot = false

	const visit = (atom: AddressAtom): void => {
		if (isSlot(atom)) {
			if (atom.fallback) return

			if (atom.tag === "locality") {
				hasLocalitySlot = true
			}

			if (atom.tag === "subregion") {
				hasSubregionSlot = true
			}

			if (atom.tag === "po_box") {
				hasPoBoxSlot = true
			}
		} else if (isLayout(atom)) {
			for (const line of atom.lines) {
				for (const inner of line) {
					visit(inner)
				}
			}
		} else if (isAlternation(atom)) {
			for (const alternative of atom.alternatives) {
				visit(alternative)
			}
		}
	}

	visit(layout)

	return { hasLocalitySlot, hasSubregionSlot, hasPoBoxSlot }
}

function collectRequiredBranchTags(layout: AddressLayout): ComponentTag[] {
	const tags: ComponentTag[] = []
	const seen = new Set<ComponentTag>()

	const visit = (atom: AddressAtom): void => {
		if (isSlot(atom)) {
			if (atom.fallback || OPTIONAL_SLOTS.has(atom.tag) || seen.has(atom.tag)) return

			seen.add(atom.tag)
			tags.push(atom.tag)
		} else if (isLayout(atom)) {
			for (const line of atom.lines) {
				for (const inner of line) {
					visit(inner)
				}
			}
		} else if (isAlternation(atom)) {
			const canonical = selectCanonicalBranch(atom.alternatives.map(collectRequiredBranchTags).filter((b) => b.length))

			for (const tag of canonical) {
				if (seen.has(tag)) continue

				seen.add(tag)
				tags.push(tag)
			}
		}
	}

	visit(layout)

	return tags
}

function isIntersectionBranch(branch: readonly ComponentTag[]): boolean {
	return branch.includes("intersection_a") || branch.includes("intersection_b")
}

function isStreetDeliveryBranch(branch: readonly ComponentTag[]): boolean {
	return branch.includes("street") || branch.includes("house_number") || isIntersectionBranch(branch)
}

function selectCanonicalBranch(branches: readonly (readonly ComponentTag[])[]): readonly ComponentTag[] {
	return branches.find((branch) => !isIntersectionBranch(branch)) ?? branches[0] ?? []
}

function extractRequirements(layout: AddressLayout, optionalRegion: boolean): LayoutRequirement[] {
	const { hasLocalitySlot, hasSubregionSlot, hasPoBoxSlot } = collectLayoutFlags(layout)
	const requirements: LayoutRequirement[] = []
	const seenSlots = new Set<ComponentTag>()

	const visit = (atom: AddressAtom): void => {
		if (isSlot(atom)) {
			if (
				atom.fallback ||
				OPTIONAL_SLOTS.has(atom.tag) ||
				(optionalRegion && atom.tag === "region") ||
				seenSlots.has(atom.tag)
			) {
				return
			}

			seenSlots.add(atom.tag)

			// Layouts declaring both `subregion` and `locality` (JP, TW) allow either
			// tier for the municipality rung.
			// Layouts declaring `region` with no `locality` slot (KY, where Cayman Post prints the island
			// name beside the postcode and UPU S42 maps it to `town`) allow either `region` or `locality`.
			const satisfiedBy: readonly ComponentTag[] =
				atom.tag === "locality" && hasSubregionSlot
					? ["locality", "subregion"]
					: atom.tag === "region" && !hasLocalitySlot
						? ["region", "locality"]
						: [atom.tag]

			requirements.push({
				kind: "slot",
				tag: atom.tag,
				satisfiedBy,
			})
		} else if (isLayout(atom)) {
			for (const line of atom.lines) {
				for (const inner of line) {
					visit(inner)
				}
			}
		} else if (isAlternation(atom)) {
			const rawBranches = atom.alternatives.map(collectRequiredBranchTags)

			// An alternation with an empty alternative imposes no mandatory tags.
			if (rawBranches.some((branch) => branch.length === 0)) return

			const canonical = selectCanonicalBranch(rawBranches)
			const branches: (readonly ComponentTag[])[] = [...rawBranches]

			// A layout with a `po_box` slot accepts a post-office box in place of the street delivery line.
			if (hasPoBoxSlot && rawBranches.some(isStreetDeliveryBranch)) {
				branches.push(["po_box"])
			}

			requirements.push({ kind: "choice", branches, canonical })
		}
	}

	visit(layout)

	return requirements
}

function selectClosestBranch(
	choice: ChoiceRequirement,
	presentSet: ReadonlySet<ComponentTag>
): readonly ComponentTag[] {
	let bestBranch = choice.canonical
	let bestMatched = 0
	let bestMissingCount = choice.canonical.filter((tag) => !presentSet.has(tag)).length

	for (const branch of choice.branches) {
		const matched = branch.filter((tag) => presentSet.has(tag)).length

		if (matched === 0) continue

		const missingCount = branch.length - matched

		const isBetter =
			matched > bestMatched ||
			(matched === bestMatched && missingCount < bestMissingCount) ||
			(matched === bestMatched && missingCount === bestMissingCount && branch === choice.canonical)

		if (isBetter) {
			bestBranch = branch
			bestMatched = matched
			bestMissingCount = missingCount
		}
	}

	return bestMatched > 0 ? bestBranch : choice.canonical
}

function collectPresentTags(components: ValidationComponentInput): ComponentTag[] {
	const present: ComponentTag[] = []

	for (const [tag, value] of Object.entries(components)) {
		if (!KNOWN_COMPONENT_TAGS.has(tag)) continue

		if (typeof value === "string" && value.trim().length) {
			present.push(tag as ComponentTag)
		}
	}

	return present
}

/**
 * Validates whether `components` supplies every core required component for `country`'s postal layout.
 *
 * Fixed fallback slots (such as Puerto Rico's `fixedSlot("region", "PR")`) and optional secondary
 * slots (`attention`, `venue`, `unit`, `country`, street affixes, and `dependent_locality`)
 * are excluded from required tags.
 * An `either(...)` alternation is satisfied when any alternative branch is populated.
 *
 * A `po_box` satisfies the street delivery line when the layout declares a `po_box` slot.
 *
 * Countries without a registered layout return `status: "no_layout"` alongside
 * `s42TemplateStatus` rather than falling back to another country's rules.
 *
 * @public
 */
export function validateRequiredComponents(
	components: ValidationComponentInput,
	country: string,
	options?: ValidateRequiredComponentsOptions
): RequiredComponentsValidation {
	const code = country.trim().toUpperCase()
	const s42TemplateStatus = s42TemplateStatusOf(code)
	const present = collectPresentTags(components)
	const layout = options?.layout ?? (code ? layoutForCountry(code, options?.script) : null)

	if (!layout) {
		return {
			status: RequiredComponentsStatus.NoLayout,
			country: code,
			missing: [],
			present,
			expected: [],
			s42TemplateStatus,
		}
	}

	const presentSet = new Set<ComponentTag>(present)
	const requirements = extractRequirements(layout, OPTIONAL_REGION_COUNTRIES.has(code))

	const expected: ComponentTag[] = []
	const expectedSeen = new Set<ComponentTag>()

	const missing: ComponentTag[] = []
	const missingSeen = new Set<ComponentTag>()

	const addExpected = (tag: ComponentTag): void => {
		if (expectedSeen.has(tag)) return

		expectedSeen.add(tag)
		expected.push(tag)
	}

	const addMissing = (tag: ComponentTag): void => {
		if (missingSeen.has(tag)) return

		missingSeen.add(tag)
		missing.push(tag)
	}

	for (const requirement of requirements) {
		if (requirement.kind === "slot") {
			addExpected(requirement.tag)

			if (!requirement.satisfiedBy.some((tag) => presentSet.has(tag))) {
				addMissing(requirement.tag)
			}

			continue
		}

		for (const tag of requirement.canonical) {
			addExpected(tag)
		}

		const satisfied = requirement.branches.some((branch) => branch.every((tag) => presentSet.has(tag)))

		if (satisfied) continue

		const closest = selectClosestBranch(requirement, presentSet)

		for (const tag of closest) {
			if (!presentSet.has(tag)) {
				addMissing(tag)
			}
		}
	}

	return {
		status: !missing.length ? RequiredComponentsStatus.Valid : RequiredComponentsStatus.Incomplete,
		country: code,
		missing,
		present,
		expected,
		s42TemplateStatus,
	}
}
