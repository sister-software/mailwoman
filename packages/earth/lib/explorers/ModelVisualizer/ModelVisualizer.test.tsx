// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Server-rendered markup tests for the synchronized boundary-markers toggle.
 *
 * Covers `<ModelVisualizer>`, `<CharacterBand>`, `<TileBoard>`, and `<ReadingsPanel>`.
 */

import type { ParseTraceLike } from "@mailwoman/browser-runtime/types"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { CharacterBand } from "./CharacterBand.js"
import type { LabelFlip } from "./helpers.js"
import { ModelVisualizer } from "./ModelVisualizer.js"
import { ReadingsPanel } from "./ReadingsPanel.js"
import { TileBoard } from "./TileBoard.js"

const V14_TRACE: ParseTraceLike = {
	text: "Main-St\nPortland OR",
	caseNormalized: false,
	pieces: [
		{ piece: "Main", id: 0, start: 0, end: 4, leftBoundary: "edge", rightBoundary: "attached", caseShape: "title" },
		{
			piece: "-",
			id: 0,
			start: 4,
			end: 5,
			leftBoundary: "attached",
			rightBoundary: "attached",
			caseShape: "caseless",
		},
		{ piece: "St", id: 0, start: 5, end: 7, leftBoundary: "attached", rightBoundary: "newline", caseShape: "title" },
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
	anchor: null,
	gazetteer: {
		features: [[], [], [], [1], []],
		confidence: [0, 0, 0, 1, 0],
	},
	logits: [
		[0.1, 3, 0.2, 0.1],
		[0.1, 2.5, 0.2, 0.1],
		[0.1, 2.8, 0.2, 0.1],
		[0.1, 0.2, 3.5, 0.1],
		[0.1, 0.1, 0.2, 3.2],
	],
	localeLogits: [4, 0.5],
	localeCountries: ["US", "CA"],
	detectedSystem: "us",
	systemSource: "auto",
	priors: [{ kind: "fst", applied: true }],
	emissions: [
		[0.1, 3, 0.2, 0.1],
		[0.1, 2.5, 0.2, 0.1],
		[0.1, 2.8, 0.2, 0.1],
		[0.1, 0.2, 3.5, 0.1],
		[0.1, 0.1, 0.2, 3.2],
	],
	labels: ["O", "B-street", "B-locality", "B-region"],
	path: [1, 1, 1, 2, 3],
	margins: [2.8, 2.3, 2.6, 3.3, 3],
	decode: "viterbi",
	repairs: [],
	tokens: [
		{ piece: "Main", start: 0, end: 4, label: "B-street", confidence: 0.94 },
		{ piece: "-", start: 4, end: 5, label: "B-street", confidence: 0.89 },
		{ piece: "St", start: 5, end: 7, label: "B-street", confidence: 0.92 },
		{ piece: "Portland", start: 8, end: 16, label: "B-locality", confidence: 0.97 },
		{ piece: "OR", start: 17, end: 19, label: "B-region", confidence: 0.96 },
	],
}

describe("ModelVisualizer boundary-markers toggle across panels", () => {
	it("ModelVisualizer renders the toggle button and switches token and decode bands cleanly", () => {
		const markersOn = renderToStaticMarkup(<ModelVisualizer trace={V14_TRACE} showBoundaryMarkers={true} />)
		const markersOff = renderToStaticMarkup(<ModelVisualizer trace={V14_TRACE} showBoundaryMarkers={false} />)

		expect(markersOn).toContain("Boundary markers: on")
		expect(markersOn).toContain('aria-pressed="true"')
		expect(markersOn).toContain("‿-")
		expect(markersOn).toContain("‿St")
		expect(markersOn).toContain("↵Portland")
		expect(markersOn).toContain("␣OR")

		expect(markersOff).toContain("Boundary markers: off")
		expect(markersOff).toContain('aria-pressed="false"')
		expect(markersOff).not.toContain("‿")
		expect(markersOff).not.toContain("↵")
		expect(markersOff).not.toContain("␣")
	})

	it("CharacterBand switches between explicit boundary glyphs and plain spaces", () => {
		const markersOn = renderToStaticMarkup(
			<CharacterBand
				text={V14_TRACE.text}
				tokens={V14_TRACE.tokens}
				labels={V14_TRACE.labels}
				pieces={V14_TRACE.pieces}
				showBoundaryMarkers={true}
			/>
		)

		const markersOff = renderToStaticMarkup(
			<CharacterBand
				text={V14_TRACE.text}
				tokens={V14_TRACE.tokens}
				labels={V14_TRACE.labels}
				pieces={V14_TRACE.pieces}
				showBoundaryMarkers={false}
			/>
		)

		expect(markersOn).toContain('data-boundary="attached"')
		expect(markersOn).toContain("‿")
		expect(markersOn).toContain('data-boundary="newline"')
		expect(markersOn).toContain("↵")
		expect(markersOn).toContain('data-boundary="space"')
		expect(markersOn).toContain("␣")

		expect(markersOff).not.toContain("data-boundary=")
		expect(markersOff).not.toContain("‿")
		expect(markersOff).not.toContain("↵")
		expect(markersOff).not.toContain("␣")
	})

	it("ReadingsPanel and TileBoard respect showBoundaryMarkers", () => {
		const readingsOn = renderToStaticMarkup(<ReadingsPanel trace={V14_TRACE} showBoundaryMarkers={true} />)
		const readingsOff = renderToStaticMarkup(<ReadingsPanel trace={V14_TRACE} showBoundaryMarkers={false} />)

		expect(readingsOn).toContain("↵Portland")
		expect(readingsOn).toContain("␣OR")
		expect(readingsOn).toContain("‿-")

		expect(readingsOff).not.toContain("↵")
		expect(readingsOff).not.toContain("␣")
		expect(readingsOff).not.toContain("‿")

		const flips: LabelFlip[][] = [
			[
				{
					piece: "OR",
					before: "B-region",
					after: "B-locality",
					leftBoundary: "space",
					rightBoundary: "edge",
					caseShape: "upper",
				},
			],
		]

		const noop = (): void => {}

		const boardOn = renderToStaticMarkup(
			<TileBoard
				tiles={["Portland"]}
				flips={flips}
				probing={false}
				showBoundaryMarkers={true}
				onMove={noop}
				onRemove={noop}
				onReset={noop}
				onProbe={noop}
			/>
		)

		const boardOff = renderToStaticMarkup(
			<TileBoard
				tiles={["Portland"]}
				flips={flips}
				probing={false}
				showBoundaryMarkers={false}
				onMove={noop}
				onRemove={noop}
				onReset={noop}
				onProbe={noop}
			/>
		)

		expect(boardOn).toContain("␣OR B-region→B-locality")
		expect(boardOff).toContain("OR B-region→B-locality")
		expect(boardOff).not.toContain("␣")
	})

	it("ReadingsPanel renders rankerHints and environmentProfile when present and omits them when absent", () => {
		const withoutHints = renderToStaticMarkup(<ReadingsPanel trace={V14_TRACE} />)
		expect(withoutHints).not.toContain("Ranker hints")

		const withHints = renderToStaticMarkup(
			<ReadingsPanel
				trace={{
					...V14_TRACE,
					rankerHints: {
						rankConfidence: 0.91,
						ambiguityEntropy: 0.09,
						environmentProfile: [0.84, 0.72, 0.78, 0.16, 0.05, 0.01, 0.8, 0.88],
					},
				}}
			/>
		)

		expect(withHints).toContain("Ranker hints")
		expect(withHints).toContain("91%")
		expect(withHints).toContain("0.09")
		expect(withHints).toContain("urban core 78%")
		expect(withHints).toContain("84% / 72%")
	})
})
