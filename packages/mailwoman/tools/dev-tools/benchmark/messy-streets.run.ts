#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Fetches, caches, runs, and scores the SIGSPATIAL 2026 MESSY STREETS Gold Tier
 *   benchmark against Mailwoman using multi-threaded `geocodeInputs` worker pools.
 *
 *   The benchmark evaluates 3,000 scored observations across 959 distinct Web Data Commons inputs.
 *
 *   Usage:
 *   node packages/mailwoman/tools/dev-tools/benchmark/messy-streets.run.ts \
 *     [--arm permissive --arm plus-osm] [--workers 8] [--out-dir <dir>] [--report <path.md>]
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile, sortedGlob } from "@mailwoman/core/fs/readers"
import { isDirectory, realPath } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import {
	createSymbolicLink,
	makeDirectories,
	writeLocalJSONFile,
	writeLocalJSONLFile,
	writeLocalTextFile,
} from "@mailwoman/core/fs/writers"
import { assertCheckoutLocality } from "@mailwoman/core/module/checkout-locality"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { availableParallelism } from "@mailwoman/core/utils/system"
import { resolveWeights } from "@mailwoman/neural/weights"
import { DEFAULT_WEIGHTS_LOCALE } from "@mailwoman/neural/weights/families"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { basename, PathBuilder, resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"

import type { GeocodeBatchConfig } from "#geocode/batch/config"
import { DEFAULT_GEOCODE_WORKERS, type GeocodeBatchInput, geocodeInputs } from "#geocode/batch/stream"
import { readMailwomanManifest } from "#package/metadata"
import {
	defaultMessyStreetsCacheDir,
	ensureMessyStreetsDataset,
	MESSY_STREETS_COMMIT,
	MESSY_STREETS_REPO,
	readMessyStreetsGoldRows,
	readTable4Reference,
} from "#tools/eval-harness/messy-streets/dataset"
import {
	type MessyStreetsAnswerRow,
	type MessyStreetsArmScore,
	type MessyStreetsProvenance,
	type MessyStreetsReport,
	renderMessyStreetsMarkdown,
	scoreMessyStreetsArm,
} from "#tools/eval-harness/messy-streets/score"

assertCheckoutLocality(import.meta.dirname)

const ARM_NAMES = ["permissive", "plus-osm"] as const

type ArmName = (typeof ARM_NAMES)[number]

const DEFAULT_BATCH_SIZE = 16
const DEFAULT_FETCH_CONCURRENCY = 6
const DEFAULT_WORKERS = Math.min(DEFAULT_GEOCODE_WORKERS, availableParallelism())

const { values: flags } = parseArguments({
	options: {
		arm: {
			type: "string",
			multiple: true,
			description: "Arm to run: permissive, plus-osm (repeatable; defaults to both)",
		},
		workers: {
			type: "string",
			default: String(DEFAULT_WORKERS),
			description: "Worker threads for parallel geocoding",
		},
		"batch-size": {
			type: "string",
			default: String(DEFAULT_BATCH_SIZE),
			description: "Inputs dispatched per worker batch",
		},
		"fetch-concurrency": {
			type: "string",
			default: String(DEFAULT_FETCH_CONCURRENCY),
			description: "Concurrent upstream slice downloads on cache miss",
		},
		"data-root": {
			type: "string",
			description: "Mailwoman data root (defaults to $MAILWOMAN_DATA_ROOT)",
		},
		"cache-dir": {
			type: "string",
			description: "Local cache directory for the pinned Messy Streets dataset",
		},
		"out-dir": {
			type: "string",
			description: "Directory where per-arm answer JSONL and summary JSON are written",
		},
		report: {
			type: "string",
			description: "Optional Markdown report path to write",
		},
		refresh: {
			type: "boolean",
			default: false,
			description: "Re-fetch upstream Messy Streets slices even when cached",
		},
		"score-only": {
			type: "boolean",
			default: false,
			description: "Re-score existing answer JSONL files under --out-dir without geocoding",
		},
	},
})

function parseArms(raw: readonly string[] | undefined): ArmName[] {
	if (!raw?.length) return [...ARM_NAMES]

	const selected: ArmName[] = []

	for (const name of raw) {
		if (name !== "permissive" && name !== "plus-osm") {
			throw new Error(`Unsupported --arm value "${name}". Expected one of: ${ARM_NAMES.join(", ")}`)
		}

		if (!selected.includes(name)) {
			selected.push(name)
		}
	}

	return selected
}

function parsePositiveInteger(value: string | undefined, name: string, fallback: number): number {
	if (value == null) return fallback

	const parsed = Number.parseInt(value, 10)

	if (!Number.isFinite(parsed) || parsed < 1) {
		throw new Error(`--${name} must be a positive integer, got "${value}"`)
	}

	return parsed
}

/**
 * Builds a read-only symlink view of `sourceRoot` omitting ODbL OpenStreetMap layers
 * (`osm-planet/`, `db/osm/`, `db/poi/stations.db`, and `db/poi/poi-osm*`).
 *
 * This runs the permissive arm on identical permissive layers without altering `sourceRoot`.
 */
async function populatePermissiveDataRoot(sourceRoot: PathBuilder, targetRoot: PathBuilder): Promise<void> {
	const topEntries = await sortedGlob(sourceRoot, "*", { onlyFiles: false })

	for (const entry of topEntries) {
		const name = basename(entry)

		if (name === "osm-planet" || name === "db") continue

		await createSymbolicLink(entry, targetRoot(name))
	}

	const sourceDB = sourceRoot("db")
	const targetDB = targetRoot("db")

	await makeDirectories(targetDB)

	if (await isDirectory(sourceDB)) {
		const dbEntries = await sortedGlob(sourceDB, "*", { onlyFiles: false })

		for (const entry of dbEntries) {
			const name = basename(entry)

			if (name === "osm" || name === "poi") continue

			await createSymbolicLink(entry, targetDB(name))
		}

		const sourcePOI = sourceDB("poi")

		if (await isDirectory(sourcePOI)) {
			const targetPOI = targetDB("poi")

			await makeDirectories(targetPOI)

			const poiEntries = await sortedGlob(sourcePOI, "*", { onlyFiles: false })

			for (const entry of poiEntries) {
				const name = basename(entry)

				if (name === "stations.db" || name.startsWith("poi-osm")) continue

				await createSymbolicLink(entry, targetPOI(name))
			}
		}
	}
}

async function runArmGeocode(
	arm: ArmName,
	uniqueInputs: readonly string[],
	dataRoot: PathBuilder,
	workers: number,
	batchSize: number
): Promise<{ answers: Map<string, MessyStreetsAnswerRow>; wallMs: number; qps: number }> {
	const batchInputs: GeocodeBatchInput[] = uniqueInputs.map((input, index) => ({
		id: String(index),
		input,
	}))

	const answers = new Map<string, MessyStreetsAnswerRow>()
	const started = performance.now()

	const executeWithRoot = async (armRoot: PathBuilder): Promise<void> => {
		const config: GeocodeBatchConfig = {
			dataRoot: armRoot.toString(),
			session: {
				countryScope: "none",
			},
		}

		for await (const output of geocodeInputs(batchInputs, config, { concurrency: workers, batchSize })) {
			const index = Number.parseInt(output.id, 10)
			const input = uniqueInputs[index]!
			const { result } = output

			answers.set(input, {
				input,
				lat: result.lat,
				lon: result.lon,
				resolutionTier: result.resolution_tier,
				coordinateSource: result.coordinate_source?.source ?? null,
				countryCode: result.countryCode,
				epistemicStatus: result.epistemic_status,
				uncertaintyM: result.uncertainty_m,
				latencyMs: null,
				baseOnly: output.baseOnly,
			})
		}
	}

	if (arm === "permissive") {
		await using viewDir = await temporaryDirectory("mailwoman-messy-streets-permissive-")

		await populatePermissiveDataRoot(dataRoot, viewDir.path)
		await executeWithRoot(viewDir.path)
	} else {
		await executeWithRoot(dataRoot)
	}

	const wallMs = performance.now() - started
	const qps = wallMs > 0 ? (uniqueInputs.length * 1000) / wallMs : 0

	return { answers, wallMs, qps }
}

async function collectProvenance(
	dataRoot: PathBuilder,
	goldSHA256: string,
	workers: number,
	armTiming: Record<string, { wallMs: number; qps: number }>
): Promise<MessyStreetsProvenance> {
	const manifest = await readMailwomanManifest()
	const weights = await resolveWeights({ locale: DEFAULT_WEIGHTS_LOCALE })

	if (!weights.modelCardPath) {
		throw new Error("messy-streets: resolved base weights bundle ships no model card.")
	}

	const card = await readLocalJSONFile<{ name: string; version: string }>(weights.modelCardPath)
	const candidatePath = wofDatabaseRoot(dataRoot)("candidate.db")

	return {
		ranAt: new Date().toISOString(),
		gitHead: await gitHead(repoRootPath()),
		mailwomanVersion: manifest.version,
		modelFile: basename(await realPath(weights.modelPath)),
		modelCard: `${card.name}@${card.version}`,
		gazetteer: basename(await realPath(candidatePath)),
		upstreamRepo: MESSY_STREETS_REPO,
		upstreamCommit: MESSY_STREETS_COMMIT,
		goldSHA256,
		workers,
		armTiming,
	}
}

async function main(): Promise<void> {
	const arms = parseArms(flags.arm)
	const workers = parsePositiveInteger(flags.workers, "workers", DEFAULT_WORKERS)
	const batchSize = parsePositiveInteger(flags["batch-size"], "batch-size", DEFAULT_BATCH_SIZE)

	const fetchConcurrency = parsePositiveInteger(
		flags["fetch-concurrency"],
		"fetch-concurrency",
		DEFAULT_FETCH_CONCURRENCY
	)

	const root = flags["data-root"] ? PathBuilder.from(flags["data-root"]) : dataRootPath()
	const cacheDir = flags["cache-dir"] ? PathBuilder.from(flags["cache-dir"]) : defaultMessyStreetsCacheDir(root)

	console.error(`Preparing MESSY STREETS dataset in ${cacheDir}...`)

	const dataset = await ensureMessyStreetsDataset({
		cacheDir,
		fetchConcurrency,
		refresh: flags.refresh,
	})

	console.error(
		`Dataset ready (${dataset.cacheHit ? "verified cache hit" : "fetched & normalized"}): ` +
			`${dataset.manifest.rowCount} rows, ${dataset.manifest.distinctInputs} distinct inputs ` +
			`(SHA-256 ${dataset.manifest.goldSHA256.slice(0, 12)})`
	)

	const [goldRows, table4Reference] = await Promise.all([
		readMessyStreetsGoldRows(dataset.goldPath),
		readTable4Reference(dataset.table4Path),
	])

	const uniqueInputs = [...new Set(goldRows.map((row) => row.input))]
	const outDir = flags["out-dir"] ? PathBuilder.from(flags["out-dir"]) : cacheDir("runs", "latest")

	await makeDirectories(outDir)

	const armTiming: Record<string, { wallMs: number; qps: number }> = {}
	const armScores: MessyStreetsArmScore[] = []

	for (const arm of arms) {
		const armLabel = `mailwoman-${arm}`
		const answersPath = outDir(`${armLabel}.answers.jsonl`)
		let answersByInput: Map<string, MessyStreetsAnswerRow>

		if (flags["score-only"]) {
			console.error(`Reading saved answers for ${armLabel} from ${answersPath}...`)

			const saved = await Array.fromAsync(JSONSpliterator.fromAsync<MessyStreetsAnswerRow>(answersPath))

			answersByInput = new Map(saved.map((row) => [row.input, row]))
		} else {
			console.error(
				`Running ${armLabel} on ${uniqueInputs.length} distinct inputs across ${workers} workers (batch ${batchSize})...`
			)

			const run = await runArmGeocode(arm, uniqueInputs, root, workers, batchSize)

			answersByInput = run.answers
			armTiming[armLabel] = { wallMs: run.wallMs, qps: run.qps }

			const orderedAnswers = uniqueInputs.map((input) => answersByInput.get(input)!)

			await writeLocalJSONLFile(orderedAnswers, answersPath)

			console.error(
				`Completed ${armLabel} in ${(run.wallMs / 1000).toFixed(1)} s (${run.qps.toFixed(1)} qps) -> ${answersPath}`
			)
		}

		const score = scoreMessyStreetsArm(armLabel, goldRows, answersByInput)

		armScores.push(score)

		console.error(
			`${armLabel}: CRR ${score.crr.meanPct.toFixed(1)} ± ${score.crr.twoSEMPct.toFixed(1)}% | ` +
				`GH1 ${score.gh1.meanPct.toFixed(1)} ± ${score.gh1.twoSEMPct.toFixed(1)}% | ` +
				`GH4 ${score.gh4.meanPct.toFixed(1)} ± ${score.gh4.twoSEMPct.toFixed(1)}% | ` +
				`GH6 ${score.gh6.meanPct.toFixed(1)} ± ${score.gh6.twoSEMPct.toFixed(1)}%`
		)
	}

	const provenance = await collectProvenance(root, dataset.manifest.goldSHA256, workers, armTiming)
	const report: MessyStreetsReport = { provenance, arms: armScores, table4Reference }
	const markdown = renderMessyStreetsMarkdown(report)

	await writeLocalJSONFile(report, outDir("summary.json"))
	await writeLocalTextFile(markdown, outDir("report.md"))

	if (flags.report) {
		await writeLocalTextFile(markdown, resolvePath(flags.report))

		console.error(`Wrote Markdown report to ${flags.report}`)
	}

	console.log(markdown)
}

await main()
