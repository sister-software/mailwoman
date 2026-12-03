#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Grades the 30-address Belgian panel (`docs/static/benchmarks/be-panel.json`) through
 *   `createGeocodeSession` across three configurations (`base`, `fr-overlay`, `country-pinned`).
 */

import { dataRootPath } from "@mailwoman/core/data-root"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { realPath } from "@mailwoman/core/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import type { GeocodeResult } from "@mailwoman/core/geocode"
import { repoRootPath } from "@mailwoman/core/paths"
import { gitHead } from "@mailwoman/core/repo/git"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON, stringifyJSON } from "@mailwoman/core/values/json"
import { resolveWeights } from "@mailwoman/neural/weights"
import { stripCombiningMarks } from "@mailwoman/normalize/fold"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { basename, PathBuilder, resolvePath } from "path-ts"

import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeSession } from "#geocode/session"
import { readMailwomanManifest } from "#package/metadata"

const DEFAULT_PANEL_PATH = repoRootPath("docs", "static", "benchmarks", "be-panel.json").toString()
const DEFAULT_OUT_PATH = repoRootPath("docs", "static", "benchmarks", "be-results.json").toString()

/**
 * Two bilingual surface forms of the same Brussels street within this distance count as agreeing.
 */
const PAIR_AGREEMENT_KM = 0.1

interface BelgiumArm {
	name: string
	locale: string
	defaultCountry?: string
}

const ARMS: readonly BelgiumArm[] = [
	{ name: "base", locale: "en-US" },
	{ name: "fr-overlay", locale: "fr-FR" },
	// country-branch: the third arm explicitly pins Belgium to measure country-pinned routing.
	{ name: "country-pinned", locale: "en-US", defaultCountry: "BE" },
]

interface BelgiumBBox {
	minLat: number
	maxLat: number
	minLon: number
	maxLon: number
}

interface BelgiumPanelRow {
	id: string
	input: string
	language: string
	area: string
	pair?: string | null
	acceptedLocality: string[]
}

interface BelgiumPanel {
	bbox: BelgiumBBox
	rows: BelgiumPanelRow[]
}

interface BelgiumRecord {
	id: string
	input: string
	language?: string
	area?: string
	pair?: string | null
	lat?: number | null
	lon?: number | null
	tier?: string | null
	answeredAt?: string
	countryCode?: string | null
	inBelgium?: boolean
	localityParsed?: boolean
	localityNameMatched?: boolean
	localityResolved?: boolean
	hierarchyNames?: string[]
	parsed?: {
		house_number?: string | null
		street?: string | null
		postcode?: string | null
		locality?: string | null
	}
	error?: string
}

const { values: flags } = parseArguments({
	options: {
		"data-root": { type: "string" },
		out: { type: "string", default: DEFAULT_OUT_PATH },
		panel: { type: "string", default: DEFAULT_PANEL_PATH },
	},
})

const DATA_ROOT = flags["data-root"] ? PathBuilder.from(flags["data-root"]) : dataRootPath()
const candidatePath = wofDatabaseRoot(DATA_ROOT)("candidate.db")

function foldLocalityName(name: string): string {
	return stripCombiningMarks(name)
		.toLowerCase()
		.replaceAll(/[^\p{L}\p{N}]+/gu, " ")
		.trim()
}

function localityChecks(result: GeocodeResult, accepted: readonly string[], inBelgium: boolean) {
	const acceptedSet = new Set(accepted.map(foldLocalityName))

	const hierarchyNames = (result.hierarchy ?? [])
		.flatMap((node) => [node.name, node.value])
		.filter((value): value is string => Boolean(value))

	const nameMatched = hierarchyNames.some((name) => acceptedSet.has(foldLocalityName(name)))

	return {
		parsed: Boolean(result.locality) && acceptedSet.has(foldLocalityName(result.locality!)),
		nameMatched,
		resolved: nameMatched && inBelgium,
		hierarchyNames: [...new Set(hierarchyNames)],
	}
}

function inBox(box: BelgiumBBox, lat: number, lon: number): boolean {
	return lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon
}

async function weightsStamp(locale: string) {
	const resolved = await resolveWeights({ locale })

	if (!resolved.modelCardPath) {
		throw new Error("be-panel: the resolved weights bundle ships no model card.")
	}

	const card = await readLocalJSONFile<{ name: string; version: string }>(resolved.modelCardPath)

	return {
		locale,
		model: basename(await realPath(resolved.modelPath)),
		modelCard: `${card.name}@${card.version}`,
		source: resolved.source,
	}
}

async function versionStamp() {
	const manifest = await readMailwomanManifest()
	const base = await weightsStamp(ARMS[0]!.locale)

	return {
		gitHead: await gitHead(repoRootPath()),
		mailwoman: manifest.version,
		model: base.model,
		modelCard: base.modelCard,
		gazetteer: basename(await realPath(candidatePath)),
	}
}

async function runArm(arm: BelgiumArm, panel: BelgiumPanel) {
	await using session = await createGeocodeSession(
		createGeocodeSessionOptions({
			locale: arm.locale,
			dataRoot: DATA_ROOT,
			...(arm.defaultCountry ? { defaultCountry: arm.defaultCountry } : {}),
		})
	)

	const records: BelgiumRecord[] = []

	for (const row of panel.rows) {
		try {
			const { result } = await session.geocode(row.input)
			const hasCoordinate = typeof result.lat === "number" && typeof result.lon === "number"
			const inBelgium = hasCoordinate && inBox(panel.bbox, result.lat!, result.lon!)
			const locality = localityChecks(result, row.acceptedLocality, inBelgium)

			records.push({
				id: row.id,
				input: row.input,
				language: row.language,
				area: row.area,
				pair: row.pair,
				lat: result.lat,
				lon: result.lon,
				tier: result.resolution_tier,
				answeredAt: hasCoordinate ? (result.resolution_tier ?? "none") : "none",
				countryCode: result.countryCode,
				inBelgium,
				localityParsed: locality.parsed,
				localityNameMatched: locality.nameMatched,
				localityResolved: locality.resolved,
				hierarchyNames: locality.hierarchyNames,
				parsed: {
					house_number: result.house_number,
					street: result.street,
					postcode: result.postcode,
					locality: result.locality,
				},
			})
		} catch (error) {
			records.push({
				id: row.id,
				input: row.input,
				error: error instanceof Error ? error.message : String(error),
			})
		}
	}

	const byPair = new Map<string, BelgiumRecord[]>()

	for (const record of records) {
		if (!record.pair) continue

		const bucket = byPair.get(record.pair) ?? []

		bucket.push(record)
		byPair.set(record.pair, bucket)
	}

	const pairs = [...byPair.entries()].map(([pair, bucket]) => {
		const [a, b] = bucket

		const comparable =
			bucket.length === 2 &&
			typeof a?.lat === "number" &&
			typeof a?.lon === "number" &&
			typeof b?.lat === "number" &&
			typeof b?.lon === "number"

		return {
			pair,
			nl: bucket.find((r) => r.language === "nl")?.input ?? null,
			fr: bucket.find((r) => r.language === "fr")?.input ?? null,
			comparable,
			km: comparable ? Number(haversine(a!.lat!, a!.lon!, b!.lat!, b!.lon!).toFixed(4)) : null,
			sameTier: bucket.length === 2 ? a?.tier === b?.tier : null,
		}
	})

	const tiers: Record<string, number> = {}

	for (const record of records) {
		const bucket = record.answeredAt ?? "none"

		tiers[bucket] = (tiers[bucket] ?? 0) + 1
	}

	// country-branch: Belgium panel checks whether resolved countryCode equals BE.
	const countryCodeBE = records.filter((r) => r.countryCode === "BE").length

	return {
		summary: {
			arm: arm.name,
			locale: arm.locale,
			geocodeOpts: arm.defaultCountry ? { defaultCountry: arm.defaultCountry } : {},
			n: records.length,
			resolved: records.filter((r) => typeof r.lat === "number").length,
			inBelgium: records.filter((r) => r.inBelgium).length,
			countryCodeBE,
			localityParsed: records.filter((r) => r.localityParsed).length,
			localityNameMatched: records.filter((r) => r.localityNameMatched).length,
			localityResolved: records.filter((r) => r.localityResolved).length,
			weights: await weightsStamp(arm.locale),
			tiers,
			pairsDeclared: pairs.length,
			pairsComparable: pairs.filter((p) => p.comparable).length,
			pairsAgreeing: pairs.filter((p) => p.comparable && p.km !== null && p.km <= PAIR_AGREEMENT_KM).length,
			worstPairKm: pairs.some((p) => p.comparable && p.km !== null)
				? Math.max(...pairs.filter((p) => p.comparable && p.km !== null).map((p) => p.km!))
				: null,
		},
		pairs,
		records,
	}
}

const panel = await readLocalJSONFile<BelgiumPanel>(flags.panel)
const startedAt = Date.now()
const results: Record<string, Awaited<ReturnType<typeof runArm>>> = {}

for (const arm of ARMS) {
	results[arm.name] = await runArm(arm, panel)
}

const report = {
	harness: "packages/mailwoman/tools/dev-tools/benchmark/be-panel.run.ts",
	ranAt: new Date().toISOString(),
	elapsedMs: Date.now() - startedAt,
	panel: { rows: panel.rows.length, bbox: panel.bbox },
	versions: await versionStamp(),
	config: {
		gazetteer: "candidate.db",
		nationalTier: "none — no Belgian rooftop register ships",
		pairAgreementKm: PAIR_AGREEMENT_KM,
	},
	arms: Object.fromEntries(Object.entries(results).map(([name, arm]) => [name, arm.summary])),
	pairs: Object.fromEntries(Object.entries(results).map(([name, arm]) => [name, arm.pairs])),
	records: Object.fromEntries(Object.entries(results).map(([name, arm]) => [name, arm.records])),
}

await writeLocalTextFile(prettyJSON(report), flags.out)

for (const [name, summary] of Object.entries(report.arms)) {
	console.log(
		`${name.padEnd(15)} n=${summary.n} resolved=${summary.resolved} inBelgium=${summary.inBelgium} ` +
			`cc=BE:${summary.countryCodeBE} locality parsed=${summary.localityParsed} resolved=${summary.localityResolved} ` +
			`pairs agreeing=${summary.pairsAgreeing} comparable=${summary.pairsComparable} declared=${summary.pairsDeclared} ` +
			`worstPair=${summary.worstPairKm}km`
	)
	console.log(`${" ".repeat(15)} tiers ${stringifyJSON(summary.tiers)}`)
}

console.log(`wrote ${resolvePath(flags.out)}`)
