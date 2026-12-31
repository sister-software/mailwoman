// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Unit tests for structured transit-exit and highway-junction span recognition (#1649).
 */

import { describe, expect, it } from "vitest"

import { ExitKind, exitSpans, extractCompoundExit, findExitSpans } from "#route/exit"

import cases from "../../data/fixtures/route-exit-cases.fixture.json" with { type: "json" }
import surface from "./exit/surface.fixture.json" with { type: "json" }

describe("findExitSpans", () => {
	it.each([
		["Exit 123 off I-95", "123", "I-95", "Exit 123 off I-95"],
		["Exit 42A on US-101", "42A", "US-101", "Exit 42A on US-101"],
		["Exit 14 from Highway 54", "14", "Highway 54", "Exit 14 from Highway 54"],
		["I-95 Exit 123", "123", "I-95", "I-95 Exit 123"],
		["I-95, Exit 123A", "123A", "I-95", "I-95, Exit 123A"],
		["Junction 4 M1, Watford", "4", "M1", "Junction 4 M1"],
		["M1 Junction 4", "4", "M1", "M1 Junction 4"],
		["Ausfahrt 42 Autobahn A7", "42", "Autobahn A7", "Ausfahrt 42 Autobahn A7"],
		["Autobahn A7 Ausfahrt 42", "42", "Autobahn A7", "Autobahn A7 Ausfahrt 42"],
		["Sortie 12 Autoroute A6", "12", "Autoroute A6", "Sortie 12 Autoroute A6"],
		["Autoroute A6 Sortie 12", "12", "Autoroute A6", "Autoroute A6 Sortie 12"],
		["Salida 4 CV-35, Paterna", "4", "CV-35", "Salida 4 CV-35"],
	] as const)("recognizes route-paired highway exit %j", (input, ref, routeText, expectedText) => {
		const spans = findExitSpans(input)

		expect(spans).toHaveLength(1)

		expect(spans[0]).toMatchObject({
			kind: ExitKind.HighwayExit,
			categoryID: "motorway_junction",
			osmTag: "highway=motorway_junction",
			ref,
			text: expectedText,
		})

		expect(spans[0]?.route?.text).toBe(routeText)
		expect(input.slice(spans[0]!.start, spans[0]!.end)).toBe(expectedText)
	})

	it.each([
		["Highway Exit 123", "123"],
		["Freeway Exit 7B", "7B"],
		["Interstate Exit 42", "42"],
		["Ausfahrt 42", "42"],
		["Autobahnausfahrt 12", "12"],
		["Motorway Junction 4", "4"],
		["Sortie d'autoroute 8", "8"],
	] as const)("recognizes unpaired motorway exit %j as highway_exit", (input, ref) => {
		const spans = findExitSpans(input)

		expect(spans).toHaveLength(1)

		expect(spans[0]).toMatchObject({
			kind: ExitKind.HighwayExit,
			categoryID: "motorway_junction",
			osmTag: "highway=motorway_junction",
			ref,
			route: null,
			text: input,
		})
	})

	it.each([
		["Exit B", "B", "Exit B"],
		["Exit B2", "B2", "Exit B2"],
		["Subway Exit 3", "3", "Subway Exit 3"],
		["Train Station Exit 2", "2", "Train Station Exit 2"],
		["Metro Exit A1", "A1", "Metro Exit A1"],
		["Ausgang B", "B", "Ausgang B"],
		["Ausgang 2", "2", "Ausgang 2"],
		["Ausgang Nord", "Nord", "Ausgang Nord"],
		["U-Bahn Ausgang Nord", "Nord", "U-Bahn Ausgang Nord"],
		["Sortie B", "B", "Sortie B"],
		["Sortie 3", "3", "Sortie 3"],
		["出口B", "B", "出口B"],
		["出口 3", "3", "出口 3"],
		["B出口", "B", "B出口"],
		["3番出口", "3", "3番出口"],
		["南出口", "南", "南出口"],
		["South Exit", "South", "South Exit"],
	] as const)("recognizes transit station exit %j as station_exit", (input, ref, expectedText) => {
		const spans = findExitSpans(input)

		expect(spans).toHaveLength(1)

		expect(spans[0]).toMatchObject({
			kind: ExitKind.StationExit,
			categoryID: "station_exit",
			osmTag: "railway=subway_entrance",
			ref,
			route: null,
			text: expectedText,
		})

		expect(input.slice(spans[0]!.start, spans[0]!.end)).toBe(expectedText)
	})

	it("locates the highway exit span inside a compound venue query", () => {
		const input = "Denny's, Exit 123 off I-95"
		const spans = findExitSpans(input)

		expect(spans).toHaveLength(1)

		expect(spans[0]).toMatchObject({
			kind: ExitKind.HighwayExit,
			categoryID: "motorway_junction",
			osmTag: "highway=motorway_junction",
			ref: "123",
			start: 9,
			end: 26,
			text: "Exit 123 off I-95",
		})

		expect(spans[0]?.route?.text).toBe("I-95")
	})

	it.each(cases.terminalEgressSpans)(
		"recognizes terminal boarding designator $input as terminal_egress",
		({ input, ref, expectedText }) => {
			const spans = findExitSpans(input)

			expect(spans).toHaveLength(1)

			expect(spans[0]).toMatchObject({
				kind: ExitKind.TerminalEgress,
				categoryID: "airport_terminal",
				osmTag: surface.osmTag,
				ref,
				route: null,
				text: expectedText,
			})

			expect(input.slice(spans[0]!.start, spans[0]!.end)).toBe(expectedText)
		}
	)

	it("recognizes numeric station exits paired with a transit station anchor", () => {
		for (const input of ["Exit 3, Shinjuku Station", "Shinjuku Station, Exit 3"]) {
			const spans = findExitSpans(input)

			expect(spans, input).toHaveLength(1)

			expect(spans[0], input).toMatchObject({
				kind: ExitKind.StationExit,
				categoryID: "station_exit",
				osmTag: "railway=subway_entrance",
				ref: "3",
				text: "Exit 3",
			})
		}
	})

	it("returns no spans for bare exit, prepositional phrases, or ordinary addresses", () => {
		for (const input of [
			"exit",
			"Exit",
			"Exit to London",
			"Exit in Paris",
			"Exit Road, London",
			"42 Exit Lane, Austin, TX",
			"123 Main St, Austin, TX",
			"45 Station Rd, Oxford",
			"Ifo Junction, Ogun State, Nigeria",
			...cases.nonExitSpanControls,
		]) {
			expect(findExitSpans(input), input).toEqual([])
		}
	})

	it("accepts precomputed routes through exitSpans", () => {
		expect(exitSpans("Exit B", [])).toMatchObject([{ kind: ExitKind.StationExit, ref: "B" }])
	})
})

describe("extractCompoundExit", () => {
	it("splits Denny's, Exit 123 off I-95 into subject, separator, and highway junction", () => {
		const result = extractCompoundExit("Denny's, Exit 123 off I-95")

		expect(result).toMatchObject({
			subject: "Denny's",
			subjectStart: 0,
			subjectEnd: 7,
			separator: ",",
			exit: {
				kind: ExitKind.HighwayExit,
				categoryID: "motorway_junction",
				osmTag: "highway=motorway_junction",
				ref: "123",
				text: "Exit 123 off I-95",
			},
		})

		expect(result?.exit.route?.text).toBe("I-95")
	})

	it.each([
		["gas station near Exit 123 off I-95", "gas station", "near", ExitKind.HighwayExit, "123", "I-95"],
		["Grand Central, Exit B", "Grand Central", ",", ExitKind.StationExit, "B", null],
		["Penn Station Exit B", "Penn Station", " ", ExitKind.StationExit, "B", null],
		["Shinjuku Station 出口B", "Shinjuku Station", " ", ExitKind.StationExit, "B", null],
		["新宿駅出口B", "新宿駅", "", ExitKind.StationExit, "B", null],
		["Exit B, Shinjuku Station", "Shinjuku Station", ",", ExitKind.StationExit, "B", null],
		["Exit 3, Shinjuku Station", "Shinjuku Station", ",", ExitKind.StationExit, "3", null],
		["South Exit, Tokyo Station", "Tokyo Station", ",", ExitKind.StationExit, "South", null],
		["Sortie 2, Gare du Nord", "Gare du Nord", ",", ExitKind.StationExit, "2", null],
		["Ausgang Nord, Hauptbahnhof", "Hauptbahnhof", ",", ExitKind.StationExit, "Nord", null],
		...cases.terminalEgressCompounds.map(
			({ input, subject, separator, ref }) => [input, subject, separator, ExitKind.TerminalEgress, ref, null] as const
		),
	] as const)(
		"splits compound query %j into subject=%j, separator=%j, kind=%s",
		(input, subject, separator, kind, ref, routeText) => {
			const result = extractCompoundExit(input)

			expect(result).toMatchObject({
				subject,
				separator,
				exit: { kind, ref },
			})

			expect(input.slice(result!.subjectStart, result!.subjectEnd)).toBe(subject)
			expect(result?.exit.route?.text ?? null).toBe(routeText)
		}
	)

	it("returns null when no paired non-postal subject or exit exists", () => {
		expect(extractCompoundExit("Exit 123 off I-95")).toBeNull()
		expect(extractCompoundExit("Exit B")).toBeNull()
		expect(extractCompoundExit(cases.standaloneTerminalEgress)).toBeNull()
		expect(extractCompoundExit("exit")).toBeNull()
		expect(extractCompoundExit("123 Main St, Austin, TX")).toBeNull()
		expect(extractCompoundExit("45 Station Rd, Oxford")).toBeNull()
		expect(extractCompoundExit("Exit B, 45 Station Rd, Oxford")).toBeNull()

		for (const postal of cases.postalControls) {
			expect(extractCompoundExit(postal), postal).toBeNull()
		}
	})
})
