// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Applies mergers of administrative units to a `mailwoman` Who's On First fork: a unit
 *   formed from whole predecessor units of the same tier, such as a municipality made of three
 *   former municipalities.
 *
 *   The specification lists each merged unit's record and the records of its predecessors. For
 *   each unit the tool does three things:
 *
 *   - The unit's record takes the union of the predecessor boundaries the fork already holds,
 *     and lists the predecessors in `wof:supersedes`.
 *   - Each predecessor is marked ceased and not current, superseded by the unit.
 *   - Each record below a predecessor states the unit where it stated the predecessor.
 *
 *   A unit whose record already lists every predecessor is skipped, so a second run changes zero
 *   files.
 */

import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { patchWOFRecordText } from "#tools/pipeline/wof/record"
import {
	concordancesOf,
	hierarchyOf,
	streamForkRecords,
	unionGeometries,
	type LoadedRecord,
} from "#tools/pipeline/wof/region-reform"
import { wofGeometryHash } from "#tools/pipeline/wof/slim"
import { wofRepoName } from "#whosonfirst/extract-repo"

/**
 * One merged unit.
 */
export interface MergedUnit {
	/**
	 * The WOF id of the unit's record.
	 * The fork already holds it.
	 */
	id: number
	wikidata: string
	/**
	 * The EDTF date the unit was formed and its predecessors ceased.
	 */
	formed: string
	/**
	 * The WOF ids of the predecessor records, each a whole unit of the same placetype.
	 */
	predecessors: readonly number[]
}

/**
 * The mergers of one country at one placetype.
 */
export interface UnitMergerSpec {
	country: string
	placetype: string
	/**
	 * Where the predecessor lists and the dates were read.
	 */
	source: { citation: string; url?: string }
	units: readonly MergedUnit[]
}

/**
 * Options for {@link applyUnitMergers}.
 */
export interface UnitMergerOptions {
	spec: UnitMergerSpec
	reposRoot: PathBuilderLike
	dryRun?: boolean
	lastModified: number
}

/**
 * What {@link applyUnitMergers} did, or would do under `dryRun`.
 */
export interface UnitMergerResult {
	repoDir: string
	merged: Array<{ id: number; name: string; predecessors: string[] }>
	/**
	 * Units whose record already lists every predecessor.
	 */
	alreadyMerged: number
	/**
	 * Records below a predecessor that now state the unit.
	 */
	moved: number
}

/**
 * Applies `options.spec` to its country's admin fork.
 *
 * @throws When a unit or a predecessor has no record, or a predecessor is listed under two units.
 */
export async function applyUnitMergers(options: UnitMergerOptions): Promise<UnitMergerResult> {
	const { spec } = options
	const repoDir = PathBuilder.from(options.reposRoot)(wofRepoName("admin", spec.country))
	const tierKey = `${spec.placetype}_id`
	const unitOfPredecessor = new Map<number, MergedUnit>()

	for (const unit of spec.units) {
		for (const predecessor of unit.predecessors) {
			if (unitOfPredecessor.has(predecessor)) {
				throw new Error(`unit merger ${spec.country}: predecessor ${predecessor} is listed under two units`)
			}

			unitOfPredecessor.set(predecessor, unit)
		}
	}

	const listed = new Set([...spec.units.map((unit) => unit.id), ...unitOfPredecessor.keys()])
	const records = new Map<number, LoadedRecord>()
	const below: LoadedRecord[] = []

	// The fork is read one record at a time.
	// A listed record is kept, and so is each record that states a predecessor in its hierarchy.
	for await (const record of streamForkRecords(repoDir)) {
		if (listed.has(record.feature.id)) {
			records.set(record.feature.id, record)
		} else if (hierarchyOf(record).some((branch) => unitOfPredecessor.has(branch[tierKey] ?? -1))) {
			below.push(record)
		}
	}

	const required = (id: number, role: string): LoadedRecord => {
		const record = records.get(id)

		if (!record) throw new Error(`unit merger ${spec.country}: the fork holds no record ${id}, a ${role}`)

		return record
	}

	const result: UnitMergerResult = { repoDir: repoDir.toString(), merged: [], alreadyMerged: 0, moved: 0 }
	const pending: MergedUnit[] = []

	for (const unit of spec.units) {
		const held = required(unit.id, "merged unit").feature.properties["wof:supersedes"]
		const supersedes = Array.isArray(held) ? (held as number[]) : []

		if (unit.predecessors.every((predecessor) => supersedes.includes(predecessor))) {
			result.alreadyMerged++
		} else {
			pending.push(unit)
		}
	}

	const unions = await unionGeometries(
		new Map(
			pending.map((unit) => [String(unit.id), unit.predecessors.map((id) => required(id, "predecessor"))] as const)
		)
	)

	const writes = new Map<string, string>()
	const mergedNow = new Set(pending.flatMap((unit) => unit.predecessors))

	for (const unit of pending) {
		const record = required(unit.id, "merged unit")
		const predecessors = unit.predecessors.map((id) => required(id, "predecessor"))
		const union = unions.get(String(unit.id))

		if (!union) throw new Error(`unit merger ${spec.country}: no union for unit ${unit.id}`)

		const names = predecessors.map((member) => `${member.feature.properties["wof:name"]} (${member.feature.id})`)

		const total = (key: string) =>
			predecessors.reduce((all, member) => all + Number(member.feature.properties[key] ?? 0), 0)

		const sources = record.feature.properties["mailwoman:sources"]

		writes.set(
			record.path,
			patchWOFRecordText(
				record.text,
				{
					"edtf:inception": unit.formed,
					"geom:area": Number(total("geom:area").toFixed(6)),
					"geom:area_square_m": total("geom:area_square_m"),
					"geom:bbox": union.bbox.join(","),
					"geom:latitude": union.centroid[1],
					"geom:longitude": union.centroid[0],
					"mailwoman:sources": [
						...(Array.isArray(sources) ? sources : []).filter(
							(source: { property?: string }) => source.property !== "geometry"
						),
						{
							property: "geometry",
							citation: `The union of the Who's On First ${spec.placetype} records ${names.join(", ")}, which this unit was formed from. ${spec.source.citation}`,
							...(spec.source.url ? { url: spec.source.url } : {}),
						},
					],
					"src:geom": "whosonfirst",
					"wof:concordances": { ...concordancesOf(record), "wd:id": unit.wikidata },
					"wof:geomhash": wofGeometryHash(union.geometry),
					"wof:lastmodified": options.lastModified,
					"wof:supersedes": [...unit.predecessors].toSorted((a, b) => a - b),
				},
				union
			)
		)

		for (const predecessor of predecessors) {
			const supersededBy = predecessor.feature.properties["wof:superseded_by"]

			writes.set(
				predecessor.path,
				patchWOFRecordText(predecessor.text, {
					"edtf:cessation": unit.formed,
					"mz:is_current": 0,
					"wof:lastmodified": options.lastModified,
					"wof:superseded_by": [...new Set([...(Array.isArray(supersededBy) ? supersededBy : []), unit.id])].toSorted(
						(a, b) => a - b
					),
				})
			)
		}

		result.merged.push({ id: unit.id, name: String(record.feature.properties["wof:name"]), predecessors: names })
	}

	for (const record of below) {
		const hierarchy = hierarchyOf(record)

		if (!hierarchy.some((branch) => mergedNow.has(branch[tierKey] ?? -1))) continue

		const swap = (id: number): number => (mergedNow.has(id) ? unitOfPredecessor.get(id)!.id : id)
		const parentID = Number(record.feature.properties["wof:parent_id"])
		const belongsTo = record.feature.properties["wof:belongsto"]

		writes.set(
			record.path,
			patchWOFRecordText(record.text, {
				"wof:belongsto": [...new Set((Array.isArray(belongsTo) ? (belongsTo as number[]) : []).map(swap))].toSorted(
					(a, b) => a - b
				),
				"wof:hierarchy": hierarchy.map((branch) => ({ ...branch, [tierKey]: swap(branch[tierKey] ?? -1) })),
				"wof:lastmodified": options.lastModified,
				"wof:parent_id": swap(parentID),
			})
		)

		result.moved++
	}

	if (!options.dryRun) {
		for (const [path, text] of writes) {
			await writeLocalTextFile(text, path)
		}
	}

	return result
}
