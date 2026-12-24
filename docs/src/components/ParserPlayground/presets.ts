// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Curated presets for the inline browser-WASM address parser playground.
 *
 * Precomputed chips render multilingual examples immediately with zero network traffic.
 * Live runs load `model.mwn1` and run inference locally inside the browser tab.
 */

import type { ParsedComponent } from "@mailwoman/core/pipeline/client-result"

export interface PlaygroundChip {
	tag: string
	value: string
	confidence?: number
}

export interface PlaygroundPreset {
	id: string
	label: string
	input: string
	kind: string
	note: string
	chips: readonly PlaygroundChip[]
}

/**
 * Converts a preset's curated chips into span-indexed `ParsedComponent` nodes for `AddressRibbonEditor`.
 */
export function buildPresetNodes(preset: PlaygroundPreset): ParsedComponent[] {
	const nodes: ParsedComponent[] = []
	let cursor = 0

	for (const chip of preset.chips) {
		const start = preset.input.indexOf(chip.value, cursor)
		const end = start !== -1 ? start + chip.value.length : null

		if (end != null) {
			cursor = end
		}

		nodes.push({
			tag: chip.tag,
			value: chip.value,
			confidence: chip.confidence ?? 0.96,
			start: start !== -1 ? start : null,
			end,
		})
	}

	return nodes
}

/**
 * Six representative inputs spanning storefront noise, CJK, European postcodes,
 * PO boxes, and non-address junk abstention.
 */
export const PLAYGROUND_PRESETS: readonly PlaygroundPreset[] = [
	{
		id: "us-storefront",
		label: "Storefront + apt",
		input: "Joe's Coffee, 350 5th Ave Apt 4B, New York, NY 10118",
		kind: "structured_address",
		note: "Separates the leading venue name and apartment unit without dropping the street number.",
		chips: [
			{ tag: "venue", value: "Joe's Coffee" },
			{ tag: "house_number", value: "350" },
			{ tag: "street", value: "5th Ave" },
			{ tag: "unit", value: "Apt 4B" },
			{ tag: "locality", value: "New York" },
			{ tag: "region", value: "NY" },
			{ tag: "postcode", value: "10118" },
		],
	},
	{
		id: "uk-locality",
		label: "UK postcode",
		input: "55 Old Oak Common Lane, East Acton, London, W3 7BA",
		kind: "structured_address",
		note: "Preserves the dependent locality (East Acton) alongside London and the full postcode.",
		chips: [
			{ tag: "house_number", value: "55" },
			{ tag: "street", value: "Old Oak Common Lane" },
			{ tag: "dependent_locality", value: "East Acton" },
			{ tag: "locality", value: "London" },
			{ tag: "postcode", value: "W3 7BA" },
		],
	},
	{
		id: "jp-kanji",
		label: "Japanese kanji",
		input: "東京都渋谷区道玄坂1-2-3 渋谷フクラス 8F",
		kind: "structured_address",
		note: "One 22 MB byte-stem model parses unspaced CJK prefecture, ward, block, building, and floor tokens.",
		chips: [
			{ tag: "region", value: "東京都" },
			{ tag: "locality", value: "渋谷区" },
			{ tag: "neighborhood", value: "道玄坂" },
			{ tag: "house_number", value: "1-2-3" },
			{ tag: "venue", value: "渋谷フクラス" },
			{ tag: "unit", value: "8F" },
		],
	},
	{
		id: "de-street",
		label: "German street",
		input: "Straußstraße 27, 12623 Berlin",
		kind: "structured_address",
		note: "Handles native street-before-number ordering and Eszett orthography without ASCII folding.",
		chips: [
			{ tag: "street", value: "Straußstraße" },
			{ tag: "house_number", value: "27" },
			{ tag: "postcode", value: "12623" },
			{ tag: "locality", value: "Berlin" },
		],
	},
	{
		id: "po-box",
		label: "PO box",
		input: "PO Box 1420, Austin, TX 78767",
		kind: "po_box",
		note: "Classifies non-physical mail drops explicitly so couriers never dispatch to a post office box.",
		chips: [
			{ tag: "po_box", value: "PO Box 1420" },
			{ tag: "locality", value: "Austin" },
			{ tag: "region", value: "TX" },
			{ tag: "postcode", value: "78767" },
		],
	},
	{
		id: "junk",
		label: "Delivery note",
		input: "please call before delivery thank you",
		kind: "non_address",
		note: "Abstains on free-text notes instead of hallucinating a city or street match (92.75% non-address abstention).",
		chips: [],
	},
]

/**
 * Human-readable labels for the component tags shown in the playground.
 */
export const TAG_LABELS: Readonly<Record<string, string>> = {
	venue: "Venue",
	house_number: "House #",
	street: "Street",
	unit: "Unit / Floor",
	po_box: "PO Box",
	neighborhood: "Neighborhood",
	dependent_locality: "Suburb",
	locality: "City",
	region: "State / Region",
	postcode: "Postcode",
	country: "Country",
	block: "Block",
}

/**
 * Human-readable labels for query-kind classifications.
 */
export const KIND_LABELS: Readonly<Record<string, string>> = {
	structured_address: "Street address",
	address: "Street address",
	po_box: "PO box",
	intersection: "Intersection",
	postcode_only: "Bare postcode",
	landmark: "Landmark / Venue",
	non_address: "Non-address (abstain)",
}
