// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Address layouts written as tagged templates in print order: interpolations are slots
 *   and the literal text between them is a connector.
 *
 *   A node that renders no value drops out together with its connector.
 *   An interior connector renders only when both neighbors rendered.
 *   An edge connector binds to the one slot it touches.
 *
 *   The evaluator lives in `render.ts`, so modules that only need the layout table do not load it.
 */

import { COMPONENT_TAGS, type ComponentTag } from "#component"

/**
 * A slot that renders one component tag's value, or no text when the value is absent.
 */
export interface AddressSlot {
	readonly tag: ComponentTag
	/**
	 * The text the slot renders when the value is absent, as Puerto Rico's postal
	 * form writes `PR` after the town.
	 *
	 * The rendered text then counts as that tag, so a corpus row labels it.
	 */
	readonly fallback?: string
	/**
	 * Fixed text printed against the value, as Croatia writes `HR-` before its postcode.
	 *
	 * It belongs to the written code, so it renders inside the slot's piece
	 * and a corpus row labels it with the value.
	 * A value that already starts with it doesn't get it twice.
	 */
	readonly prefix?: string
	/**
	 * The other forms the postal operator documents for the value, each printed in its
	 * share of renders that pass a form draw, as Croatia's domestic `10000 ZAGREB`
	 * beside the `HR-10000 ZAGREB` it prints on mail from abroad.
	 *
	 * A render without a draw prints {@linkcode prefix} before a value that lacks one,
	 * and a value that already holds a prefix as given.
	 */
	readonly otherForms?: readonly PrefixForm[]
}

/**
 * One printed form of a prefixed value and the share of drawn renders that print it.
 */
export interface PrefixForm {
	/**
	 * The text printed against the value, or the empty string for the bare value.
	 */
	readonly prefix: string
	/**
	 * The share of renders that pass a form draw and print this form, between 0 and 1.
	 */
	readonly share: number
}

/**
 * A slot for `tag` that renders `text` when the address gives no value, such as `fixedSlot("region", "PR")`.
 */
export function fixedSlot(tag: ComponentTag, text: string): AddressSlot {
	return Object.freeze({ tag, fallback: text })
}

/**
 * A slot for `tag` that prints `prefix` before its value, such as
 * `prefixedSlot("postcode", "HR-")`, and in a drawn render each of `otherForms` in its share,
 * such as `prefixedSlot("postcode", "HR-", [{ prefix: "", share: 0.5 }])`.
 */
export function prefixedSlot(tag: ComponentTag, prefix: string, otherForms?: readonly PrefixForm[]): AddressSlot {
	return otherForms?.length
		? Object.freeze({ tag, prefix, otherForms: Object.freeze(otherForms.map((form) => Object.freeze({ ...form }))) })
		: Object.freeze({ tag, prefix })
}

/**
 * Literal text that renders only between neighbors that rendered.
 *
 * The `addr` template creates connectors from the text between interpolations.
 */
export interface AddressConnector {
	readonly connector: string
}

/**
 * A choice that renders its first alternative with output.
 *
 * The street line uses it to choose between an intersection and a street address.
 */
export interface AddressAlternation {
	readonly alternatives: readonly AddressLayout[]
}

/**
 * One element of a layout line.
 */
export type AddressAtom = AddressSlot | AddressConnector | AddressAlternation | AddressLayout

/**
 * Lines of atoms in print order.
 *
 * The caller chooses how lines are joined for single-line output.
 */
export interface AddressLayout {
	readonly lines: ReadonlyArray<readonly AddressAtom[]>
	/**
	 * Indices of lines whose preceding break becomes a space in single-line output,
	 * in place of the system's join.
	 *
	 * Each index refers to the line after the break.
	 * `evaluateLines` drops empty lines without moving the index.
	 */
	readonly softBreakBefore?: ReadonlySet<number>
}

/**
 * Returns a copy of the layout with a soft break before the line that starts with `tag`,
 * found by tag so edits to earlier lines do not move the mark.
 *
 * When no line after the first starts with `tag`, the layout is unchanged.
 */
export function withSoftBreakBefore(layout: AddressLayout, tag: string): AddressLayout {
	const index = layout.lines.findIndex((line) => {
		const first = line.find((atom) => !isConnector(atom))

		return Boolean(first && isSlot(first) && first.tag === tag)
	})

	if (index <= 0) return layout

	return { ...layout, softBreakBefore: new Set([...(layout.softBreakBefore ?? []), index]) }
}

/**
 * Returns whether an atom is a slot.
 */
export function isSlot(atom: AddressAtom): atom is AddressSlot {
	return "tag" in atom
}

/**
 * Returns whether an atom is a connector.
 */
export function isConnector(atom: AddressAtom): atom is AddressConnector {
	return "connector" in atom
}

/**
 * Returns whether an atom is an alternation.
 */
export function isAlternation(atom: AddressAtom): atom is AddressAlternation {
	return "alternatives" in atom
}

/**
 * Returns whether an atom is a nested layout.
 */
export function isLayout(atom: AddressAtom): atom is AddressLayout {
	return "lines" in atom
}

/**
 * A slot for every {@linkcode ComponentTag}, keyed by tag.
 *
 * Layouts reference `SLOTS.<tag>` so that a misspelled tag fails to compile.
 */
export const SLOTS: Readonly<Record<ComponentTag, AddressSlot>> = Object.freeze(
	Object.fromEntries(COMPONENT_TAGS.map((tag) => [tag, Object.freeze({ tag })])) as Record<ComponentTag, AddressSlot>
)

/**
 * Creates an alternation that renders the first alternative with output.
 */
export function either(...alternatives: readonly AddressLayout[]): AddressAlternation {
	return { alternatives }
}

/**
 * The post-office box line, printed directly above the street line. libaddressinput has no
 * box field, so this placement is defined here and a record holding both prints both lines.
 */
const poBoxLine = SLOTS.po_box

/**
 * The street line with the number first, used by anglophone systems and France.
 */
export const numberFirstStreet: AddressLayout = addr`${poBoxLine}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.house_number} ${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${SLOTS.street} ${SLOTS.street_suffix} ${SLOTS.unit}`
)}`

/**
 * The street line with the number first and a comma before the name, used by India.
 */
export const numberFirstCommaStreet: AddressLayout = addr`${poBoxLine}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.house_number}, ${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${SLOTS.street} ${SLOTS.street_suffix} ${SLOTS.unit}`
)}`

/**
 * The comma-separated number-first street line without a PO box or trailing unit slot.
 *
 * A country layout places `${po_box}` and `${unit}` above `${venue}` and this line,
 * as India Post's UPU description prints `Flat 408` above `Tagore Road Hostel`.
 */
export const numberFirstCommaStreetNoUnit: AddressLayout = addr`${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.house_number}, ${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${SLOTS.street} ${SLOTS.street_suffix}`
)}`

/**
 * The street line with the number after the name, used by German-order systems and Italy.
 */
export const numberLastStreet: AddressLayout = addr`${poBoxLine}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${SLOTS.street} ${SLOTS.street_suffix} ${SLOTS.house_number} ${SLOTS.unit}`
)}`

/**
 * The street line with the number after the name and a comma between them, as in `Calle Mayor, 12`,
 * which Brazil uses and Spain's corpus recipe renders alongside the space form because people type both.
 */
export const numberLastCommaStreet: AddressLayout = addr`${poBoxLine}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${SLOTS.street} ${SLOTS.street_suffix}, ${SLOTS.house_number} ${SLOTS.unit}`
)}`

/**
 * The street line with the unit before the number, as Australia Post prints `LEVEL 6 51 JACOBSON ST`.
 */
export const unitFirstStreet: AddressLayout = addr`${poBoxLine}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.unit} ${SLOTS.house_number} ${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${SLOTS.street} ${SLOTS.street_suffix}`
)}`

/**
 * The street line with the number first and the unit on its own line above it,
 * as Bermuda prints `Upper Apt # 1` above `9 Leafy Lane`.
 */
export const unitLineNumberFirstStreet: AddressLayout = addr`${poBoxLine}
${SLOTS.unit}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.house_number} ${SLOTS.street_prefix} ${SLOTS.street_prefix_particle} ${SLOTS.street} ${SLOTS.street_suffix}`
)}`

/**
 * Returns `street` with its post-office box line printed below the street rather than
 * above it, as Cabo Verde prints `Rua 5 de Julho 138/Platô` above `C.P. 38`.
 *
 * A layout whose first line isn't the box line is returned unchanged.
 */
export function withPoBoxBelow(street: AddressLayout): AddressLayout {
	const [first, ...rest] = street.lines

	if (!first || first.length !== 1 || first[0] !== poBoxLine) return street

	return { ...street, lines: [...rest, first] }
}

/**
 * The Han-script street line, with the name and number written together, as in `佐敦道21號`;
 * a space between them is a romanized convention and is wrong in Han script.
 */
export const hanStreet: AddressLayout = addr`${poBoxLine}
${either(
	addr`${SLOTS.intersection_a} & ${SLOTS.intersection_b}`,
	addr`${SLOTS.street_prefix}${SLOTS.street_prefix_particle}${SLOTS.street}${SLOTS.street_suffix}${SLOTS.house_number}${SLOTS.unit}`
)}`

/**
 * Builds a layout from a tagged template.
 *
 * A newline in the literal text starts a new line.
 * Other literal text becomes a connector.
 *
 * Each interpolation is a slot, an alternation or a nested layout.
 */
export function addr(strings: TemplateStringsArray, ...values: readonly AddressAtom[]): AddressLayout {
	const lines: AddressAtom[][] = [[]]

	const push = (atom: AddressAtom): void => {
		lines.at(-1)!.push(atom)
	}

	for (const [index, raw] of strings.entries()) {
		// Template literal segments come from source code, so their size is fixed.
		// oxlint-disable-next-line mailwoman/prefer-spliterator -- bounded by the source text, see above
		const segments = raw.split("\n")

		for (const [segmentIndex, segment] of segments.entries()) {
			if (segmentIndex > 0) {
				lines.push([])
			}

			if (segment) {
				push({ connector: segment })
			}
		}

		const value = values[index]

		if (value) {
			push(value)
		}
	}

	return { lines: lines.filter((line) => line.length) }
}
