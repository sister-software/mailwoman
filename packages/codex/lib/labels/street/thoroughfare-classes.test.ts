// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	isThoroughfareClass,
	THOROUGHFARE_CLASS_TERMS,
	THOROUGHFARE_CLASSES,
	thoroughfareClassOf,
} from "#labels/street/thoroughfare-classes"

describe("thoroughfareClassOf", () => {
	it("maps co-official Spanish, Catalan, Galician, and Basque street types to shared classes", () => {
		for (const term of ["Calle", "C.", "C/", "cl", "Carrer", "Cr.", "Rúa", "Rua", "Kalea"]) {
			expect(thoroughfareClassOf(term, "es")).toBe("way")
		}

		for (const term of ["Avenida", "Av.", "Avda.", "Avinguda", "Avgda.", "Etorbidea"]) {
			expect(thoroughfareClassOf(term, "es")).toBe("avenue")
		}

		for (const term of ["Plaza", "Pl.", "Pza.", "Plaça", "Praza", "Enparantza"]) {
			expect(thoroughfareClassOf(term, "es")).toBe("square")
		}

		for (const term of ["Paseo", "P.º", "Pso.", "Passeig", "Pg.", "Psg.", "Rambla", "Rbla."]) {
			expect(thoroughfareClassOf(term, "es")).toBe("promenade")
		}
	})

	it("keeps semantically distinct classes apart across Romance and English thoroughfares", () => {
		expect(thoroughfareClassOf("Calle", "es")).toBe("way")
		expect(thoroughfareClassOf("Plaza", "es")).toBe("square")
		expect(thoroughfareClassOf("Calle", "es")).not.toBe(thoroughfareClassOf("Plaza", "es"))

		expect(thoroughfareClassOf("Rue", "fr")).toBe("way")
		expect(thoroughfareClassOf("Avenue", "fr")).toBe("avenue")
		expect(thoroughfareClassOf("Boulevard", "fr")).toBe("boulevard")
		expect(thoroughfareClassOf("Place", "fr")).toBe("square")

		expect(thoroughfareClassOf("Street", "en")).toBe("way")
		expect(thoroughfareClassOf("Way", "us")).toBe("way")
		expect(thoroughfareClassOf("Wy", "us")).toBe("way")
		expect(thoroughfareClassOf("Road", "en")).toBe("road")
		expect(thoroughfareClassOf("Avenue", "en")).toBe("avenue")
		expect(thoroughfareClassOf("Drive", "us")).toBe("drive")
		expect(thoroughfareClassOf("Dr.", "us")).toBe("drive")
		expect(thoroughfareClassOf("Place", "en")).toBe("place")
		expect(thoroughfareClassOf("Pl", "us")).toBe("place")
		expect(thoroughfareClassOf("Place", "en")).not.toBe(thoroughfareClassOf("Square", "en"))
		expect(thoroughfareClassOf("Lane", "us")).toBe("lane")
		expect(thoroughfareClassOf("Ln", "us")).toBe("lane")
		expect(thoroughfareClassOf("Court", "us")).toBe("court")
		expect(thoroughfareClassOf("Ct", "us")).toBe("court")
		expect(thoroughfareClassOf("Alley", "us")).toBe("alley")
		expect(thoroughfareClassOf("Lane", "us")).not.toBe(thoroughfareClassOf("Court", "us"))
		expect(thoroughfareClassOf("Lane", "us")).not.toBe(thoroughfareClassOf("Alley", "us"))
		expect(thoroughfareClassOf("Court", "us")).not.toBe(thoroughfareClassOf("Alley", "us"))
		expect(thoroughfareClassOf("Trail", "us")).toBe("trail")
		expect(thoroughfareClassOf("Trl", "us")).toBe("trail")
		expect(thoroughfareClassOf("Run", "us")).toBe("trail")
		expect(thoroughfareClassOf("Mtwy", "us")).toBe("highway")
		expect(thoroughfareClassOf("Turnpike", "us")).toBe("highway")
		expect(thoroughfareClassOf("Tpke", "us")).toBe("highway")
		expect(thoroughfareClassOf("Crescent", "en")).toBe("roundabout")
		expect(thoroughfareClassOf("Loop", "us")).toBe("roundabout")
		expect(thoroughfareClassOf("Crossing", "us")).toBe("road")
		expect(thoroughfareClassOf("Xing", "us")).toBe("road")
	})

	it("resolves locale-specific short forms without cross-language collisions", () => {
		expect(thoroughfareClassOf("C.", "es")).toBe("way")
		expect(thoroughfareClassOf("C.", "it")).toBe("promenade")
		expect(thoroughfareClassOf("V.", "it")).toBe("way")
		expect(thoroughfareClassOf("P.", "it")).toBe("square")
		expect(thoroughfareClassOf("Psg.", "es")).toBe("promenade")
		expect(thoroughfareClassOf("Psg.", "fr")).toBe("alley")
		expect(thoroughfareClassOf("Al.", "pl")).toBe("avenue")
		expect(thoroughfareClassOf("Al.", "pt")).toBe("promenade")
		expect(thoroughfareClassOf("Pc.", "pt")).toBe("square")
		expect(thoroughfareClassOf("Rod.", "pt")).toBe("highway")
		expect(thoroughfareClassOf("Ul.", "pl")).toBe("way")
		expect(thoroughfareClassOf("Os.", "pl")).toBe("place")
		expect(thoroughfareClassOf("Straße", "de")).toBe("way")
		expect(thoroughfareClassOf("Straat", "nl")).toBe("way")
		expect(thoroughfareClassOf("Dr.", "de")).toBeNull()
		expect(thoroughfareClassOf("Dr.", "nl")).toBeNull()
		expect(thoroughfareClassOf("Dr.", "fr")).toBeNull()
	})

	it("recognizes Nordic, Vietnamese, Indonesian, and Indic thoroughfare terms", () => {
		expect(thoroughfareClassOf("Gate", "no")).toBe("way")
		expect(thoroughfareClassOf("Vei", "no")).toBe("road")
		expect(thoroughfareClassOf("Vegen", "no")).toBe("road")
		expect(thoroughfareClassOf("Gatan", "sv")).toBe("way")
		expect(thoroughfareClassOf("Vägen", "sv")).toBe("road")
		expect(thoroughfareClassOf("Allé", "no")).toBe("avenue")
		expect(thoroughfareClassOf("Plass", "no")).toBe("square")
		expect(thoroughfareClassOf("Torv", "no")).toBe("square")
		expect(thoroughfareClassOf("Stien", "no")).toBe("trail")

		expect(thoroughfareClassOf("Đường", "vn")).toBe("way")
		expect(thoroughfareClassOf("Phố", "vn")).toBe("way")
		expect(thoroughfareClassOf("Ngõ", "vn")).toBe("alley")
		expect(thoroughfareClassOf("Hẻm", "vn")).toBe("alley")
		expect(thoroughfareClassOf("QL", "vn")).toBe("highway")

		expect(thoroughfareClassOf("Jalan", "id")).toBe("way")
		expect(thoroughfareClassOf("Jl.", "id")).toBe("way")
		expect(thoroughfareClassOf("Gg.", "id")).toBe("alley")
		expect(thoroughfareClassOf("Lorong", "id")).toBe("alley")

		expect(thoroughfareClassOf("Marg", "in")).toBe("road")
		expect(thoroughfareClassOf("Chowk", "in")).toBe("square")
		expect(thoroughfareClassOf("Nagar", "in")).toBe("place")
		expect(thoroughfareClassOf("Bazaar", "in")).toBe("promenade")
		expect(thoroughfareClassOf("Vihar", "in")).toBe("place")
		expect(thoroughfareClassOf("Gali", "in")).toBe("alley")
		expect(thoroughfareClassOf("Sarani", "in")).toBe("avenue")
		expect(thoroughfareClassOf("Salai", "in")).toBe("road")
	})

	it("recognizes every canonical thoroughfare class name and keeps every base term unique", () => {
		for (const cls of THOROUGHFARE_CLASSES) {
			expect(isThoroughfareClass(cls)).toBe(true)
		}

		expect(isThoroughfareClass("calle")).toBe(false)
		expect(thoroughfareClassOf("Cabestreros", "es")).toBeNull()

		const seen = new Map<string, string>()

		for (const cls of THOROUGHFARE_CLASSES) {
			for (const term of THOROUGHFARE_CLASS_TERMS[cls]) {
				expect(
					seen.get(term),
					`duplicate thoroughfare term "${term}" in "${cls}" and "${seen.get(term)}"`
				).toBeUndefined()

				seen.set(term, cls)
			}
		}
	})
})
