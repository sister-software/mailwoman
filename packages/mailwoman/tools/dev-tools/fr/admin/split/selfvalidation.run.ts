// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The pre-GPU eval for the international admin-split retrain.
 *
 *   Before spending an A100, falsify the premise: does splitting the département out of
 *   the locality move the resolved coordinate, anchor-on, through the production resolver?
 *   Or does FTS land the same commune either way, the silent-wash risk of a
 *   label change the resolver ignores?
 *
 *   For each sampled FR commune (truth = its own WOF centroid) we resolve
 *   three parse states through the same resolver the geocoder ships
 *   (`createWOFResolver` over `admin-global-priority.db`, `defaultCountry: FR`):
 *
 *   - `dropped` {locality:[commune]}: the model's "région → null" failure
 *   - `merged` {locality:[commune + " " + dept]}: the "canberra ACT" fuse failure
 *   - `split` {locality:[commune], region:[dept]}: the corrected parse and measure
 *     the great-circle error to the commune's true centroid.
 *
 *   The premise is real iff `split`'s mean error is materially below `dropped`/`merged`, concentrated
 *   on collision communes (a name in >1 département), where the région is the only disambiguator.
 *   Unique communes are the control (the resolver should find them with or without the région).
 *
 *   Eval: ≥5% mean collision-stratum reduction (`split` vs `dropped`),
 *   else the premise is false and no retrain can fix it.
 *
 *   Run (compiled CLI): node packages/mailwoman/tools/dev-tools/fr/admin/split/selfvalidation.run.ts\
 *   --db $MAILWOMAN_DATA_ROOT/db/wof/admin-global-priority.db --n 200 --out /tmp/fr-split.md
 */

import type { ClassificationRecord } from "@mailwoman/core"
import { writeLocalFile } from "@mailwoman/core/fs/writers"
import { percentile } from "@mailwoman/core/math/stats"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { allRows, mean } from "@mailwoman/core/utils"
import { createWOFResolver } from "@mailwoman/resolver"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { haversine } from "@mailwoman/spatial/geometries/point/distance"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath } from "path-ts"

import { conventionCandidateDBPath } from "#engine/resolver-backend"
import { collectResolved, finestTreeHit } from "#tools/eval-harness/oa/resolver/tree-hits"
import { v0RecordToTree } from "#tools/eval-harness/parity/v0-tree-adapter"
/**
 * Percentage-point collision reduction the split must deliver to be judged effective.
 */
const MIN_COLLISION_REDUCTION = 5

const { values: rawValues } = parseArguments({
	options: {
		"candidate-db": { type: "string" },
		db: { type: "string" },
		n: { type: "string" },
		out: { type: "string" },
	},
	allowPositionals: true,
})

// Typed view: strict:false loosens TS inference, but declared options always parse to their schema type.
const values = rawValues as { "candidate-db"?: string; db?: string; n?: string; out?: string }

const DB = resolvePath(values["db"] || wofDatabasePath("admin-global-priority.db"))
const CANDIDATE_DB = resolvePath(values["candidate-db"] || conventionCandidateDBPath())
/**
 * Per stratum.
 */
const N = Number(values["n"] || "200")

using db = new DatabaseClient<WOFDatabase>(DB, { readOnly: true })

interface Commune {
	id: number
	commune: string
	dept: string
	lat: number
	lon: number
	collisionCount: number
}

// Communes with their département (placetype 'region' in WOF-FR) + the number of distinct
// départements that share the same commune name (the collision degree, the disambiguation pressure).
const rows = allRows<Commune>(
	db.prepare(
		`WITH fr_comm AS (
       SELECT l.id, l.name AS commune, l.latitude AS lat, l.longitude AS lon, r.name AS dept
       FROM spr l
       JOIN ancestors a ON a.id = l.id AND a.ancestor_placetype = 'region'
       JOIN spr r ON r.id = a.ancestor_id
       WHERE l.country = 'FR' AND l.placetype = 'locality' AND l.is_current = 1
         AND l.latitude != 0 AND l.name != '' AND r.name != ''
     ),
     coll AS (SELECT commune, COUNT(DISTINCT dept) c FROM fr_comm GROUP BY commune)
     SELECT f.id, f.commune, f.dept, f.lat, f.lon, coll.c AS collisionCount
     FROM fr_comm f JOIN coll ON coll.commune = f.commune`
	)
)

// Deterministic shuffle (no Math.random in this env), ordered by id hash.
const shuffled = [...rows].toSorted((a, b) => ((a.id * 2_654_435_761) % 1e9) - ((b.id * 2_654_435_761) % 1e9))
const collision = shuffled.filter((r) => r.collisionCount > 1).slice(0, N)
const unique = shuffled.filter((r) => r.collisionCount === 1).slice(0, N)

const { WOFCandidateTableLookup } = await import("@mailwoman/resolver-wof-sqlite")
using backend = new WOFCandidateTableLookup({ databasePath: CANDIDATE_DB })
const resolver = createWOFResolver(backend)
const resolveOpts = { defaultCountry: { country: "FR", source: "caller" as const } }

/**
 * Unresolved penalty = the coordinate the geocoder falls back to when the place
 * isn't found: the country centroid.
 *
 * Makes the three states comparable on one error metric (resolved point if found, else country-centroid)
 * instead of averaging over different resolved subsets.
 */
const FR_CENTROID = { lat: 46.6, lon: 2.5 }

type State = "dropped" | "merged" | "split"

async function resolveState(c: Commune, state: State): Promise<{ km: number; resolved: boolean }> {
	let raw: string
	let record: ClassificationRecord

	if (state === "dropped") {
		raw = c.commune
		record = { locality: [c.commune] } as ClassificationRecord
	} else if (state === "merged") {
		raw = `${c.commune} ${c.dept}`
		record = { locality: [`${c.commune} ${c.dept}`] } as ClassificationRecord
	} else {
		raw = `${c.commune}, ${c.dept}`
		record = { locality: [c.commune], region: [c.dept] } as ClassificationRecord
	}

	const { tree } = v0RecordToTree(raw, record)
	const decorated = await resolver.resolveTree(tree, resolveOpts)
	const best = finestTreeHit(collectResolved(decorated))

	return best
		? { km: haversine(best.lat, best.lon, c.lat, c.lon), resolved: true }
		: { km: haversine(FR_CENTROID.lat, FR_CENTROID.lon, c.lat, c.lon), resolved: false }
}

interface StratumAgg {
	dropped: number[]
	merged: number[]
	split: number[]
	res: { dropped: number; merged: number; split: number }
	splitBeatsDroppedBy2km: number
	n: number
}

async function runStratum(label: string, sample: Commune[]): Promise<StratumAgg> {
	const agg: StratumAgg = {
		dropped: [],
		merged: [],
		split: [],
		res: { dropped: 0, merged: 0, split: 0 },
		splitBeatsDroppedBy2km: 0,
		n: 0,
	}

	for (const c of sample) {
		const [d, m, s] = await Promise.all([
			resolveState(c, "dropped"),
			resolveState(c, "merged"),
			resolveState(c, "split"),
		])

		agg.n++
		agg.dropped.push(d.km)
		agg.merged.push(m.km)
		agg.split.push(s.km)

		if (d.resolved) {
			agg.res.dropped++
		}

		if (m.resolved) {
			agg.res.merged++
		}

		if (s.resolved) {
			agg.res.split++
		}

		if (d.km - s.km > 2) {
			agg.splitBeatsDroppedBy2km++
		}
	}

	console.error(`  ${label}: n=${agg.n} resolve-rate(d/m/s)=${agg.res.dropped}/${agg.res.merged}/${agg.res.split}`)

	return agg
}

console.error(`[fr-split] collision=${collision.length} unique=${unique.length} (from ${rows.length} FR communes)`)

const collAgg = await runStratum("collision", collision)
const uniqAgg = await runStratum("unique", unique)

const row = (label: string, a: StratumAgg): string => {
	const dM = mean(a.dropped) ?? Number.NaN
	const mM = mean(a.merged) ?? Number.NaN
	const sM = mean(a.split) ?? Number.NaN

	const reduction = dM > 0 ? (100 * (dM - sM)) / dM : 0
	const rr = (k: number): string => `${((100 * k) / a.n).toFixed(0)}%`

	return [
		`### ${label} (n=${a.n}) — error in km, unresolved penalized to FR centroid`,
		"",
		"| state | mean km | p50 | p90 | resolve-rate |",
		"| --- | --: | --: | --: | --: |",
		`| dropped (région→null) | ${dM.toFixed(1)} | ${(percentile(a.dropped, 50) ?? Number.NaN).toFixed(1)} | ${(percentile(a.dropped, 90) ?? Number.NaN).toFixed(1)} | ${rr(a.res.dropped)} |`,
		`| merged (loc=commune+dept) | ${mM.toFixed(1)} | ${(percentile(a.merged, 50) ?? Number.NaN).toFixed(1)} | ${(percentile(a.merged, 90) ?? Number.NaN).toFixed(1)} | ${rr(a.res.merged)} |`,
		`| **split (corrected)** | **${sM.toFixed(1)}** | ${(percentile(a.split, 50) ?? Number.NaN).toFixed(1)} | ${(percentile(a.split, 90) ?? Number.NaN).toFixed(1)} | ${rr(a.res.split)} |`,
		"",
		`**SPLIT vs DROPPED mean reduction: ${reduction.toFixed(1)}%** · split beats dropped by >2km on ${a.splitBeatsDroppedBy2km}/${a.n} rows`,
		"",
	].join("\n")
}

const collDroppedMean = mean(collAgg.dropped) ?? Number.NaN
const collSplitMean = mean(collAgg.split) ?? Number.NaN
const collReduction = collDroppedMean > 0 ? (100 * (collDroppedMean - collSplitMean)) / collDroppedMean : 0

const verdict =
	collReduction >= MIN_COLLISION_REDUCTION
		? `✅ PREMISE REAL — collision SPLIT-vs-DROPPED reduction ${collReduction.toFixed(1)}% ≥ 5%. The resolver uses the région tag. Retrain premise holds.`
		: `❌ PREMISE FALSE — collision reduction ${collReduction.toFixed(1)}% < 5%. The resolver lands the same place without the région. STOP — no retrain fixes this.`

const out = [
	"# FR admin-split self-validation (pre-GPU eval, 2026-06-19)",
	"",
	"Does splitting the département out of the locality move the resolved coordinate, anchor-ON, through the production resolver? Tested on FR communes (truth = WOF centroid), collision (name in >1 département) vs unique control.",
	"",
	row("Collision communes — where the région disambiguates", collAgg),
	row("Unique communes — control", uniqAgg),
	"## Verdict",
	"",
	verdict,
	"",
].join("\n")

const outPath = values["out"] || ""

if (outPath) {
	await writeLocalFile(out, outPath)

	console.error(`[fr-split] wrote ${outPath}`)
}

console.log(out)
