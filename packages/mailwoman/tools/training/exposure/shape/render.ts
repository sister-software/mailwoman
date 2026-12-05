// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Assembles the address-shape frequency JSON dataset and renders the published MDX reference page.
 */

import { ISO2_TO_NAME } from "@mailwoman/codex/country"
import { countInto, formatPercent } from "@mailwoman/core/math/stats"
import { SHAPE_SEPARATOR } from "@mailwoman/corpus/utils/retention"
import { basename } from "path-ts"

import type {
	CorpusShapeAvailability,
	RealizedShapeCounts,
	UniqueAddressMeasurement,
	UnreadableShapeRows,
} from "./frequencies.ts"

const ADDRESS_SHAPE_FREQUENCIES_SCHEMA = "mailwoman.address-shape-frequencies/v1"

/**
 * Default number of global ordered shapes shown in the page's top-shapes table.
 */
export const DEFAULT_TOP_GLOBAL_SHAPES = 50

interface GlobalShapeFrequencyRow {
	rank: number
	shape: string
	tagSet: string
	trainingRows: number
	trainingShare: number
	trainingCountries: number
	corpusRows: number | null
	corpusShare: number | null
	corpusCountries: number | null
}

/**
 * Compact per-country summary and ordered shape counts for the docs JSON dataset.
 *
 * Each tuple in `shapes` is `[shapeIndex, trainingRows, corpusRows]`.
 * `corpusRows` is `null` when corpus availability wasn't measured.
 */
interface CountryShapeDatasetEntry {
	code: string
	name: string
	trainingRows: number
	trainingGlobalShare: number
	trainingDistinctShapes: number
	corpusRows: number | null
	corpusGlobalShare: number | null
	corpusDistinctShapes: number | null
	shapes: Array<[shapeIndex: number, trainingRows: number, corpusRows: number | null]>
}

/**
 * Complete machine-readable dataset written for the documentation page and interactive table.
 */
export interface ShapeFrequenciesDataset {
	schema: string
	generatedAt: string
	releaseVersion: string | null
	training: {
		runName: string
		runID: string | null
		labelSet: string | null
		corpusVersion: string | null
		corpusManifestSHA256: string | null
		resolvedConfigSHA256: string | null
		sourceKind: "exposure-shapes" | "realized-rows"
		coveredFromStep: number
		coveredToStep: number
		segmentCount: number
		segments: Array<{
			countedFromStep: number
			countedToStep: number
			rowCount: number
			artifactFile: string
		}>
		consumedRows: number
		unreadableRows: number
		unreadable: UnreadableShapeRows
		distinctShapes: number
		distinctCountries: number
		uniqueAddresses: UniqueAddressMeasurement
	}
	corpus: {
		sourceKind: "support-index" | "manifest-train-split"
		corpusVersion: string | null
		artifactName: string
		takenAt: string | null
		filesListed: number
		filesRead: number
		filesHeldOut: number
		deletionsApplied: number | null
		trainRows: number
		unreadableRows: number
		unreadable: UnreadableShapeRows
		distinctShapes: number
		distinctCountries: number
	} | null
	topGlobalLimit: number
	topGlobal: GlobalShapeFrequencyRow[]
	/**
	 * Ordered shape string dictionary referenced by each country entry's `shapes` tuples.
	 */
	shapes: string[]
	countries: CountryShapeDatasetEntry[]
}

interface BuildDatasetOptions {
	releaseVersion?: string | null
	topGlobal?: number
	generatedAt?: string
}

interface RenderPageOptions {
	datasetURL?: string
	sourceOfTruth?: string
}

function tagSetOfShape(shape: string): string {
	return [...new Set(shape.split(SHAPE_SEPARATOR))].toSorted().join("|")
}

function aggregateGlobalShapes(byCountry: ReadonlyMap<string, ReadonlyMap<string, number>>): {
	rowsByShape: Map<string, number>
	countriesByShape: Map<string, number>
	rowsByCountry: Map<string, number>
} {
	const rowsByShape = new Map<string, number>()
	const countriesByShape = new Map<string, number>()
	const rowsByCountry = new Map<string, number>()

	for (const [country, shapes] of byCountry) {
		let countryTotal = 0

		for (const [shape, rows] of shapes) {
			countryTotal += rows
			countInto(rowsByShape, shape, rows)
			countInto(countriesByShape, shape, 1)
		}

		rowsByCountry.set(country, countryTotal)
	}

	return { rowsByShape, countriesByShape, rowsByCountry }
}

/**
 * Combines realized training exposure and optional corpus availability into one deterministic JSON dataset.
 */
export function buildShapeFrequenciesDataset(
	exposure: RealizedShapeCounts,
	corpus: CorpusShapeAvailability | null,
	options: BuildDatasetOptions = {}
): ShapeFrequenciesDataset {
	const topGlobalLimit = options.topGlobal ?? DEFAULT_TOP_GLOBAL_SHAPES
	const generatedAt = options.generatedAt ?? new Date().toISOString()

	const trainingAgg = aggregateGlobalShapes(exposure.byCountry)
	const corpusAgg = corpus ? aggregateGlobalShapes(corpus.byCountry) : null

	const allShapes = new Set<string>(trainingAgg.rowsByShape.keys())

	if (corpusAgg) {
		for (const shape of corpusAgg.rowsByShape.keys()) {
			allShapes.add(shape)
		}
	}

	const orderedShapes = [...allShapes].toSorted((left, right) => {
		const trainingDiff = (trainingAgg.rowsByShape.get(right) ?? 0) - (trainingAgg.rowsByShape.get(left) ?? 0)

		if (trainingDiff !== 0) return trainingDiff

		const corpusDiff = (corpusAgg?.rowsByShape.get(right) ?? 0) - (corpusAgg?.rowsByShape.get(left) ?? 0)

		if (corpusDiff !== 0) return corpusDiff

		return left.localeCompare(right)
	})

	const shapeIndex = new Map<string, number>(orderedShapes.map((shape, index) => [shape, index]))

	const topGlobal: GlobalShapeFrequencyRow[] = orderedShapes
		.filter((shape) => (trainingAgg.rowsByShape.get(shape) ?? 0) > 0)
		.slice(0, topGlobalLimit)
		.map((shape, index) => {
			const trainingRows = trainingAgg.rowsByShape.get(shape) ?? 0
			const corpusRows = corpusAgg ? (corpusAgg.rowsByShape.get(shape) ?? 0) : null

			return {
				rank: index + 1,
				shape,
				tagSet: tagSetOfShape(shape),
				trainingRows,
				trainingShare: exposure.consumedRows > 0 ? trainingRows / exposure.consumedRows : 0,
				trainingCountries: trainingAgg.countriesByShape.get(shape) ?? 0,
				corpusRows,
				corpusShare: corpus && corpusRows != null && corpus.trainRows > 0 ? corpusRows / corpus.trainRows : null,
				corpusCountries: corpusAgg ? (corpusAgg.countriesByShape.get(shape) ?? 0) : null,
			}
		})

	const allCountries = new Set<string>(exposure.byCountry.keys())

	if (corpus) {
		for (const country of corpus.byCountry.keys()) {
			allCountries.add(country)
		}
	}

	const countries: CountryShapeDatasetEntry[] = [...allCountries]
		.toSorted((left, right) => {
			const trainingDiff = (trainingAgg.rowsByCountry.get(right) ?? 0) - (trainingAgg.rowsByCountry.get(left) ?? 0)

			if (trainingDiff !== 0) return trainingDiff

			const corpusDiff = (corpusAgg?.rowsByCountry.get(right) ?? 0) - (corpusAgg?.rowsByCountry.get(left) ?? 0)

			if (corpusDiff !== 0) return corpusDiff

			return left.localeCompare(right)
		})
		.map((code) => {
			const trainingMap = exposure.byCountry.get(code)
			const corpusMap = corpus?.byCountry.get(code)
			const countryTrainingRows = trainingAgg.rowsByCountry.get(code) ?? 0
			const countryCorpusRows = corpusAgg ? (corpusAgg.rowsByCountry.get(code) ?? 0) : null

			const countryShapes = new Set<string>(trainingMap?.keys())

			if (corpusMap) {
				for (const shape of corpusMap.keys()) {
					countryShapes.add(shape)
				}
			}

			const tuples = [...countryShapes]
				.map((shape): [number, number, number | null] => [
					shapeIndex.get(shape)!,
					trainingMap?.get(shape) ?? 0,
					corpus ? (corpusMap?.get(shape) ?? 0) : null,
				])
				.toSorted((left, right) => {
					const trainingDiff = right[1] - left[1]

					if (trainingDiff !== 0) return trainingDiff

					const corpusDiff = (right[2] ?? 0) - (left[2] ?? 0)

					if (corpusDiff !== 0) return corpusDiff

					return left[0] - right[0]
				})

			return {
				code,
				name: ISO2_TO_NAME.get(code) ?? code,
				trainingRows: countryTrainingRows,
				trainingGlobalShare: exposure.consumedRows > 0 ? countryTrainingRows / exposure.consumedRows : 0,
				trainingDistinctShapes: trainingMap?.size ?? 0,
				corpusRows: countryCorpusRows,
				corpusGlobalShare:
					corpus && countryCorpusRows != null && corpus.trainRows > 0 ? countryCorpusRows / corpus.trainRows : null,
				corpusDistinctShapes: corpus ? (corpusMap?.size ?? 0) : null,
				shapes: tuples,
			}
		})

	return {
		schema: ADDRESS_SHAPE_FREQUENCIES_SCHEMA,
		generatedAt,
		releaseVersion: options.releaseVersion ?? null,
		training: {
			runName: exposure.runName,
			runID: exposure.runID,
			labelSet: exposure.labelSet,
			corpusVersion: exposure.corpusVersion,
			corpusManifestSHA256: exposure.corpusManifestSHA256,
			resolvedConfigSHA256: exposure.resolvedConfigSHA256,
			sourceKind: exposure.sourceKind,
			coveredFromStep: exposure.coveredFromStep,
			coveredToStep: exposure.coveredToStep,
			segmentCount: exposure.segmentCount,
			segments: exposure.segments.map((segment) => ({
				countedFromStep: segment.countedFromStep,
				countedToStep: segment.countedToStep,
				rowCount: segment.rowCount,
				artifactFile: segment.artifactFile,
			})),
			consumedRows: exposure.consumedRows,
			unreadableRows: exposure.unreadable.total,
			unreadable: exposure.unreadable,
			distinctShapes: trainingAgg.rowsByShape.size,
			distinctCountries: exposure.byCountry.size,
			uniqueAddresses: exposure.uniqueAddresses,
		},
		corpus: corpus
			? {
					sourceKind: corpus.sourceKind,
					corpusVersion: corpus.corpusVersion,
					artifactName: basename(corpus.artifactPath),
					takenAt: corpus.takenAt,
					filesListed: corpus.filesListed,
					filesRead: corpus.filesRead,
					filesHeldOut: corpus.filesHeldOut,
					deletionsApplied: corpus.deletionsApplied,
					trainRows: corpus.trainRows,
					unreadableRows: corpus.unreadable.total,
					unreadable: corpus.unreadable,
					distinctShapes: corpusAgg!.rowsByShape.size,
					distinctCountries: corpus.byCountry.size,
				}
			: null,
		topGlobalLimit,
		topGlobal,
		shapes: orderedShapes,
		countries,
	}
}

function formatCount(value: number | null): string {
	return value == null ? "Unavailable" : value.toLocaleString("en-US")
}

function formatTableShare(rows: number | null, denominator: number | null): string {
	if (rows == null || denominator == null) return "Unavailable"

	return formatPercent(rows, denominator, 2)
}

/**
 * Renders the published Docusaurus reference page `docs/articles/reference/address-shapes.mdx`
 * from an assembled dataset.
 */
export function renderShapeFrequenciesMDX(dataset: ShapeFrequenciesDataset, options: RenderPageOptions = {}): string {
	const datasetURL = options.datasetURL ?? "/data/address-shape-frequencies.json"

	const sourceOfTruth =
		options.sourceOfTruth ??
		"packages/mailwoman/tools/training/exposure/shape/frequencies.run.ts, packages/mailwoman/tools/training/exposure/shape/frequencies.ts, packages/mailwoman/tools/training/exposure/shape/render.ts, release.config.json"

	const { training, corpus } = dataset
	const releaseLabel = dataset.releaseVersion ? `Mailwoman ${dataset.releaseVersion}` : training.runName
	const corpusVersion = corpus?.corpusVersion ?? training.corpusVersion ?? "unavailable"
	const topShown = dataset.topGlobal.length
	const topTrainingSum = dataset.topGlobal.reduce((sum, row) => sum + row.trainingRows, 0)
	const topCorpusSum = corpus ? dataset.topGlobal.reduce((sum, row) => sum + (row.corpusRows ?? 0), 0) : null

	const uniqueAddressCell =
		training.uniqueAddresses.status === "measured"
			? `${training.uniqueAddresses.distinctSourceIDs.toLocaleString("en-US")} distinct \`source_id\` values (${training.uniqueAddresses.rowsWithSourceID.toLocaleString("en-US")} rows with \`source_id\`, ${training.uniqueAddresses.rowsWithoutSourceID.toLocaleString("en-US")} without)`
			: `Unavailable (${training.uniqueAddresses.reason})`

	const corpusSourceCell = corpus
		? corpus.sourceKind === "support-index"
			? `\`support-index/${corpus.artifactName}\` (${corpus.filesRead.toLocaleString("en-US")} of ${corpus.filesListed.toLocaleString("en-US")} files read, ${corpus.filesHeldOut.toLocaleString("en-US")} held out)`
			: `Train split of \`${corpus.artifactName}\` (${corpus.filesRead.toLocaleString("en-US")} of ${corpus.filesListed.toLocaleString("en-US")} files read, ${corpus.filesHeldOut.toLocaleString("en-US")} held out, ${corpus.deletionsApplied ?? 0} manifest deletion rule${corpus.deletionsApplied === 1 ? "" : "s"} applied)`
		: "Unavailable (no corpus artifact provided)"

	const segmentSummary = training.segments
		.map(
			(segment) =>
				`\`${segment.artifactFile}\` (steps ${segment.countedFromStep.toLocaleString("en-US")} to ${segment.countedToStep.toLocaleString("en-US")}, ${segment.rowCount.toLocaleString("en-US")} rows)`
		)
		.join("; ")

	const topRowsMarkdown = dataset.topGlobal
		.map((row) =>
			[
				String(row.rank),
				`\`${row.shape}\``,
				formatCount(row.trainingRows),
				formatTableShare(row.trainingRows, training.consumedRows),
				formatCount(row.trainingCountries),
				formatCount(row.corpusRows),
				formatTableShare(row.corpusRows, corpus?.trainRows ?? null),
				formatCount(row.corpusCountries),
			].join(" | ")
		)
		.map((line) => `| ${line} |`)
		.join("\n")

	return `---
title: Address shape frequencies
description: Ordered component-label sequence frequencies in the ${dataset.releaseVersion ?? training.runName} training run alongside corpus train-split availability.
role: reference
source-of-truth: ${sourceOfTruth}
---

{/* Generated by packages/mailwoman/tools/training/exposure/shape/frequencies.run.ts. Edit that generator rather than this page. */}

import AddressShapeTable from "@site/src/components/AddressShapeTable/AddressShapeTable"

# Address shape frequencies

This reference reports which ordered component-label sequences the trainer consumed during the ${releaseLabel} run (\`${training.runName}\`), beside the counts and shares of those same sequences in the \`${corpusVersion}\` corpus train split.

An **ordered shape** is the left-to-right sequence of \`ComponentTag\` labels on a labeled address, written with \`->\` separators such as \`house_number -> street -> locality -> region -> postcode\`. Order distinguishes layouts that share one **unordered tag set**: French \`house_number -> street -> postcode -> locality\` and British \`house_number -> street -> locality -> postcode\` share the tag set \`house_number|locality|postcode|street\`, while appearing as separate rows here.

**Training exposure** and **corpus availability** measure different stages and appear in separate columns:

- **Training rows** count consumed row presentations across the training steps covered below. Source weights, country weights, repeated epochs, and training-time augmentations can present one underlying address more than once, or synthesize shapes that the unaugmented corpus doesn't hold.
- **Corpus rows** count rows in the corpus train split after split attribution and manifest deletions, before mixture weighting and training-time augmentation.
- Training exposure records which sequences the run consumed. It doesn't measure prediction accuracy on held-out addresses.

## Artifact provenance and denominators

Every global share divides matching rows by the stage's total denominator below. Every per-country share divides matching rows in that country by that country's stage total. Unreadable rows remain part of the denominator and are reported separately rather than dropped.

| Field | Value |
| --- | --- |
| Published release | ${dataset.releaseVersion ? `\`${dataset.releaseVersion}\`` : "Not declared"} |
| Training run | \`${training.runName}\`${training.runID ? ` (\`${training.runID}\`)` : ""} |
| Label set | ${training.labelSet ? `\`${training.labelSet}\`` : "Unavailable"} |
| Covered training steps | ${training.coveredFromStep.toLocaleString("en-US")} to ${training.coveredToStep.toLocaleString("en-US")} (${training.segmentCount} contiguous segment${training.segmentCount === 1 ? "" : "s"}) |
| Realized exposure segments | ${segmentSummary} |
| Training consumed rows (denominator) | ${training.consumedRows.toLocaleString("en-US")} |
| Training unreadable rows | ${training.unreadableRows.toLocaleString("en-US")} |
| Distinct training ordered shapes | ${training.distinctShapes.toLocaleString("en-US")} across ${training.distinctCountries.toLocaleString("en-US")} countries |
| Unique addresses consumed | ${uniqueAddressCell} |
| Corpus version | \`${corpusVersion}\`${training.corpusManifestSHA256 ? ` (manifest SHA-256 \`${training.corpusManifestSHA256.slice(0, 16)}\`)` : ""} |
| Corpus availability source | ${corpusSourceCell} |
| Corpus train rows (denominator) | ${corpus ? corpus.trainRows.toLocaleString("en-US") : "Unavailable"} |
| Corpus unreadable rows | ${corpus ? corpus.unreadableRows.toLocaleString("en-US") : "Unavailable"} |
| Distinct corpus ordered shapes | ${corpus ? `${corpus.distinctShapes.toLocaleString("en-US")} across ${corpus.distinctCountries.toLocaleString("en-US")} countries` : "Unavailable"} |
| Full counts dataset | [\`${datasetURL}\`](${datasetURL}) (${dataset.shapes.length.toLocaleString("en-US")} distinct shapes across ${dataset.countries.length.toLocaleString("en-US")} countries) |

## Global top ${topShown} ordered shapes

The top ${topShown} ordered shapes by consumed training rows account for ${topTrainingSum.toLocaleString("en-US")} of ${training.consumedRows.toLocaleString("en-US")} consumed rows (${formatTableShare(topTrainingSum, training.consumedRows)})${corpus && topCorpusSum != null ? `, and ${topCorpusSum.toLocaleString("en-US")} of ${corpus.trainRows.toLocaleString("en-US")} corpus train rows (${formatTableShare(topCorpusSum, corpus.trainRows)})` : ""}. Shares below use the global denominators from the provenance table.

| Rank | Ordered shape | Training rows | Training share | Training countries | Corpus rows | Corpus share | Corpus countries |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
${topRowsMarkdown}

## Per-country ordered shapes

Select a country to inspect every ordered shape recorded in either training exposure or corpus availability for that country. Each percentage uses that country's own stage total as its denominator, keeping training exposure separate from corpus availability.

<AddressShapeTable />

## Regeneration

Regenerate this page and its companion JSON dataset on a host that holds the training run directory and corpus manifest under the data root:

\`\`\`sh
node packages/mailwoman/tools/training/exposure/shape/frequencies.run.ts \\
  --run-dir "$MAILWOMAN_DATA_ROOT/runs/${training.runName}" \\
  --manifest "$MAILWOMAN_DATA_ROOT/corpus/versioned/v${corpusVersion}/corpus-v${corpusVersion}/MANIFEST.json"
\`\`\`

## See also

- [Component schema](./schema.mdx) defines every canonical \`ComponentTag\` label that appears in an ordered shape.
- [Coverage by jurisdiction](./coverage.mdx) reports corpus row counts, training admission, gazetteer entries, and support promises per jurisdiction.
- [Supported languages and countries](./support.mdx) lists what Mailwoman guarantees by country and script.
- [Data and model quality](../explanation/data-and-model-quality.mdx) explains how corpus composition relates to held-out evaluation.
`
}
