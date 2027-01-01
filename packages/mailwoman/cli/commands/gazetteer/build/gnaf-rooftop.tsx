// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Command specification for `gazetteer build gnaf-rooftop`, which builds the Australian
 * rooftop address-point database from Geoscape G-NAF (`LicenseRef-Open-GNAF-EULA-2016`).
 *
 * The command imports the pipeline lazily so that `--help` works without the optional
 * `@mailwoman/osm` and `@mailwoman/resolver-wof-sqlite` peers.
 */
export const spec = {
	name: "gnaf-rooftop",
	description: "Build the Australian G-NAF rooftop address-point database.",
	options: {
		"standard-dir": {
			type: "string",
			description: "Extracted G-NAF Standard/ PSV directory. Default <data-root>/gnaf/may26/extracted/…/Standard",
		},
		out: {
			type: "string",
			description: "Output database. Default <data-root>/db/address-points/address-points-au.db",
		},
		states: {
			type: "string",
			description: "Comma-separated state prefixes (e.g. ACT,NSW) — the smoke rung. Default all",
		},
		release: { type: "string", description: "G-NAF release tag for provenance. Default may26-gda2020" },
		"build-sha": { type: "string", required: true, description: "Git SHA recorded in the layer manifest" },
		"created-at": {
			type: "string",
			required: true,
			description: "ISO-8601 build timestamp — the builder never invents provenance time",
		},
	},
} as const satisfies CommandSpec

const GazetteerBuildGNAFRooftop: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const { buildGNAFRooftopDatabase } = await import("@mailwoman/gazetteer/tools/pipeline/au/gnaf-rooftop")

		const r = await buildGNAFRooftopDatabase({
			standardDir: options.standardDir,
			out: options.out,
			states: options.states ? extractDelimited(options.states) : null,
			release: options.release,
			buildSHA: options.buildSha,
			createdAt: options.createdAt,
			log: (line) => console.error(line),
		})

		return (
			`gnaf-rooftop: ${r.written.toLocaleString()} address points → ${r.out} — sealed 0444 ` +
			`(alias ${r.alias.toLocaleString()}, retired ${r.retired.toLocaleString()}, ` +
			`no-number ${r.noNumber.toLocaleString()}, no-geocode ${r.noGeocode.toLocaleString()}, no-street ${r.noStreet.toLocaleString()})`
		)
	})

	return <CommandTaskResult state={state} />
}

export default GazetteerBuildGNAFRooftop
