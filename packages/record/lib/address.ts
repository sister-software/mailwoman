// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type FormatAddressOptions, formatAddress } from "@mailwoman/codex/address/format"
import type { ComponentDict } from "@mailwoman/codex/address/render"
import { standardizeComponents } from "@mailwoman/codex/address/standardize"
import { type ComponentTag, STREET_FAMILY_TAGS } from "@mailwoman/codex/component"
import { normalizeAddressToken } from "@mailwoman/codex/names/normalize"
import type { ResolutionTier } from "@mailwoman/sdk/wire/geocode"
import type { GeoCoordinate } from "@mailwoman/spatial"

const BLOCKING_SLOT_MAP = {
	po_box: "po",
	house_number: "hn",
	street_prefix: "st",
	street_prefix_particle: "st",
	street: "st",
	street_suffix: "st",
	intersection_a: "ix",
	intersection_b: "ix",
	unit: "un",
	building_name: "bn",
	building_number: "bnum",
	block: "blk",
	sub_block: "sblk",
	locality_unit: "lu",
	dependent_locality: "dl",
	district: "dist",
	municipality: "mun",
	locality: "loc",
	subregion: "sr",
	prefecture: "pref",
	region: "reg",
	cedex: "cx",
	postcode: "pc",
	country: "cc",
} as const satisfies Record<Exclude<ComponentTag, "venue" | "attention">, string>

type BlockingSlot = (typeof BLOCKING_SLOT_MAP)[keyof typeof BLOCKING_SLOT_MAP]

const BLOCKING_SLOT_ORDER: readonly BlockingSlot[] = [
	"po",
	"hn",
	"st",
	"ix",
	"un",
	"bn",
	"bnum",
	"blk",
	"sblk",
	"lu",
	"dl",
	"dist",
	"mun",
	"loc",
	"sr",
	"pref",
	"reg",
	"cx",
	"pc",
	"cc",
]

/**
 * Builds a deterministic, script-preserving pre-geocode blocking key from parsed address components.
 *
 * Exhaustive over `Exclude<ComponentTag, "venue" | "attention">`.
 * When `country` (explicit or `components.country`) is present, runs Stage-1 national standardization
 * before folding each slot. Collapses `STREET_FAMILY_TAGS` into one `st=` slot, sorts
 * `intersection_a`/`intersection_b` lexicographically into `ix=`, and prefixes every emitted slot
 * (`hn=...|st=...|loc=...`) to prevent positional collisions.
 */
export function addressBlockingKey(components: ComponentDict, country?: string | null): string {
	const countryInput = (country ?? components.country ?? "").trim()

	const normalized = countryInput
		? standardizeComponents(components, countryInput, { standard: "national" }).components
		: components

	const slots = new Map<BlockingSlot, string>()

	const streetParts: string[] = []

	for (const tag of STREET_FAMILY_TAGS) {
		const raw = normalized[tag]

		if (!raw) continue

		const folded = normalizeAddressToken(raw)

		if (folded) {
			streetParts.push(folded)
		}
	}

	if (streetParts.length) {
		slots.set("st", streetParts.join(" "))
	}

	const intersectionParts = [normalized.intersection_a, normalized.intersection_b]
		.map((v) => (v ? normalizeAddressToken(v) : ""))
		.filter((v) => v.length > 0)
		.toSorted()

	if (intersectionParts.length) {
		slots.set("ix", intersectionParts.join(" "))
	}

	for (const tag of Object.keys(BLOCKING_SLOT_MAP) as Array<keyof typeof BLOCKING_SLOT_MAP>) {
		const slot = BLOCKING_SLOT_MAP[tag]

		if (slot === "st" || slot === "ix") continue

		const raw = normalized[tag]

		if (!raw) continue

		const folded = normalizeAddressToken(raw)

		if (folded) {
			slots.set(slot, folded)
		}
	}

	const parts: string[] = []

	for (const slot of BLOCKING_SLOT_ORDER) {
		const value = slots.get(slot)

		if (value) {
			parts.push(`${slot}=${value}`)
		}
	}

	return parts.join("|")
}

/**
 * Removes tagged slot prefixes (`hn=`, `st=`, …) from a {@linkcode addressBlockingKey} string
 * so fuzzy similarity metrics compare raw normalized values without inflating prefix scores.
 */
export function stripBlockingKeyPrefixes(blockingKey: string | null | undefined): string | null {
	if (!blockingKey) return null

	const values = blockingKey
		.split("|")
		.map((part) => {
			const eq = part.indexOf("=")

			return eq !== -1 ? part.slice(eq + 1) : part
		})
		.filter((v) => v.length > 0)

	return values.length ? values.join(" ") : null
}

/**
 * One resolved admin-hierarchy ancestor (most specific first), for spelling-invariant blocking.
 */
export interface HierarchyNode {
	tag: string
	value: string
	placeID: string | null
}

/**
 * A resolved geocode attached to an address record — the location signal the matcher scores on.
 */
export interface AddressGeocode {
	coordinate: GeoCoordinate
	tier: ResolutionTier

	/**
	 * Gives the uncertainty radius in meters.
	 *
	 * It is `null` on the admin tier and whenever the tier reports none.
	 */
	uncertaintyMeters: number | null

	/**
	 * Lists the resolved admin hierarchy from the locality up to the country.
	 */
	hierarchy: HierarchyNode[] | null

	/**
	 * Marks a delivery point, such as a PO box, rather than a building,
	 * so the coordinate doesn't locate the addressee.
	 */
	poBox: boolean | null

	/**
	 * Marks a multi-unit building whose records share one coordinate,
	 * so the coordinate cannot distinguish units.
	 */
	multiUnit: boolean | null

	/**
	 * Resolved target-country canonical address text used to anchor cross-script `PostalAddressID` minting.
	 */
	canonicalAddress?: string | null

	/**
	 * Resolved ISO 3166-1 alpha-2 country code.
	 */
	country?: string | null

	/**
	 * Resolved subdivision or region code.
	 */
	region?: string | null

	/**
	 * Optional authoritative external persistent identifier (UPRN, BAN `id`, G-NAF PID, NAD UUID).
	 */
	externalID?: string | null

	/**
	 * Wire source identifier for {@link externalID}.
	 */
	externalSource?: string | null
}

/**
 * Describes the postal address record with parsed components plus a pre-geocode blocking key.
 *
 * It may also include formatted text, raw input or a resolved geocode.
 */
export interface PostalAddress {
	/**
	 * Holds the parsed address components keyed by component tag.
	 */
	components: ComponentDict

	/**
	 * Holds the tagged, script-preserving pre-geocode blocking key built by {@linkcode addressBlockingKey}.
	 */
	blockingKey: string

	/**
	 * Gives a human-readable single-line form for display.
	 */
	formatted: string | null

	geocode: AddressGeocode | null

	/**
	 * Keeps the original free-text input for provenance.
	 */
	raw: string | null
}

/**
 * Options for {@linkcode toPostalAddress}.
 */
export interface ToPostalAddressOptions {
	/**
	 * Supplies the country for formatting as an ISO-2 code or a name.
	 *
	 * @defaultValue the `country` component.
	 */
	country?: string | null

	/**
	 * Supplies the original free-text input to keep as provenance.
	 */
	raw?: string | null

	/**
	 * Indicates whether to compute the `formatted` string.
	 *
	 * @defaultValue `true`
	 */
	format?: boolean

	/**
	 * Passes options to the formatter, defaulting to a single line joined with `", "`.
	 */
	formatOptions?: FormatAddressOptions
}

/**
 * Builds a {@linkcode PostalAddress} from parsed components, always filling the pre-geocode blocking key
 * and, unless `format` is `false`, the formatted address.
 *
 * Attach a geocode separately with {@linkcode withGeocode}.
 */
export function toPostalAddress(components: ComponentDict, opts: ToPostalAddressOptions = {}): PostalAddress {
	const country = opts.country ?? components.country ?? ""

	const formatted =
		opts.format === false ? null : formatAddress(components, country, opts.formatOptions ?? { separator: ", " })

	return {
		components,
		blockingKey: addressBlockingKey(components, country),
		formatted: formatted || null,
		geocode: null,
		raw: opts.raw ?? null,
	}
}

/**
 * Attach (or replace) a resolved geocode on an address record, returning a new record.
 */
export function withGeocode(record: PostalAddress, geocode: AddressGeocode): PostalAddress {
	return { ...record, geocode }
}
