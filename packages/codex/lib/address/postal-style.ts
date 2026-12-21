// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The postal authority's own form of an address, per country: the case it prints in,
 *   the punctuation it drops, and the gap it leaves before the postcode.
 *
 *   `formatAddressRow` applies a country's entry when the caller asks for the postal form.
 */

import type { ComponentTag } from "#component"

/**
 * Upper case, lower case, or the case the components were given in.
 */
export type AddressCasing = "upper" | "lower" | null

/**
 * One postal authority's rules for printing an address.
 */
export interface PostalStyle {
	/**
	 * The case the authority prints in.
	 */
	readonly casing: AddressCasing
	/**
	 * Component tags printed in upper case when {@linkcode casing} is `null` and the caller
	 * doesn't override `casing`, such as Royal Mail's post town and postcode lines.
	 */
	readonly uppercaseTags?: readonly ComponentTag[]
	/**
	 * Whether periods and commas are dropped.
	 *
	 * A hyphen, as in a ZIP+4 code, and a slash, as in `1/2`, are kept.
	 */
	readonly dropPunctuation: boolean
	/**
	 * The whitespace written before the postcode.
	 */
	readonly postcodeGap: string
	/**
	 * Where the authority states these rules.
	 */
	readonly source: string
}

/**
 * Postal styles keyed by ISO 3166-1 alpha-2 code.
 *
 * A country absent here has no recorded postal style, and its postal form is
 * its ordinary form with the caller's casing.
 */
export const POSTAL_STYLES: Readonly<Partial<Record<string, PostalStyle>>> = Object.freeze({
	US: Object.freeze({
		casing: "upper",
		dropPunctuation: true,
		postcodeGap: "  ",
		source:
			"USPS, Business Mail 101, Delivery Address (pe.usps.com/businessmail101?ViewName=DeliveryAddress): " +
			"uppercase letters, no punctuation, and two spaces between the state and the ZIP Code",
	}),
	FR: Object.freeze({
		casing: "upper",
		dropPunctuation: true,
		postcodeGap: " ",
		source:
			"La Poste, Adressage des plis SP 8855 Volume 2 (v1.14) / AFNOR NF Z 10-011: " +
			"uppercase letters, no punctuation, and one space between the five-digit postcode and the locality",
	}),
	DE: Object.freeze({
		casing: null,
		dropPunctuation: false,
		postcodeGap: " ",
		source:
			"Deutsche Post, Briefumschlag beschriften & Brief richtig adressieren " +
			"(deutschepost.de/de/b/briefumschlag-richtig-beschriften.html) / DIN 5008: " +
			"mixed case preserving ß and umlauts, punctuation kept, and one space between the PLZ and the locality",
	}),
	GB: Object.freeze({
		casing: null,
		uppercaseTags: Object.freeze(["locality", "postcode", "country"] as const),
		dropPunctuation: true,
		postcodeGap: " ",
		source:
			"Royal Mail Addressing Guidelines / UPU Postal Addressing Systems gbrEn.pdf (2011-11): " +
			"mixed-case delivery lines, uppercase post town and postcode, and no commas or periods",
	}),
	CA: Object.freeze({
		casing: "upper",
		dropPunctuation: true,
		postcodeGap: "  ",
		source:
			"Canada Post, Addressing Guidelines (canadapost-postescanada.ca) / UPU Postal Addressing Systems canEn.pdf (2014-9): " +
			"uppercase letters, no punctuation, and two spaces between the province symbol and the postal code",
	}),
})

/**
 * Returns the postal style recorded for `country`, or null when none is recorded.
 */
export function postalStyleForCountry(country: string): PostalStyle | null {
	return POSTAL_STYLES[country.trim().toUpperCase()] ?? null
}

/**
 * Applies a casing to one value.
 */
export function applyCasing(value: string, casing: AddressCasing): string {
	if (casing === "upper") return value.toUpperCase()

	if (casing === "lower") return value.toLowerCase()

	return value
}

/**
 * Replaces every period and comma with a space and collapses the whitespace that leaves, line by line.
 */
export function dropAddressPunctuation(value: string): string {
	return value
		.replaceAll(/[.,]/g, " ")
		.replaceAll(/[ \t]+/g, " ")
		.replaceAll(/ ?\n ?/g, "\n")
		.trim()
}
