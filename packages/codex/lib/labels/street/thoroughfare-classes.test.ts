// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { isThoroughfareClass, THOROUGHFARE_CLASSES, thoroughfareClassOf } from "#labels/street/thoroughfare-classes"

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

	it("keeps semantically distinct classes apart so Calle Mayor never collides with Plaza Mayor", () => {
		expect(thoroughfareClassOf("Calle", "es")).toBe("way")
		expect(thoroughfareClassOf("Plaza", "es")).toBe("square")
		expect(thoroughfareClassOf("Calle", "es")).not.toBe(thoroughfareClassOf("Plaza", "es"))

		expect(thoroughfareClassOf("Rue", "fr")).toBe("way")
		expect(thoroughfareClassOf("Avenue", "fr")).toBe("avenue")
		expect(thoroughfareClassOf("Boulevard", "fr")).toBe("boulevard")
		expect(thoroughfareClassOf("Place", "fr")).toBe("square")

		expect(thoroughfareClassOf("Street", "en")).toBe("way")
		expect(thoroughfareClassOf("Road", "en")).toBe("road")
		expect(thoroughfareClassOf("Avenue", "en")).toBe("avenue")
		expect(thoroughfareClassOf("Place", "en")).toBeNull()
	})

	it("resolves locale-specific short forms without cross-language collisions", () => {
		expect(thoroughfareClassOf("C.", "es")).toBe("way")
		expect(thoroughfareClassOf("C.", "it")).toBe("promenade")
		expect(thoroughfareClassOf("V.", "it")).toBe("way")
		expect(thoroughfareClassOf("P.", "it")).toBe("square")
		expect(thoroughfareClassOf("Psg.", "es")).toBe("promenade")
		expect(thoroughfareClassOf("Psg.", "fr")).toBe("alley")
		expect(thoroughfareClassOf("Al.", "pl")).toBe("avenue")
		expect(thoroughfareClassOf("Ul.", "pl")).toBe("way")
		expect(thoroughfareClassOf("Straße", "de")).toBe("way")
		expect(thoroughfareClassOf("Straat", "nl")).toBe("way")
	})

	it("recognizes every canonical thoroughfare class name", () => {
		for (const cls of THOROUGHFARE_CLASSES) {
			expect(isThoroughfareClass(cls)).toBe(true)
		}

		expect(isThoroughfareClass("calle")).toBe(false)
		expect(thoroughfareClassOf("Cabestreros", "es")).toBeNull()
	})
})
