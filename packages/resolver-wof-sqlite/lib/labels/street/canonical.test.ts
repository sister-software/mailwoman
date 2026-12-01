// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	canonicalStreetKey,
	findFuzzyEdit1Streets,
	FUZZY_SCOPE_ROW_LIMIT,
	parseCanonicalStreetKey,
} from "#labels/street/canonical"
import { streetLocaleForCountry } from "#labels/street/locale"

const ES = streetLocaleForCountry("ES")
const FR = streetLocaleForCountry("FR")
const IT = streetLocaleForCountry("IT")
const US = streetLocaleForCountry("US")
const DE = streetLocaleForCountry("DE")
const NL = streetLocaleForCountry("NL")

describe("canonicalStreetKey", () => {
	it("canonicalizes Spanish and Catalan co-official types, connectors, and apostrophes to identical keys", () => {
		expect(canonicalStreetKey("Carrer de Barcelona", ES)).toEqual({
			key: "way barcelona",
			thoroughfareClass: "way",
			core: "barcelona",
		})

		expect(canonicalStreetKey("CALLE BARCELONA", ES)).toEqual({
			key: "way barcelona",
			thoroughfareClass: "way",
			core: "barcelona",
		})

		expect(canonicalStreetKey("C. de los Cabestreros", ES)).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(canonicalStreetKey("C/ de los Cabestreros", ES)).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(canonicalStreetKey("CALLE CABESTREROS", ES)).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(canonicalStreetKey("C. del Amparo", ES)).toEqual({
			key: "way amparo",
			thoroughfareClass: "way",
			core: "amparo",
		})

		expect(canonicalStreetKey("CALLE AMPARO", ES)).toEqual({
			key: "way amparo",
			thoroughfareClass: "way",
			core: "amparo",
		})

		expect(canonicalStreetKey("Calle d'Enric Granados", ES)).toEqual({
			key: "way enric granados",
			thoroughfareClass: "way",
			core: "enric granados",
		})

		expect(canonicalStreetKey("Carrer d’Enric Granados", ES)).toEqual({
			key: "way enric granados",
			thoroughfareClass: "way",
			core: "enric granados",
		})

		expect(canonicalStreetKey("CALLE D'ENRIC GRANADOS", ES)).toEqual({
			key: "way enric granados",
			thoroughfareClass: "way",
			core: "enric granados",
		})

		expect(canonicalStreetKey("P.º de la Castellana", ES)).toEqual({
			key: "promenade castellana",
			thoroughfareClass: "promenade",
			core: "castellana",
		})

		expect(canonicalStreetKey("Passeig de Gràcia", ES)).toEqual({
			key: "promenade gracia",
			thoroughfareClass: "promenade",
			core: "gracia",
		})
	})

	it("keeps Calle Mayor distinct from Plaza Mayor and Rue distinct from Avenue", () => {
		expect(canonicalStreetKey("Calle Mayor", ES).key).toBe("way mayor")
		expect(canonicalStreetKey("Plaza Mayor", ES).key).toBe("square mayor")
		expect(canonicalStreetKey("Calle Mayor", ES).key).not.toBe(canonicalStreetKey("Plaza Mayor", ES).key)

		expect(canonicalStreetKey("Rue de la Paix", FR).key).toBe("way paix")
		expect(canonicalStreetKey("Avenue de la Paix", FR).key).toBe("avenue paix")
		expect(canonicalStreetKey("Rue de l'Église", FR).key).toBe("way eglise")
		expect(canonicalStreetKey("Rond-Point des Champs-Élysées", FR).key).toBe("roundabout champs elysees")
		expect(canonicalStreetKey("Via dell'Orso", IT).key).toBe("way orso")
	})

	it("never strips connectors without a recognized leading type or when stripping would empty the core", () => {
		expect(canonicalStreetKey("De Gaulle", FR)).toEqual({
			key: "de gaulle",
			thoroughfareClass: null,
			core: "de gaulle",
		})

		expect(canonicalStreetKey("Calle de", ES)).toEqual({
			key: "way de",
			thoroughfareClass: "way",
			core: "de",
		})

		expect(canonicalStreetKey("Calle de los", ES)).toEqual({
			key: "way de los",
			thoroughfareClass: "way",
			core: "de los",
		})
	})

	it("extracts trailing and fused thoroughfare classes for English, German, and Dutch streets", () => {
		expect(canonicalStreetKey("Blanchard St", US)).toEqual({
			key: "way blanchard",
			thoroughfareClass: "way",
			core: "blanchard",
		})

		expect(canonicalStreetKey("N Main St", US)).toEqual({
			key: "way north main",
			thoroughfareClass: "way",
			core: "north main",
		})

		expect(canonicalStreetKey("Hauptstraße", DE)).toEqual({
			key: "way haupt",
			thoroughfareClass: "way",
			core: "haupt",
		})

		expect(canonicalStreetKey("Teschener Weg", DE)).toEqual({
			key: "road teschener",
			thoroughfareClass: "road",
			core: "teschener",
		})

		expect(canonicalStreetKey("Kalverstraat", NL)).toEqual({
			key: "way kalver",
			thoroughfareClass: "way",
			core: "kalver",
		})
	})
})

describe("parseCanonicalStreetKey and findFuzzyEdit1Streets", () => {
	it("round-trips classified and unclassified canonical keys", () => {
		expect(parseCanonicalStreetKey("way cabestreros")).toEqual({
			key: "way cabestreros",
			thoroughfareClass: "way",
			core: "cabestreros",
		})

		expect(parseCanonicalStreetKey("de gaulle")).toEqual({
			key: "de gaulle",
			thoroughfareClass: null,
			core: "de gaulle",
		})
	})

	it("matches 1-edit core typos inside the same thoroughfare class and filters other classes", () => {
		const q = canonicalStreetKey("Calle de Cabstreros", ES)

		const rows = [
			{ street_canon: "way cabestreros", street_norm: "calle cabestreros" },
			{ street_canon: "square cabestreros", street_norm: "plaza cabestreros" },
			{ street_canon: "way barcelona", street_norm: "calle barcelona" },
		]

		expect(findFuzzyEdit1Streets(q, rows)).toEqual(["calle cabestreros"])
	})

	it("abstains on short cores (< 5 chars) and mega-scopes (> 1,500 rows)", () => {
		const shortQ = canonicalStreetKey("Calle Paz", ES)

		expect(findFuzzyEdit1Streets(shortQ, [{ street_canon: "way pas", street_norm: "calle pas" }])).toEqual([])

		const longQ = canonicalStreetKey("Calle de Cabstreros", ES)

		const megaScope = Array.from({ length: FUZZY_SCOPE_ROW_LIMIT + 1 }, (_, i) => ({
			street_canon: i === 0 ? "way cabestreros" : `way street${i}`,
			street_norm: i === 0 ? "calle cabestreros" : `calle street${i}`,
		}))

		expect(findFuzzyEdit1Streets(longQ, megaScope)).toEqual([])
	})
})
