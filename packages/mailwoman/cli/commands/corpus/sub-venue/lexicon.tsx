// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman corpus sub-venue-lexicon` regenerates the sub-venue designator
 *   lexicon from the fetched sources.
 *
 *   The output is deterministic, so the same inputs produce byte-identical output.
 *   Run `oxfmt` over the result before committing.
 *
 *   ```sh
 *   mailwoman corpus fetch wikidata-subvenue --out-root $MAILWOMAN_DATA_ROOT/sub-venue/sources
 *   mailwoman corpus sub-venue-lexicon \
 *     --wikidata-dir $MAILWOMAN_DATA_ROOT/sub-venue/sources/wikidata-subvenue \
 *     --extracts     "GB=$MAILWOMAN_DATA_ROOT/sub-venue/extracts/great-britain.jsonl,DE=…/germany.jsonl" \
 *     --overture-db  $MAILWOMAN_DATA_ROOT/db/poi/poi.db \
 *     --out          corpus/data/sub-venue-lexicon.json
 *   ```
 *
 *   `--extracts` takes `region=path` pairs because the region is the axis every
 *   curation decision is taken on and no extract filename identifies it reliably
 *   (`ile-de-france` is FR, `great-britain` is GB).
 *   A bare path is accepted and lands region `""`, which means the surfaces
 *   it produces can never be promoted.
 *   That's the correct failure rather than a convenience.
 */

import { allKeyed } from "@mailwoman/core/async/promises"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { Text } from "ink"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "sub-venue-lexicon",
	description: "Regenerate the sub-venue designator lexicon.",
	options: {
		"wikidata-dir": { type: "string", description: "Wikidata fetch output" },
		extracts: { type: "string", description: "Comma-separated REGION=path extract pairs" },
		"overture-db": { type: "string", description: "Path to poi.db" },
		out: { type: "string", default: "packages/corpus/data/sub-venue-lexicon.json", description: "Destination" },
	},
} as const satisfies CommandSpec

/**
 * Split `GB=/a.jsonl,DE=/b.jsonl` into extract inputs.
 *
 * A bare path keeps region `""`.
 */
function parseExtracts(extractSpec: string | null | undefined): Array<{ path: string; region: string }> {
	if (!extractSpec) return []

	return extractDelimited(extractSpec).map((entry) => {
		const split = entry.indexOf("=")

		return split === -1
			? { path: entry, region: "" }
			: { region: entry.slice(0, split).trim(), path: entry.slice(split + 1).trim() }
	})
}

const CorpusSubVenueLexicon: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const {
			lexicon: { generateSubVenueLexicon },
			overtureSubvenue: { readOvertureLayerVintage, readOvertureSubVenues },
		} = await allKeyed({
			lexicon: import("@mailwoman/corpus/tools/sub-venue/lexicon"),
			overtureSubvenue: import("@mailwoman/corpus/tools/overture-subvenue"),
		})

		const overtureRows = options.overtureDB ? await readOvertureSubVenues({ databasePath: options.overtureDB }) : null

		return generateSubVenueLexicon({
			wikidataDir: options.wikidataDir,
			extracts: parseExtracts(options.extracts),
			overtureRows,
			overtureVintage: options.overtureDB ? await readOvertureLayerVintage(options.overtureDB) : null,
			outPath: options.out,
		})
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		const { designators, modifiers, surfaces, identifierShapes, promotions } = state.result

		return (
			<Text color="green">
				{options.out}: {designators.length} designators, {modifiers.length} modifiers, {surfaces.length} surfaces (
				{surfaces.filter((surface) => surface.curated).length} curated), {identifierShapes.length} identifier shapes,{" "}
				{promotions.length} curation decisions
			</Text>
		)
	}

	return null
}

export default CorpusSubVenueLexicon
