// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer census` — build the PCN1 placetype census from the shipped WOF
 *   admin DB: count each locality-class parent's children through the projection table.
 *
 *   It folds parent surfaces with the same `normalizeFSTToken` the PIX1 pair index uses,
 *   so a consumer folds once and probes both artifacts.
 *
 *   Fold collisions sum: two distinct raw parents that fold together are one
 *   census node whose counts are the union of both.
 *   The serializer refuses duplicate parents and makes a merge bug throw
 *   instead of producing a silently halved count.
 *
 *   `--delta` is deliberately optional and unset by default, unlike the pair index's
 *   required one: the census ships as data, a loader and an offline probe.
 *   It has no decode wiring.
 *   An unmeasured delta would bias a shipped artifact.
 */

import type { ComponentTag } from "@mailwoman/codex/component"
import { allKeyed } from "@mailwoman/core/async/promises"
import type { PlacetypeCensusHeader, PlacetypeCensusNode } from "@mailwoman/neural/placetype"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { PathBuilder } from "path-ts"

import {
	type CommandSpec,
	CommandSummaryLines,
	CommandTaskResult,
	type CommandComponent,
	useCommandTask,
} from "#cli-kit"

/**
 * Known parents probed after write, per country.
 *
 * A probe of another country's names against a freshly built census prints
 * reassuring-looking misses that verify no name.
 */
const PROBE_PARENTS_BY_COUNTRY: Readonly<Record<string, readonly string[]>> = {
	gb: ["London", "Manchester", "Birmingham"],
	us: ["New York", "Chicago", "Springfield"],
}

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "census",
	description: "Build a placetype census",
	options: {
		out: { type: "string", default: "docs/static/mailwoman", description: "Output directory" },
		country: { type: "string", default: "gb", description: "ISO country code" },
		source: { type: "string", description: "WOF admin DB" },
		delta: { type: "number", description: "Optional soft-prior magnitude" },
	},
} as const satisfies CommandSpec

const GazetteerCensus: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			paths: { wofDatabasePath },
			hash: { md5File },
			fstPrior: { normalizeFSTToken },
			placetype: { PlacetypeCensusLookup, serializePlacetypeCensus },
			placetypeCensus: { buildPlacetypeCensus, toBaseRates },
		} = await allKeyed({
			paths: import("@mailwoman/resolver-wof-sqlite/paths"),
			hash: import("@mailwoman/platform-node/crypto/hash"),
			fstPrior: import("@mailwoman/neural/prior/fst"),
			placetype: import("@mailwoman/neural/placetype"),
			placetypeCensus: import("@mailwoman/gazetteer/tools/pipeline/granularity/placetype-census"),
		})

		const country = options.country.toLowerCase()
		const sourcePath = options.source ?? wofDatabasePath("admin-global-priority.db")

		if (!(await pathExists(sourcePath))) {
			throw new Error(`census: source WOF admin DB not found: ${sourcePath}`)
		}

		const built = buildPlacetypeCensus(sourcePath, country.toUpperCase())

		if (built.unmappedPlacetypes.length) {
			throw new Error(
				`census: source carries placetypes absent from PLACETYPE_PROJECTION: ${built.unmappedPlacetypes.join(", ")} — ` +
					`extend the projection table (and plan/reference/placetype-evidence.mdx) before building.`
			)
		}

		const folded = new Map<string, PlacetypeCensusNode>()
		let collisions = 0

		for (const node of built.nodes) {
			const parent = normalizeFSTToken(node.parent)

			if (!parent) continue

			const existing = folded.get(parent)

			if (!existing) {
				folded.set(parent, { parent, counts: { ...node.counts }, total: node.total })

				continue
			}

			collisions++

			for (const [tag, n] of Object.entries(node.counts) as Array<[ComponentTag, number]>) {
				existing.counts[tag] = (existing.counts[tag] ?? 0) + n
			}

			existing.total += node.total
		}

		const nodes = [...folded.values()]
		const baseRates = toBaseRates(built.countryTotals)
		const sourceMD5 = await md5File(sourcePath)

		const header: PlacetypeCensusHeader = {
			country,
			schemaVersion: 1,
			foldVersion: 1,
			sourceMD5s: [sourceMD5],
			buildDate: new Date().toISOString(),
			baseRates,
			...(options.delta ? { delta: options.delta } : {}),
		}

		const bytes = serializePlacetypeCensus(header, nodes)
		const outPath = PathBuilder.from(options.out)(`placetype-census-${country}.bin`)

		await writeLocalFile(bytes, outPath)

		// Self-verifying readback over the bytes this run wrote rather than the in-memory nodes.
		const resolver = new PlacetypeCensusLookup(bytes)
		const probeParents = PROBE_PARENTS_BY_COUNTRY[country]

		if (!probeParents) {
			throw new Error(
				`census: no self-check probe parents registered for country "${country}" — add an entry to ` +
					`PROBE_PARENTS_BY_COUNTRY (probing another country's names verifies nothing).`
			)
		}

		const probeLines = probeParents.map((raw) => {
			const parent = normalizeFSTToken(raw)
			const node = resolver.probe(parent)

			if (!node) return `PROBE MISS: fold("${raw}") → "${parent}" → (no node)`

			const depLoc = node.counts.dependent_locality ?? 0
			const share = resolver.share(parent, "dependent_locality")
			const lift = resolver.lift(parent, "dependent_locality")

			return (
				`PROBE OK: "${parent}" → ${node.total.toLocaleString()} children, ` +
				`${depLoc.toLocaleString()} dependent_locality (share ${(share * 100).toFixed(1)}%, lift ${lift.toFixed(1)}×)`
			)
		})

		const baseRateLines = (Object.entries(baseRates) as Array<[ComponentTag, number]>)
			.toSorted((a, b) => b[1] - a[1])
			.map(([tag, rate]) => `  ${tag}: ${(rate * 100).toFixed(2)}%`)

		return [
			`placetype-census-${country}.bin → ${outPath} (${bytes.length.toLocaleString()} bytes)`,
			`header: ${options.delta ? `delta=${options.delta}` : "(no delta — un-wired census)"}`,
			`nodes: ${nodes.length.toLocaleString()} (${built.nodes.length.toLocaleString()} pre-fold, ${collisions.toLocaleString()} fold collisions merged)`,
			`child links counted: ${built.links.toLocaleString()}`,
			"country base rates:",
			...baseRateLines,
			...probeLines,
		]
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return <CommandSummaryLines lines={state.result} />
	}

	return null
}

export default GazetteerCensus
