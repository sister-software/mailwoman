// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman registry convert tx-hhsc` — convert the TX hhsc nursing-facilities TSV
 *   (which ships an authoritative `Geo Location` per facility) into the OaRow jsonl
 *   the resolver eval consumes, so the geocoder can be graded against provided
 *   coordinates via `oa-resolver-eval --address-points`.
 */

import { tempRootPath } from "@mailwoman/platform-node/data-root"
import { Text } from "ink"

import { type CommandSpec, CommandTaskResult, type CommandComponent, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "tx-hhsc",
	description: "Convert the TX HHSC nursing-facilities TSV to OaRow JSONL.",
	options: {
		src: {
			type: "string",
			description: "TX HHSC nursing-facilities TSV (default $MAILWOMAN_DATA_ROOT/record-matcher/sources/…)",
		},
		out: { type: "string", default: tempRootPath("txhhsc-oarow.jsonl"), description: "Output OaRow JSONL path" },
	},
} as const satisfies CommandSpec

const RegistryConvertTXHHSC: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const { convertTXHHSC } = await import("@mailwoman/entity-resolution/tools/txhhsc-to-oarow")

		return convertTXHHSC({ src: options.src, out: options.out }, (line) => console.error(line))
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	if (state.status === "done") {
		return (
			<Text color="green">
				tx-hhsc: wrote {state.result.written} rows (skipped {state.result.skipped}) → {state.result.out}
			</Text>
		)
	}

	return null
}

export default RegistryConvertTXHHSC
