// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { createRecognizer } from "#index"
import { poBoxSpans } from "#labels/po-box/po-box"
import { structure } from "#structure"

const recognizer = createRecognizer([structure])

function spansOf(text: string): string[] {
	const { tokenClasses } = recognizer.recognize(text).fields

	return poBoxSpans(tokenClasses, text).map((span) => {
		expect(text.slice(span.start, span.end)).toBe(span.body)

		return span.body
	})
}

describe("poBoxSpans", () => {
	it("recognizes English and Spanish PO boxes", () => {
		expect(spansOf("PO Box 123, New York, NY 10001")).toEqual(["PO Box 123"])
		expect(spansOf("P.O. Box 4B")).toEqual(["Box 4B"])
		expect(spansOf("Apartado 5000, Madrid")).toEqual(["Apartado 5000"])
		expect(spansOf("Casilla 99, Santiago")).toEqual(["Casilla 99"])
	})

	it("recognizes German Postfach, Packstation, and Postfiliale spans", () => {
		expect(spansOf("Postfach 10 01 65, 40002 Düsseldorf")).toEqual(["Postfach 10 01 65"])
		expect(spansOf("Postfach 10 64 38 53225 Bonn")).toEqual(["Postfach 10 64 38"])
		expect(spansOf("Packstation 123, 10115 Berlin")).toEqual(["Packstation 123"])
		expect(spansOf("Postfiliale 502, 80331 München")).toEqual(["Postfiliale 502"])
	})

	it("recognizes French BP, Boîte Postale, CS, TSA, and CEDEX spans", () => {
		expect(spansOf("BP 40123, 75008 Paris")).toEqual(["BP 40123"])
		expect(spansOf("Boîte Postale 42, 69001 Lyon")).toEqual(["Boîte Postale 42"])
		expect(spansOf("Boite Postale 42, 69001 Lyon")).toEqual(["Boite Postale 42"])
		expect(spansOf("CS 80015, 31000 Toulouse")).toEqual(["CS 80015"])
		expect(spansOf("TSA 90001, 92000 Nanterre")).toEqual(["TSA 90001"])
		expect(spansOf("21006 Dijon Cedex")).toEqual(["Cedex"])
		expect(spansOf("21006 Dijon Cedex, France")).toEqual(["Cedex"])
		expect(spansOf("75008 Paris Cedex 08")).toEqual(["Cedex 08"])
		expect(spansOf("69422 LYON CEDEX 03")).toEqual(["CEDEX 03"])
		expect(spansOf("BP 40123, 75008 Paris Cedex 08")).toEqual(["BP 40123", "Cedex 08"])
		expect(spansOf("Cedex Imprimerie, 59100 ROUBAIX CEDEX 13")).toEqual(["CEDEX 13"])
	})

	it("recognizes Dutch, Norwegian, Danish, and Italian PO boxes", () => {
		expect(spansOf("Postbus 1234, 1000 BE Amsterdam")).toEqual(["Postbus 1234"])
		expect(spansOf("Postboks 456, 0104 Oslo")).toEqual(["Postboks 456"])
		expect(spansOf("Casella Postale 78, 00187 Roma")).toEqual(["Casella Postale 78"])
	})

	it("rejects non-PO-box phrases and ambiguous bare words", () => {
		expect(spansOf("Boite de Nuit 12")).toEqual([])
		expect(spansOf("Boîte 12, 1000 Bruxelles")).toEqual([])
		expect(spansOf("Casella 78, 16015 Genova")).toEqual([])
		expect(spansOf("PF 12345, 40002 Düsseldorf")).toEqual([])
		expect(spansOf("Cosenza, CS, 87100")).toEqual([])
		expect(spansOf("Postfach, 40002 Düsseldorf")).toEqual([])
		expect(spansOf("123 Main Street")).toEqual([])
		expect(spansOf("4010 Linz")).toEqual([])
		expect(spansOf("Cedex")).toEqual([])
		expect(spansOf("Cedex Imprimerie")).toEqual([])
	})
})
