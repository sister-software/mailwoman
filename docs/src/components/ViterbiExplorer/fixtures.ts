// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Curated real traces for the homepage two-column lookup comparison.
 *
 * Precomputed traces render immediately with zero download.
 * They upgrade silently to live browser traces once the parser loads.
 */

import type { ViterbiTrellisTrace } from "@mailwoman/react/pipeline/viterbi/engine"

export interface CompetitorSplitChip {
	readonly text: string
	readonly label: string
	readonly suspect?: boolean
}

export interface CompetitorSearchHit {
	readonly label: string
	readonly note: string
	readonly detail: string
	readonly wrong?: boolean
}

export interface LookupComparisonPreset {
	readonly id: string
	readonly label: string
	readonly address: string
	readonly competitor: {
		readonly splitNote: string
		readonly splitChips: readonly CompetitorSplitChip[]
		readonly searchNote: string
		readonly searchHits: readonly CompetitorSearchHit[]
		readonly outcomeTitle: string
		readonly outcomeDetail: string
	}
	readonly patterns: {
		readonly summary: string
		readonly cues: readonly string[]
	}
	readonly mapResult: {
		readonly matchBadge: string
		readonly coordinates: string
		readonly sourceLabel: string
		readonly placeName: string
	}
	readonly trace: ViterbiTrellisTrace
}

/**
 * Real comma-free traces captured from `NeuralAddressClassifier.loadFromWeights()`.
 */
export const VITERBI_PRESETS: readonly LookupComparisonPreset[] = [
	{
		id: "st-pete",
		label: "Saint Petersburg FL",
		address: "Saint Petersburg FL",
		competitor: {
			splitNote: "Treats “Saint” as a street abbreviation and separates it from “Petersburg”.",
			splitChips: [
				{ text: "Saint", label: "Street?", suspect: true },
				{ text: "Petersburg", label: "City?", suspect: true },
				{ text: "FL", label: "State" },
			],
			searchNote: "Sends loose words to a large search server and relies on keyword ranking to pick a town.",
			searchHits: [
				{
					label: "Saint Petersburg St",
					note: "Top keyword hit",
					detail: "Matches “Saint” as a street prefix.",
					wrong: true,
				},
				{
					label: "Petersburg, VA",
					note: "Partial match",
					detail: "Drops “Saint” and picks a common city.",
					wrong: true,
				},
				{
					label: "Saint Petersburg, FL",
					note: "Ranked lower",
					detail: "Correct city, ranked below the street match.",
				},
			],
			outcomeTitle: "Wrong place, no audit trail",
			outcomeDetail: "Can rank a street name or another town first, with no record of why.",
		},
		patterns: {
			summary: "Recognizes “Saint Petersburg” as a two-word city followed by a state code.",
			cues: ["Two-word city", "State code"],
		},
		mapResult: {
			matchBadge: "City match",
			coordinates: "27.7676, -82.6403",
			sourceLabel: "Open place data",
			placeName: "Saint Petersburg, Florida",
		},
		trace: {
			text: "Saint Petersburg FL",
			pieces: [
				{ piece: "Saint", start: 0, end: 5 },
				{ piece: "Petersburg", start: 6, end: 16 },
				{ piece: "FL", start: 17, end: 19 },
			],
			labels: ["B-locality", "I-locality", "B-region", "O"],
			logits: [
				[6.84, 0.05, -0.1, -2.07],
				[-0.01, 7.51, 0.21, -1.94],
				[0.23, -0.15, 7.09, -2.34],
			],
			emissions: [
				[8.84, 0.05, -0.1, -2.07],
				[-0.01, 9.51, 0.21, -1.94],
				[0.23, -0.15, 7.09, -2.34],
			],
			path: [0, 1, 2],
			priors: [{ kind: "queryShape", applied: true }],
		},
	},
	{
		id: "berlin",
		label: "German street",
		address: "Straußstraße 27 12623 Berlin",
		competitor: {
			splitNote: "Expects a leading house number, leaving “27” and “12623” ungrouped without a comma.",
			splitChips: [
				{ text: "Straußstraße", label: "Street?" },
				{ text: "27 12623", label: "Unassigned numbers", suspect: true },
				{ text: "Berlin", label: "City" },
			],
			searchNote: "Searches loose words without knowing which number is the building and which is the postcode.",
			searchHits: [
				{
					label: "Berlin (city center)",
					note: "Drops numbers",
					detail: "Ignores ungrouped house and postal numbers.",
					wrong: true,
				},
				{
					label: "Straußstraße (street center)",
					note: "No house match",
					detail: "Finds the street name without building 27.",
					wrong: true,
				},
				{
					label: "Straußstraße 27, 12623 Berlin",
					note: "Ranked lower",
					detail: "Correct building, buried below partial hits.",
				},
			],
			outcomeTitle: "Falls back to city center",
			outcomeDetail: "Loses building accuracy when number order differs from standard templates.",
		},
		patterns: {
			summary: "Recognizes “12623” before “Berlin” as a five-digit German postcode.",
			cues: ["5-digit postcode", "Street-first order"],
		},
		mapResult: {
			matchBadge: "Rooftop match",
			coordinates: "52.5269, 13.5975",
			sourceLabel: "OpenStreetMap",
			placeName: "Straußstraße 27, 12623 Berlin",
		},
		trace: {
			text: "Straußstraße 27 12623 Berlin",
			pieces: [
				{ piece: "Straußstraße", start: 0, end: 12 },
				{ piece: "27", start: 13, end: 15 },
				{ piece: "12623", start: 16, end: 21 },
				{ piece: "Berlin", start: 22, end: 28 },
			],
			labels: ["B-street", "B-house_number", "B-postcode", "B-locality", "O"],
			logits: [
				[7.22, 0.01, -0.03, -0.05, -1.55],
				[1.46, 7.92, 0.97, 0.97, -0.86],
				[0.66, 0.33, 7.36, 0.54, -1.28],
				[0.4, 0.18, 0.21, 7.44, -1.48],
			],
			emissions: [
				[7.22, 0.01, -0.03, -0.05, -1.55],
				[1.46, 7.92, 0.97, 0.97, -0.86],
				[0.66, 0.33, 7.91, 0.54, -1.28],
				[0.4, 0.18, 0.21, 7.44, -1.48],
			],
			path: [0, 1, 2, 3],
			priors: [{ kind: "queryShape", applied: true }],
		},
	},
	{
		id: "nyc",
		label: "New York street",
		address: "350 5th Ave New York NY 10118",
		competitor: {
			splitNote: "Without commas, simple rules have no reliable boundary between “5th Ave” and “New York”.",
			splitChips: [
				{ text: "350", label: "House #" },
				{ text: "5th Ave New", label: "Street?", suspect: true },
				{ text: "York", label: "City?", suspect: true },
				{ text: "NY 10118", label: "State + ZIP" },
			],
			searchNote: "Relies on keyword overlap across a large search index to separate street from city.",
			searchHits: [
				{
					label: "York St, New York",
					note: "Split city word",
					detail: "Attaches “New” to the street and searches “York”.",
					wrong: true,
				},
				{
					label: "5th Ave, New York",
					note: "Street center",
					detail: "Matches the avenue without a building number.",
					wrong: true,
				},
				{
					label: "350 5th Ave, New York, NY 10118",
					note: "Unverified rank",
					detail: "Correct building, with no check that names stayed whole.",
				},
			],
			outcomeTitle: "Unchecked split",
			outcomeDetail: "Returns a search rank score without confirming that multi-word names stayed intact.",
		},
		patterns: {
			summary: "Recognizes “10118” as a five-digit US ZIP code at the end of a street address.",
			cues: ["5-digit ZIP", "Street address"],
		},
		mapResult: {
			matchBadge: "Rooftop match",
			coordinates: "40.7484, -73.9857",
			sourceLabel: "US address data",
			placeName: "Empire State Building, New York",
		},
		trace: {
			text: "350 5th Ave New York NY 10118",
			pieces: [
				{ piece: "350", start: 0, end: 3 },
				{ piece: "5", start: 4, end: 5 },
				{ piece: "th", start: 5, end: 7 },
				{ piece: "Ave", start: 8, end: 11 },
				{ piece: "New", start: 12, end: 15 },
				{ piece: "York", start: 16, end: 20 },
				{ piece: "NY", start: 21, end: 23 },
				{ piece: "10118", start: 24, end: 29 },
			],
			labels: [
				"B-house_number",
				"B-street",
				"I-street",
				"B-street_suffix",
				"B-locality",
				"I-locality",
				"B-region",
				"B-postcode",
				"O",
			],
			logits: [
				[7.47, 1.05, 0.92, 0.62, 0.8, 0.7, 0.59, 0.38, -0.79],
				[-0.08, 7.19, 0.05, -0.15, -0.11, 0.18, -0.11, -0.09, -0.83],
				[0.28, 0.73, 7.56, 0.11, 0.62, 0.58, 0.25, 0.24, -0.65],
				[0.14, 0.6, 0.73, 7.39, 0.66, 0.69, 0.59, 0.12, -1.25],
				[0.5, 0.71, 0.92, 0.8, 7.73, 0.45, 0.75, 0.56, -1.08],
				[0.52, 0.43, 0.78, 0.47, 0.56, 7.71, 0.49, 0.39, -1.7],
				[0.11, 0.5, 0.46, 0.32, 0.46, 0.22, 7.08, 0.19, -1.49],
				[0.27, 0.45, 0.62, 0.35, 0.63, 0.77, 0.23, 7.29, -1.03],
			],
			emissions: [
				[7.47, 1.05, 0.92, 0.62, 0.8, 0.7, 0.59, 0.38, -0.79],
				[-0.08, 7.19, 0.05, -0.15, -0.11, 0.18, -0.11, -0.09, -0.83],
				[0.28, 0.73, 7.56, 0.11, 0.62, 0.58, 0.25, 0.24, -0.65],
				[0.14, 0.6, 0.73, 7.39, 0.66, 0.69, 0.59, 0.12, -1.25],
				[0.5, 0.71, 0.92, 0.8, 7.73, 0.45, 0.75, 0.56, -1.08],
				[0.52, 0.43, 0.78, 0.47, 0.56, 7.71, 0.49, 0.39, -1.7],
				[0.11, 0.5, 0.46, 0.32, 0.46, 0.22, 7.08, 0.19, -1.49],
				[0.27, 0.45, 0.62, 0.35, 0.63, 0.77, 0.23, 7.84, -1.03],
			],
			path: [0, 1, 2, 3, 4, 5, 6, 7],
			priors: [{ kind: "queryShape", applied: true }],
		},
	},
] as const
