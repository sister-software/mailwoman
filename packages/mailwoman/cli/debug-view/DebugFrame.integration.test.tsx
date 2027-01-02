// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { GeocodeResult } from "@mailwoman/core/geocode"
import { stripANSI } from "@mailwoman/core/strings/terminal"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { DebugFrame, mapPaneCellSize, outputPaneCapacity, ribbonSegments } from "mailwoman/debug-view/DebugFrame"
import { describe, expect, it } from "vitest"

import { renderInkToString } from "#cli/debug-view/static-render"
import type { GeocodeApplied, GeocodeTrace } from "#geocode"

const TREE = {
	raw: "3215 SE Clinton St, Portland OR",
	roots: [
		{ tag: "house_number", value: "3215", start: 0, end: 4, confidence: 0.99, children: [] },
		{ tag: "street", value: "SE Clinton St", start: 5, end: 18, confidence: 0.98, children: [] },
		{ tag: "locality", value: "Portland", start: 20, end: 28, confidence: 0.97, children: [] },
		{ tag: "region", value: "OR", start: 29, end: 31, confidence: 0.96, children: [] },
	],
} as AddressTree

const RESULT = {
	input: "3215 SE Clinton St, Portland OR",
	lat: 45.5034,
	lon: -122.6023,
	resolution_tier: "address_point",
	epistemic_status: "observed",
	uncertainty_m: 8,
	locality: "Portland",
	region: "Oregon",
	postcode: null,
	house_number: "3215",
	street: "SE Clinton St",
	countryCode: "US",
	hierarchy: [
		{
			tag: "locality",
			value: "Portland",
			name: "Portland",
			placeID: "wof:101715829",
			lat: 45.52,
			lon: -122.67,
			in_winner_lineage: null,
		},
	],
	candidates: [
		{
			name: "Portland",
			tag: "locality",
			value: "Portland",
			placetype: "locality",
			lat: 45.52,
			lon: -122.67,
			countryCode: "US",
			placeID: "wof:101715829",
			score: 6.2,
		},
		{
			name: "Portland",
			tag: "locality",
			value: "Portland",
			placetype: "locality",
			lat: 43.66,
			lon: -70.25,
			countryCode: "US",
			placeID: "wof:101715745",
			score: 5.9,
		},
	],
	components: {},
	venue: null,
	dependent_locality: null,
	unit: null,
	postcode_country_scope: null,
	rooftop: null,
	coordinate_source: null,
	capital_promotion: null,
	dropped_components: null,
	unfollowed_components: null,
	derivation: null,
	entity: null,
	variant_alias_exemption: "not_applied",
	admin_coherence: null,
	authoritative: null,
	intent_markers: [],
} as GeocodeResult

const TRACE = {
	parse: {
		text: RESULT.input,
		caseNormalized: false,
		containmentCountry: null,
		pieces: [
			{ piece: "▁3215", id: 1, start: 0, end: 4 },
			{ piece: "▁Portland", id: 2, start: 20, end: 28 },
		],
		logits: [],
		emissions: [],
		labels: [],
		path: [],
		decode: "viterbi",
		detectedSystem: "us",
		systemSource: "auto",
		localeLogits: [4, 1],
		localeCountries: ["US", "FR"],
		spanScores: null,
		anchor: null,
		country: null,
		gazetteer: { features: [[], []], confidence: [0, 1] },
		streetType: null,
		localitySurface: null,
		inputMode: "fragmented",
		channelPins: {},
		margins: [],
		priors: [{ kind: "fst", applied: true, probePath: null, census: null, censusProbedParents: null }],
		explanation: null,
		repairs: [],
		tokens: [
			{ piece: "▁3215", start: 0, end: 4, label: "B-house_number", confidence: 0.91 },
			{ piece: "▁Portland", start: 20, end: 28, label: "B-locality", confidence: 0.94 },
		],
	},
	queryShape: {
		characterClass: "alphanumeric",
		scripts: [],
		tokenClasses: [],
		segments: [],
		knownFormats: [],
		regionAbbreviations: [],
		totalLength: RESULT.input.length,
		generation: "postal",
	},
	kind: { kind: "structured_address", confidence: 0.9, alternatives: [], intentMarkers: null },
	inputMode: "formatted",
	resolver: [],
	stages: [],
	stageTiming: {},
	budgetTruncated: false,
	workBudgetUsage: {
		queries: 0,
		rowsScanned: 0,
		rangeFetches: 0,
		fallbackPasses: 0,
		truncated: false,
		budgetTruncated: false,
		firstDeniedOperation: null,
	},
} as GeocodeTrace

const APPLIED: GeocodeApplied = {
	locale: { locale: "en-US", source: "default" },
	countryScope: { resolver: { country: "US", source: "inferred", strength: "hard" }, withheld: null },
}

const BASE_DATA = {
	input: RESULT.input,
	tree: TREE,
	result: RESULT,
	frame: null,
	mapNote: "no tiles: set $MAILWOMAN_TILES or --tiles",
	applied: APPLIED,
}

/**
 * Ink's raw write ends with a trailing `\n` that's an empty final split element rather than an extra row.
 */
function frameLines(text: string): string[] {
	// oxlint-disable-next-line mailwoman/prefer-spliterator -- one small fixed-size rendered frame rather than a stream
	return text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n")
}

describe("DebugFrame", () => {
	it("renders all three panes with the parse and the resolution", async () => {
		const text = await renderInkToString(
			<DebugFrame columns={100} rows={30} focused={null} color={true} data={BASE_DATA} />,
			100
		)

		expect(text).toContain("3215 SE Clinton St")
		expect(text).toContain("address_point")
		expect(text).toContain("45.5034")
		expect(text).toContain("no tiles")
	})

	it("marks the focused pane", async () => {
		const focusedText = await renderInkToString(
			<DebugFrame columns={100} rows={30} focused="map" color={true} data={{ ...BASE_DATA, mapNote: null }} />,
			100
		)

		expect(focusedText).toContain("map ◀")
	})

	it("the ribbon losslessly reconstructs the input, connector text included", () => {
		const segments = ribbonSegments(TREE)

		expect(segments.map((segment) => segment.value).join("")).toBe(TREE.raw)
		expect(segments.some((segment) => segment.tag == null && segment.value.includes(","))).toBe(true)
	})

	it("carries the dev-mode evidence rows in the input area", async () => {
		const text = await renderInkToString(
			<DebugFrame columns={140} rows={30} focused={null} color={false} data={{ ...BASE_DATA, trace: TRACE }} />,
			140
		)

		for (const label of ["applied", "system", "locale-head", "tokens", "channels", "decode"]) {
			expect(text).toContain(label)
		}

		// The label is dimmed, so the escape sequences come off before the row is matched.
		expect(stripANSI(text)).toMatch(/applied\s+locale en-US \(default\)  scope US hard \(inferred\)/u)

		expect(text).toContain("us (auto)")
		expect(text).toContain("mode formatted")
		expect(text).toContain("US 0.95")
		expect(text).toContain("3215␣Portland")
		expect(text).toContain("gazetteer 1/2")
		expect(text).toContain("priors fst")
	})

	it("toggles explicit boundary markers versus plain spaces in the tokens row without changing frame height", async () => {
		const v14Trace = {
			...TRACE,
			parse: {
				...TRACE.parse,
				text: "Main-St\nPortland OR",
				pieces: [
					{
						piece: "Main",
						id: 0,
						start: 0,
						end: 4,
						leftBoundary: "edge",
						rightBoundary: "attached",
						caseShape: "title",
					},
					{
						piece: "-",
						id: 0,
						start: 4,
						end: 5,
						leftBoundary: "attached",
						rightBoundary: "attached",
						caseShape: "caseless",
					},
					{
						piece: "St",
						id: 0,
						start: 5,
						end: 7,
						leftBoundary: "attached",
						rightBoundary: "newline",
						caseShape: "title",
					},
					{
						piece: "Portland",
						id: 0,
						start: 8,
						end: 16,
						leftBoundary: "newline",
						rightBoundary: "space",
						caseShape: "title",
					},
					{ piece: "OR", id: 0, start: 17, end: 19, leftBoundary: "space", rightBoundary: "edge", caseShape: "upper" },
				],
			},
		} as GeocodeTrace

		const withMarkers = stripANSI(
			await renderInkToString(
				<DebugFrame
					columns={140}
					rows={30}
					focused={null}
					color={false}
					showBoundaryMarkers={true}
					data={{ ...BASE_DATA, trace: v14Trace }}
				/>,
				140
			)
		)

		const plainSpaces = stripANSI(
			await renderInkToString(
				<DebugFrame
					columns={140}
					rows={30}
					focused={null}
					color={false}
					showBoundaryMarkers={false}
					data={{ ...BASE_DATA, trace: v14Trace }}
				/>,
				140
			)
		)

		expect(withMarkers).toContain("5  Main‿-‿St↵Portland␣OR")
		expect(plainSpaces).toContain("5  Main-St Portland OR")
		expect(plainSpaces).not.toContain("‿")
		expect(plainSpaces).not.toContain("↵")
		expect(plainSpaces).not.toContain("␣")
		expect(frameLines(withMarkers)).toHaveLength(30)
		expect(frameLines(plainSpaces)).toHaveLength(30)
	})

	it("reports absent evidence as absent when the session recorded no trace", async () => {
		const text = await renderInkToString(
			<DebugFrame columns={140} rows={30} focused={null} color={false} data={BASE_DATA} />,
			140
		)

		// The rows keep their place and each reports that it has no evidence rather than
		// a fabricated system, an empty token list, or a zeroed channel.
		expect(text).toContain("locale-head")
		// The applied row comes from the run and needs no trace.
		expect(text).toContain("scope US hard (inferred)")
		expect(text).not.toContain("us (auto)")
		expect(text).not.toContain("not fed")
		expect(frameLines(text)).toHaveLength(30)
	})

	it("renders the demo's result sections in the output pane", async () => {
		// 40 rows so the whole list is inside the scroll window, since at 30 the candidates section sits below the fold.
		const text = await renderInkToString(
			<DebugFrame
				columns={140}
				rows={40}
				focused={null}
				color={false}
				data={{ ...BASE_DATA, trace: TRACE, timing: { parse: 3.2, resolve: 10.5, total: 13.7 } }}
			/>,
			140
		)

		for (const heading of ["components", "kind", "timing", "resolved", "hierarchy", "candidates"]) {
			expect(text).toContain(heading)
		}

		expect(text).toContain("house_number")
		expect(text).toContain("structured_address")
		expect(text).toContain("0.99")
		expect(text).toContain("3.2 ms")
		expect(text).toContain("wof:101715829")
		expect(text).toContain("43.66, -70.25")
	})

	it("scrolls the output pane by whole lines without moving anything else", async () => {
		const render = (scrollOffset: number): Promise<string> =>
			renderInkToString(
				<DebugFrame
					columns={140}
					rows={24}
					focused="output"
					color={false}
					scrollOffset={scrollOffset}
					data={{ ...BASE_DATA, trace: TRACE }}
				/>,
				140
			)

		const top = await render(0)
		const scrolled = await render(3)

		expect(top).toContain("1-")
		expect(scrolled).toContain("4-")
		expect(top).toContain("components")
		expect(scrolled).not.toContain("components")
		expect(frameLines(scrolled)).toHaveLength(24)
	})

	it("shows the key hints on an interactive frame and says so on a static one", async () => {
		const interactive = await renderInkToString(
			<DebugFrame columns={140} rows={30} focused="input" color={false} data={BASE_DATA} />,
			140
		)

		const staticFrame = await renderInkToString(
			<DebugFrame columns={140} rows={30} focused={null} color={false} data={BASE_DATA} />,
			140
		)

		expect(interactive).toContain("Tab focus")
		expect(interactive).toContain("b markers")
		expect(interactive).toContain("q/Esc quit")
		expect(staticFrame).toContain("static frame")
		expect(staticFrame).not.toContain("Tab focus")
	})

	it("sizes a map frame from mapPaneCellSize so MapPane renders it without dropping any chrome", async () => {
		const columns = 100
		const rows = 30
		const cellSize = mapPaneCellSize(columns, rows)
		const cellCount = cellSize.columns * cellSize.rows
		// Every cell inked with a distinctive marker char, because a total-line-count check
		// cannot tell a rendered row from one Ink silently drops to fit its declared height.
		const MARKER_CODEPOINT = "#".codePointAt(0)!

		const frame = {
			columns: cellSize.columns,
			rows: cellSize.rows,
			chars: new Uint32Array(cellCount).fill(MARKER_CODEPOINT),
			colors: new Uint32Array(cellCount),
			attribution: "test attribution",
		}

		const text = await renderInkToString(
			<DebugFrame
				columns={columns}
				rows={rows}
				focused={null}
				color={true}
				data={{ ...BASE_DATA, frame, mapNote: null, trace: TRACE }}
			/>,
			columns
		)

		const lines = frameLines(text)
		const markedLineCount = lines.filter((line) => line.includes("#")).length

		// Every requested frame row rendered, since an undercounted chrome budget
		// clips rows to fit MapPane's declared box height.
		expect(markedLineCount).toBe(cellSize.rows)
		expect(text).toContain("map")
		expect(text).toContain("test attribution")
		expect(lines).toHaveLength(rows)
	})

	it("keeps the pane budgets in step with the frame's fixed chrome", async () => {
		// The two exported budgets subtract the same input area (10) plus footer (1) before
		// their own chrome, so asserting the pair catches a row added to one without the other.
		expect(mapPaneCellSize(100, 30)).toEqual({ columns: 48, rows: 15 })
		expect(outputPaneCapacity(30)).toBe(16)

		const text = await renderInkToString(
			<DebugFrame columns={100} rows={30} focused={null} color={false} data={BASE_DATA} />,
			100
		)

		expect(frameLines(text)).toHaveLength(30)
	})
})
