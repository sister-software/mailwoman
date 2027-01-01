// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman gazetteer build postcode-locality --recipe base|jp|kr|tw` builds the
 *   postcode to containing-locality tables, ported from the four standalone builders.
 *   Per-recipe options:
 *
 *   - `base` — PIP-containment from a WOF admin repo: `--country --admin-repo --postcode-db --output`
 *     (+ `--radius-km`, `--max-candidates`).
 *     `--finalize` freezes an accumulated multi-country table.
 *   - `jp` — KEN_ALL authoritative name-match: `--country JP --postal-names --geonames --admin-db --output`.
 *   - `kr` — GeoNames point-primary match: `--geonames --admin-db --output`.
 *   - `tw` — postal XML + polygon bridge: `--postal-xml --divisions --admin-db --output`.
 *
 *   Every recipe seals its artifact 0444.
 *   The pipeline modules are lazy-imported so `--help` never faults without the
 *   optional `@mailwoman/resolver-wof-sqlite` peer.
 */

import { CommandError } from "@mailwoman/platform-node/scripting/command"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "postcode-locality",
	description: "Build a postcode-to-locality table.",
	options: {
		recipe: { type: "string", required: true, choices: ["base", "jp", "kr", "tw"], description: "Build recipe" },
		out: { type: "string", required: true, description: "Output database", deprecatedName: "output" },
		country: { type: "string", description: "ISO-2 country" },
		"admin-repo": { type: "string", description: "WOF admin repo" },
		"postcode-db": { type: "string", description: "Postcode database" },
		"radius-km": { type: "number", description: "Candidate radius km" },
		"max-candidates": { type: "number", description: "Candidates per postcode" },
		finalize: { type: "boolean", default: false, description: "Freeze the table" },
		"postal-names": { type: "string", description: "KEN_ALL.CSV" },
		geonames: { type: "string", description: "GeoNames dump" },
		"admin-db": { type: "string", description: "Admin database" },
		"postal-xml": { type: "string", description: "Postal districts XML" },
		divisions: { type: "string", description: "Overture divisions" },
	},
} as const satisfies CommandSpec

const GazetteerBuildPostcodeLocality: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const need = (name: string, v: string | null | undefined): string => {
			if (!v) throw new CommandError(`--${name} is required for --recipe ${options.recipe}`)

			return v
		}

		switch (options.recipe) {
			case "base": {
				const { buildPostcodeLocalityBase, finalizePostcodeLocality } =
					await import("@mailwoman/gazetteer/tools/pipeline/postcode/locality/base")

				if (options.finalize) {
					await finalizePostcodeLocality(options.out)

					break
				}

				await buildPostcodeLocalityBase({
					country: need("country", options.country),
					adminRepo: need("admin-repo", options.adminRepo),
					postcodeDB: need("postcode-db", options.postcodeDB),
					output: options.out,
					radiusKM: options.radiusKM ?? 10,
					maxCandidates: options.maxCandidates ?? 4,
					finalize: false,
				})

				break
			}
			case "jp": {
				const { buildPostcodeLocalityJP } = await import("@mailwoman/gazetteer/tools/pipeline/postcode/locality/jp")

				await buildPostcodeLocalityJP({
					// country-branch: the `jp` recipe reads Japan Post's names file,
					// so its country is Japan unless stated.
					// A recipe table that states each recipe's country would replace the literal.
					country: options.country ?? "JP",
					postalNames: need("postal-names", options.postalNames),
					geonames: need("geonames", options.geonames),
					adminDB: need("admin-db", options.adminDB),
					output: options.out,
				})

				break
			}
			case "kr": {
				const { buildPostcodeLocalityKR } = await import("@mailwoman/gazetteer/tools/pipeline/postcode/locality/kr")

				await buildPostcodeLocalityKR({
					geonames: need("geonames", options.geonames),
					adminDB: need("admin-db", options.adminDB),
					output: options.out,
				})

				break
			}
			case "tw": {
				const { buildPostcodeLocalityTW } = await import("@mailwoman/gazetteer/tools/pipeline/postcode/locality/tw")

				await buildPostcodeLocalityTW({
					postalXML: need("postal-xml", options.postalXML),
					divisions: need("divisions", options.divisions),
					adminDB: need("admin-db", options.adminDB),
					output: options.out,
				})

				break
			}
		}

		return `postcode-locality (${options.recipe}): ${options.out} — sealed 0444`
	})

	return <CommandTaskResult state={state} />
}

export default GazetteerBuildPostcodeLocality
