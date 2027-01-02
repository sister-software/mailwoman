// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import {
	splitStreetHouseNumberDesignator,
	splitStreetTrailingHouseNumberPrefix,
	stripLeadingHouseNumberDesignator,
	usesStreetHouseNumberDesignator,
} from "@mailwoman/codex/labels/house-number/designator"
import { collectNodes, walkNodes } from "@mailwoman/core/decoder"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

const STREET_NAME_TAGS = new Set(["street", "street_prefix", "street_prefix_particle", "street_suffix"])

/**
 * Assembles the ordered surface text of a street node and its street-part descendants.
 */
export function assembleStreetValue(streetNode: AddressNode, directionalUnit?: AddressNode): string {
	const parts = collectNodes([streetNode], (n) => STREET_NAME_TAGS.has(n.tag) && n.value.trim().length)

	if (directionalUnit && directionalUnit.value.trim()) {
		parts.push(directionalUnit)
	}

	parts.sort((a, b) => a.start - b.start)

	return parts.map((n) => n.value.trim()).join(" ")
}

/**
 * One `(street, house_number)` pair to probe against address-point or interpolation registers.
 *
 * When a country's house-number designator (`No.`/`Nomor`) stayed attached to `street`,
 * `streetValue` and `numberValue` hold the cleaned surfaces ahead of a confirmed lookup hit.
 */
export interface StreetNumberPair {
	street: AddressNode
	houseNumber: AddressNode
	streetValue?: string
	numberValue?: string
	syntheticHouseNumber?: boolean
}

/**
 * Returns whether any resolved or country-scoped node in `roots` belongs to a country
 * whose convention marks street-trailing house numbers with an explicit designator.
 */
export function hasStreetDesignatorCountry(roots: readonly AddressNode[]): boolean {
	for (const node of walkNodes(roots)) {
		const resolved = node.metadata?.["resolver_country"]

		if (typeof resolved === "string" && usesStreetHouseNumberDesignator(resolved)) return true

		const scope = node.metadata?.["postcode_country_scope"] ?? node.metadata?.["explicit_country_scope"]

		if (typeof scope === "string" && usesStreetHouseNumberDesignator(scope)) return true
	}

	return false
}

function syntheticHouseNumberNode(source: AddressNode, value: string): AddressNode {
	return {
		tag: "house_number",
		value,
		start: source.start,
		end: source.end,
		confidence: source.confidence,
		children: [],
	}
}

function pairGap(pair: { street: AddressNode; houseNumber: AddressNode }): number {
	const { street, houseNumber } = pair

	if (houseNumber.end <= street.start) return street.start - houseNumber.end

	return houseNumber.start - street.end + 1
}

/**
 * Strips a trailing house-number designator (with or without its number) from a street surface.
 */
export function stripStreetDesignatorTail(street: string): string {
	return (
		splitStreetHouseNumberDesignator(street)?.street ?? splitStreetTrailingHouseNumberPrefix(street)?.street ?? street
	)
}

/**
 * Returns the street surface string to probe for `pair`.
 */
export function pairStreetSurface(pair: StreetNumberPair, directionalUnit?: AddressNode): string {
	return pair.streetValue ?? assembleStreetValue(pair.street, directionalUnit)
}

/**
 * Returns the house-number surface string to probe for `pair`.
 */
export function pairHouseNumberSurface(pair: StreetNumberPair): string {
	return pair.numberValue ?? pair.houseNumber.value
}

/**
 * Updates `street` and `houseNumber` with cleaned surfaces after an address-point hit confirms a split pair.
 */
export function commitMatchedPairSurfaces(pair: StreetNumberPair): void {
	if (pair.streetValue && !pair.street.children.some((child) => STREET_NAME_TAGS.has(child.tag))) {
		pair.street.value = pair.streetValue
	}

	if (pair.numberValue) {
		pair.houseNumber.value = pair.numberValue
	}

	if (pair.syntheticHouseNumber) {
		pair.street.children = [...pair.street.children, pair.houseNumber]
	}
}

/**
 * Extracts every `(street, house_number)` pair in `roots`, ordered nearest-first.
 *
 * For countries that mark trailing house numbers with an explicit designator
 * (Indonesian `No.`/`Nomor`), an absorbed street span yields cleaned lookup pairs.
 */
export function extractStreetNumberPairs(roots: readonly AddressNode[]): StreetNumberPair[] {
	const streets: AddressNode[] = []
	const numbers: AddressNode[] = []
	const units: AddressNode[] = []

	for (const node of walkNodes(roots)) {
		if (node.tag === "street") {
			streets.push(node)
		}

		if (node.tag === "house_number") {
			numbers.push(node)
		}

		if (node.tag === "unit") {
			units.push(node)
		}
	}

	const usesDesignator = streets.length > 0 && hasStreetDesignatorCountry(roots)

	if (!numbers.length) {
		if (!usesDesignator) return []

		const splitPairs: StreetNumberPair[] = []

		for (const street of streets) {
			for (const unit of units) {
				const rawUnit = unit.value.trim()
				const stripped = stripLeadingHouseNumberDesignator(rawUnit)

				if (stripped && stripped !== rawUnit && /\d/u.test(stripped)) {
					splitPairs.push({
						street,
						houseNumber: syntheticHouseNumberNode(unit, stripped),
						syntheticHouseNumber: true,
					})
				}
			}

			const split = splitStreetHouseNumberDesignator(assembleStreetValue(street))

			if (split) {
				splitPairs.push({
					street,
					houseNumber: syntheticHouseNumberNode(street, split.number),
					streetValue: split.street,
					syntheticHouseNumber: true,
				})
			}
		}

		return splitPairs
	}

	const rawPairs = streets
		.flatMap((street) => numbers.map((houseNumber) => ({ street, houseNumber })))
		.toSorted((a, b) => pairGap(a) - pairGap(b))

	if (!usesDesignator) return rawPairs

	const expanded: StreetNumberPair[] = []

	for (const pair of rawPairs) {
		const split = splitStreetTrailingHouseNumberPrefix(assembleStreetValue(pair.street))

		if (!split) {
			expanded.push(pair)

			continue
		}

		if (!split.numberPrefix) {
			expanded.push({ ...pair, streetValue: split.street })

			continue
		}

		const gap = pair.houseNumber.start - pair.street.end

		if (gap >= 0 && gap <= 1) {
			const separator = gap === 0 ? "" : " "

			expanded.push({
				...pair,
				streetValue: split.street,
				numberValue: `${split.numberPrefix}${separator}${pair.houseNumber.value.trim()}`,
			})
		}

		if (/\d/u.test(split.numberPrefix)) {
			expanded.push({
				street: pair.street,
				houseNumber: syntheticHouseNumberNode(pair.street, split.numberPrefix),
				streetValue: split.street,
				syntheticHouseNumber: true,
			})
		}

		expanded.push({ ...pair, streetValue: split.street })
	}

	return expanded
}
