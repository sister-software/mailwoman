// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer inspect mermaid <localRepoDir> <placetype>` renders a Mermaid
 *   flowchart of the WOF placetype hierarchy rooted at the given placetype.
 *
 *   It reads `<localRepoDir>/whosonfirst/whosonfirst-placetypes`, the clone that
 *   `mailwoman gazetteer inspect sync` produces.
 */

import { Spinner } from "@inkjs/ui"
import type { InterpolateColorCallback, PlacetypeRole } from "@mailwoman/gazetteer"
import { PlacetypeRoles } from "@mailwoman/gazetteer/whosonfirst/placetypes/definition"
import { writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import { availableParallelism } from "@mailwoman/platform-node/utils/system"
import { Box, Text } from "ink"
import { PathBuilder } from "path-ts"

import { type CommandSpec, CommandTaskResult, type CommandComponent, parseRoles, useCommandTask } from "#cli-kit"

const BATCH_SIZE = availableParallelism()

/**
 * Categorical scales (`scheme*`) are deliberately excluded because they're `string[]`s
 * rather than `(t) => string`.
 */
async function loadD3Interpolators(): Promise<Record<string, InterpolateColorCallback>> {
	const d3Chromatic = await import("d3-scale-chromatic")
	const out: Record<string, InterpolateColorCallback> = {}

	for (const [key, value] of Object.entries(d3Chromatic)) {
		if (!key.startsWith("interpolate") || typeof value !== "function") continue
		out[key.slice("interpolate".length).toLowerCase()] = value as InterpolateColorCallback
	}

	return out
}

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "mermaid",
	description: "Generate a Mermaid placetype hierarchy",
	positionals: [
		{ name: "localRepoDirectory", required: true, description: "Local whosonfirst-placetypes clone" },
		{ name: "placetype", required: true, description: "Placetype to use as the hierarchy root" },
	],
	options: {
		roles: { type: "string", description: `Comma-separated role filter: ${PlacetypeRoles.join(", ")}` },
		out: {
			type: "string",
			description: "Path to write the Mermaid markup to. Defaults to stdout.",
			deprecatedName: "output",
		},
		interpolator: {
			type: "string",
			description: "d3-scale-chromatic sequential interpolator, such as viridis or turbo",
		},
	},
} as const satisfies CommandSpec

async function resolveInterpolator(raw: string | null | undefined): Promise<InterpolateColorCallback | null> {
	if (!raw) return null

	const interpolators = await loadD3Interpolators()
	const fn = interpolators[raw.toLowerCase()]

	if (!fn) {
		throw new CommandError(
			`Unknown interpolator '${raw}'. Available: ${Object.keys(interpolators).toSorted().join(", ")}.`
		)
	}

	return fn
}

const WOFMermaid: CommandComponent<typeof spec, [string, string]> = ({ args, options }) => {
	const placetypeName = args[1]

	const state = useCommandTask(async () => {
		const { generateMermaidMarkup, Placetype } = await import("@mailwoman/gazetteer")

		if (!args[0]) {
			throw new CommandError("Missing required positional argument: <localRepoDirectory>")
		}

		const localRepoDirectory = PathBuilder.from(args[0])

		if (!placetypeName) {
			throw new CommandError("Missing required positional argument: <placetype>")
		}

		const roles: PlacetypeRole[] | null = parseRoles(options.roles)
		const interpolator: InterpolateColorCallback | null = await resolveInterpolator(options.interpolator)

		await Placetype.prepare({ batchSize: BATCH_SIZE, localRepoDirectory })

		const placetype = Placetype.find(placetypeName)

		if (!placetype) {
			throw new CommandError(
				`No placetype named '${placetypeName}' found. Ensure '${localRepoDirectory.toString()}' contains a whosonfirst-placetypes clone (run \`mailwoman gazetteer inspect sync\` first).`
			)
		}

		const chart = generateMermaidMarkup(placetype, {
			roles: roles ?? undefined,
			edgeInterpolator: interpolator ?? undefined,
		})

		if (options.out) {
			await writeLocalFile(chart + "\n", options.out)
		} else {
			// Write Mermaid directly to stdout so Ink's <Text> renderer doesn't word-wrap
			// long classDef / linkStyle lines.
			// Mermaid cannot parse wrapped definitions.
			process.stdout.write(chart + "\n")
		}

		return chart
	})

	if (state.status !== "done") return <CommandTaskResult state={state} running={<Spinner />} />

	if (options.out) {
		return (
			<Box flexDirection="column">
				<Text>
					Wrote Mermaid markup for placetype <Text bold>{placetypeName!}</Text> to <Text bold>{options.out}</Text>.
				</Text>
			</Box>
		)
	}

	return null
}

export default WOFMermaid
