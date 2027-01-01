// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer inspect placetype-stats [--country XX] [--db <path>] [--json]` — tally WOF
 *   placetype statistics + hierarchy relationships from the unified admin DB (`spr` + `ancestors`).
 *
 *   Motivation (the `dependent_locality` dead-tag investigation): the trained model
 *   struggles with rare sub-locality tags because they have little WOF grounding.
 *   We underuse WOF's statistical counts
 *   + parent/ancestor relationship chains.
 *     This surfaces, per placetype: the global row count, the
 *   distribution of its parent placetype (how the type relates upward)
 *   and its modal ancestor-placetype chain.
 *   Read-only.
 *
 *   The `--json` payload is shaped to feed an "effective placetype" soft-prior later.
 */

import { isAlpha2CodeShape } from "@mailwoman/codex/country"
import { allKeyed } from "@mailwoman/core/async/promises"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { allRows } from "@mailwoman/platform-node/utils/sqlite-rows"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { prettyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { Box, Text } from "ink"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Row count below which a trained placetype is flagged as thin relative to its peers.
 */
const UNDERTRAINED_PLACETYPE_COUNT = 200_000

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "placetype-stats",
	description: "Report WOF placetype statistics",
	options: {
		db: { type: "string", description: "WOF admin DB" },
		country: {
			type: "string",
			validate: isAlpha2CodeShape,
			description: "ISO 3166-1 alpha-2 filter",
		},
		json: { type: "boolean", description: "Emit raw JSON" },
	},
} as const satisfies CommandSpec

interface PlacetypeStat {
	placetype: string
	count: number
	/**
	 * How this placetype relates upward: its parent placetype distribution, as fractions summing to ~1.
	 */
	parents: Array<{ placetype: string; fraction: number }>
	/**
	 * The modal ancestor-placetype chain (most common ancestor placetypes, ordered by frequency).
	 */
	ancestors: Array<{ placetype: string; fraction: number }>
	/**
	 * True iff this WOF placetype maps to a trained `ComponentTag` (via core/types/mapping).
	 * The ones the model must emit.
	 */
	trained: boolean
}

/**
 * WOF placetype -> mailwoman ComponentTag (mirrors core/types/mapping.ts. Only the admin-hierarchy ones).
 */
const PLACETYPE_TO_TAG: Record<string, string> = {
	country: "country",
	region: "region",
	locality: "locality",
	dependency: "dependent_locality",
	borough: "dependent_locality",
	macrohood: "dependent_locality",
	neighbourhood: "dependent_locality",
	county: "subregion",
	localadmin: "subregion",
}

const GazetteerPlacetypeStats: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			component: { COMPONENT_TAGS },
			paths: { wofDatabasePath },
		} = await allKeyed({
			component: import("@mailwoman/codex/component"),
			paths: import("@mailwoman/resolver-wof-sqlite/paths"),
		})

		const dbPath = options.db ?? wofDatabasePath("admin-global-priority.db").toString()
		const country = options.country

		let db: DatabaseClient<WOFDatabase>

		try {
			db = new DatabaseClient<WOFDatabase>(dbPath, { readOnly: true })
		} catch (error) {
			throw new CommandError(`Cannot open WOF DB ${dbPath}: ${(error as Error).message}`)
		}

		const where = country ? "AND s.country = ?" : ""
		const cWhere = country ? "AND c.country = ?" : ""
		const params = country ? [country] : []

		// 1) counts
		const counts = allRows<{ placetype: string; n: number }>(
			db.prepare(`SELECT placetype, count(*) AS n FROM spr s WHERE is_current = 1 ${where} GROUP BY placetype`),
			...params
		)

		// 2) parent-placetype distribution (child.parent_id -> parent.placetype)
		const parentRows = allRows<{ child: string; parent: string; n: number }>(
			db.prepare(
				`SELECT c.placetype AS child, p.placetype AS parent, count(*) AS n
				 FROM spr c JOIN spr p ON c.parent_id = p.id
				 WHERE c.is_current = 1 ${cWhere} GROUP BY c.placetype, p.placetype`
			),
			...params
		)

		// 3) ancestor-placetype distribution (via the ancestors chain table)
		const ancRows = allRows<{ pt: string; anc: string; n: number }>(
			db.prepare(
				`SELECT s.placetype AS pt, a.ancestor_placetype AS anc, count(*) AS n
				 FROM ancestors a JOIN spr s ON a.id = s.id
				 WHERE s.is_current = 1 ${where} GROUP BY s.placetype, a.ancestor_placetype`
			),
			...params
		)

		await db.destroy()

		const byParent = new Map<string, Array<{ placetype: string; n: number }>>()

		for (const r of parentRows) {
			const list = byParent.get(r.child) ?? []
			list.push({ placetype: r.parent, n: r.n })
			byParent.set(r.child, list)
		}

		const byAnc = new Map<string, Array<{ placetype: string; n: number }>>()

		for (const r of ancRows) {
			const list = byAnc.get(r.pt) ?? []
			list.push({ placetype: r.anc, n: r.n })
			byAnc.set(r.pt, list)
		}

		const dist = (list: Array<{ placetype: string; n: number }> | undefined) => {
			if (!list?.length) return []
			const tot = list.reduce((s, x) => s + x.n, 0) || 1

			return list
				.toSorted((a, b) => b.n - a.n)
				.slice(0, 5)
				.map((x) => ({ placetype: x.placetype, fraction: x.n / tot }))
		}

		const tags = new Set<string>(COMPONENT_TAGS as readonly string[])

		const stats: PlacetypeStat[] = counts
			.toSorted((a, b) => b.n - a.n)
			.map((c) => ({
				placetype: c.placetype,
				count: c.n,
				parents: dist(byParent.get(c.placetype)),
				ancestors: dist(byAnc.get(c.placetype)),
				trained: tags.has(PLACETYPE_TO_TAG[c.placetype] ?? ""),
			}))

		return { dbPath, country: country ?? "ALL", stats }
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (options.json) return <Text>{prettyJSON(state.result)}</Text>

	const { stats, country } = state.result
	const pct = (f: number) => `${Math.round(f * 100)}%`

	const distStr = (d: Array<{ placetype: string; fraction: number }>) =>
		d.length ? d.map((x) => `${x.placetype} ${pct(x.fraction)}`).join(", ") : "—"

	return (
		<Box flexDirection="column">
			<Text bold>
				WOF placetype stats · {country} · {stats.length} placetypes
			</Text>
			<Text dimColor>{`${"placetype".padEnd(20)} count      trained  parent-placetype distribution`}</Text>
			{stats.map((s) => (
				<Text key={s.placetype} color={s.trained ? undefined : "gray"}>
					{s.placetype.padEnd(20)} {String(s.count).padStart(9)} {s.trained ? "  ✓  " : "     "} {distStr(s.parents)}
				</Text>
			))}
			<Text> </Text>
			<Text dimColor>Ancestor chains (rare/esoteric types):</Text>
			{stats
				.filter((s) => s.count < UNDERTRAINED_PLACETYPE_COUNT && s.trained)
				.map((s) => (
					<Text key={`anc-${s.placetype}`}>
						{"  "}
						{s.placetype.padEnd(20)} ← {distStr(s.ancestors)}
					</Text>
				))}
		</Box>
	)
}

export default GazetteerPlacetypeStats
