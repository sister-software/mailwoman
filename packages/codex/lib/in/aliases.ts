// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Historical and renamed Indian city aliases mapped to their current official English names.
 */

/**
 * Former or commonly written Indian city spellings mapped to their current canonical names.
 */
export const IN_CITY_ALIASES: Readonly<Record<string, string>> = {
	Allahabad: "Prayagraj",
	Aurangabad: "Chhatrapati Sambhajinagar",
	Bangalore: "Bengaluru",
	Baroda: "Vadodara",
	Belgaum: "Belagavi",
	Benares: "Varanasi",
	Bezwada: "Vijayawada",
	Bombay: "Mumbai",
	Calcutta: "Kolkata",
	Calicut: "Kozhikode",
	Cochin: "Kochi",
	Gauhati: "Guwahati",
	Gulbarga: "Kalaburagi",
	Gurgaon: "Gurugram",
	Hubli: "Hubballi",
	Madras: "Chennai",
	Mangalore: "Mangaluru",
	Mysore: "Mysuru",
	Panjim: "Panaji",
	Pondicherry: "Puducherry",
	Poona: "Pune",
	Shimoga: "Shivamogga",
	Trivandrum: "Thiruvananthapuram",
	Vizag: "Visakhapatnam",
}

/**
 * Resolves a historical Indian city name to its current official English spelling,
 * or returns `null` when the input isn't a listed former name.
 */
export function resolveINCityAlias(name: string): string | null {
	const folded = name.trim().toLowerCase()

	if (!folded) return null

	for (const [alias, canonical] of Object.entries(IN_CITY_ALIASES)) {
		if (alias.toLowerCase() === folded) {
			return canonical
		}
	}

	return null
}
