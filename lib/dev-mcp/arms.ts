// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   What a comparison's two sides may be.
 *
 *   Spec §6.1 defines four `ArmSpec` members.
 *   This module builds a mailwoman configuration, an external endpoint,
 *   a metered reference geocoder and a stored past run.
 *
 *   Each arm kind has its own schema branch. A bare {@link EngineConfig} remains valid shorthand for the older
 *   two-mailwoman-arms call. Zod objects strip unknown keys. Without an explicit branch, `{kind:"oracle",
 *   provider:"google"}` would parse as an empty mailwoman config and run the production default against itself. The
 *   caller would receive a comparison and verdict for the wrong arm. The schema therefore handles each kind before
 *   shorthand parsing. It reports an unknown kind by name.
 */

import { stringifyJSON } from "@mailwoman/core/values/json"
import { type ExternalAnswer, ExternalEngine } from "mailwoman/tools/eval-harness/gauntlet/snapshot/protocol"
import { basename } from "path-ts"
import { z } from "zod"

import { OracleProviderName } from "#dev-mcp/arms/oracle-arm"
import type { EngineConfig } from "#dev-mcp/engine/registry"
import { ENGINE_CONFIG_SCHEMA } from "#dev-mcp/result/tool-kit"
import type { ResolvedInput } from "#dev-mcp/runs/input-sets"
import { WORKING_TREE_REF } from "#dev-mcp/worktree/arm"

/**
 * How one arm answers one raw query string, whichever kind of arm it is.
 *
 * Lives beside the arm specs.
 * A new arm kind can be implemented in its own module without importing the comparison.
 *
 * This avoids a cycle because the comparison imports that module.
 */
export interface ArmRunner {
	label: string
	provenance: Record<string, unknown>
	answer: (input: string, item?: ResolvedInput) => Promise<ExternalAnswer>
	warnings: string[]
}

/**
 * A mailwoman arm — one warm engine under one configuration.
 *
 * "Configuration" includes the model: `config.weights_cache` names a candidate
 * weights bundle, so shipped-vs-candidate is an ordinary two-arm comparison here
 * rather than a pair of hand-written scripts.
 * What it cannot vary is source.
 *
 * Both arms run the code imported by this process. {@link WorktreeArm} allows
 * an arm to use a separate worktree.
 */
interface MailwomanArm {
	kind: "mailwoman"
	config: EngineConfig
}

/**
 * An external arm — a geocoder this repo didn't build, already running at an endpoint the caller names.
 */
export interface ExternalArm {
	kind: "external"
	engine: ExternalEngine
	endpoint: string
	/**
	 * What the caller believes is running there.
	 *
	 * Required only when the endpoint won't identify itself.
	 * See `external-arm.ts`'s identity probe for why an unidentified endpoint is refused rather than scored.
	 */
	version?: string
}

/**
 * A reference geocoder as an arm.
 *
 * Never a grading truth — see `oracle-arm.ts` for the refusal and its two reasons.
 */
export interface OracleArm {
	kind: "oracle"
	provider: OracleProviderName
}

/**
 * A stored past run, replayed row by row.
 *
 * `arm` names which side of that run to replay, because a stored comparison has two.
 * It defaults to `mailwoman` at the call site rather than here, so this type keeps
 * saying that a recorded arm is a run plus a side.
 */
export interface RecordedArm {
	kind: "recorded"
	runID: string
	arm: string
}

/**
 * A mailwoman arm running a different version OF the source, in its own process (see `worktree-arm.ts`).
 *
 * The kind a source change needs and the other four cannot express.
 * A `mailwoman` arm runs the code imported by this process, so two such arms differ only by config.
 *
 * The config can select different models through `weights_cache`, but it cannot
 * change the code that loads them.
 *
 * A `recorded` arm replays a past run but cannot produce a new one at an old ref.
 *
 * Neither answers "what does my edit do", which is the question most maintainer changes are.
 */
export interface WorktreeArm {
	kind: "worktree"
	/**
	 * A git ref, or `worktree` for the uncommitted working tree.
	 */
	ref: string
	config: EngineConfig
}

/**
 * A recorded external geocoder snapshot directory stored under `$MAILWOMAN_DATA_ROOT`.
 */
export interface SnapshotArm {
	kind: "snapshot"
	path: string
	label?: string
}

export type ArmSpec = MailwomanArm | ExternalArm | OracleArm | RecordedArm | WorktreeArm | SnapshotArm

/**
 * Which side of a stored run a recorded arm replays when the caller doesn't say.
 *
 * `mailwoman` because the question a recorded arm answers is almost always
 * "did OUR side change since that run".
 * The external or oracle side is the control.
 * A recorded arm avoids rerunning it.
 */
const DEFAULT_RECORDED_ARM = "mailwoman"

const MAILWOMAN_ARM_SCHEMA = z.object({
	kind: z.literal("mailwoman"),
	config: ENGINE_CONFIG_SCHEMA.optional(),
})

const EXTERNAL_ARM_SCHEMA = z.object({
	kind: z.literal("external"),
	engine: z.enum([ExternalEngine.Pelias, ExternalEngine.Photon, ExternalEngine.Nominatim]),
	endpoint: z
		.string()
		.describe(
			"Full origin of an ALREADY-RUNNING endpoint, e.g. http://127.0.0.1:4000. Required and never defaulted: this " +
				"server does not start services, and it refuses the shared public instances outright."
		),
	version: z
		.string()
		.optional()
		.describe("Your claim about what is running there. Needed only when the endpoint will not say so itself."),
})

const ORACLE_ARM_SCHEMA = z.object({
	kind: z.literal("oracle"),
	provider: z
		.enum([OracleProviderName.Census, OracleProviderName.Google])
		.describe(
			"census is free, unauthenticated and US-only. google is BILLED and additionally requires the daemon-config " +
				"opt-in — it cannot be enabled from here."
		),
})

const RECORDED_ARM_SCHEMA = z.object({
	kind: z.literal("recorded"),
	run_id: z.string().describe("A run_id from mwdev_runs. Comparisons and runs are stored automatically."),
	arm: z
		.string()
		.optional()
		.describe(`Which side of that run to replay. Default ${stringifyJSON(DEFAULT_RECORDED_ARM)}.`),
})

const WORKTREE_ARM_SCHEMA = z.object({
	kind: z.literal("worktree"),
	ref: z
		.string()
		.describe(
			`A git ref to check out and run in its own process, or ${stringifyJSON(WORKING_TREE_REF)} for the ` +
				"UNCOMMITTED working tree. This is the only arm that can measure a SOURCE change: one process cannot hold " +
				"two versions of a module, so a second process is not an optimization here, it is the mechanism."
		),
	config: ENGINE_CONFIG_SCHEMA.optional(),
})

const SNAPSHOT_ARM_SCHEMA = z.object({
	kind: z.literal("snapshot"),
	path: z
		.string()
		.min(1)
		.describe(
			"Path to a recorded gauntlet snapshot directory under $MAILWOMAN_DATA_ROOT (holding manifest.json and " +
				"answers.jsonl). Read offline without network requests; paths outside the data root are refused."
		),
	label: z.string().min(1).optional().describe("Optional display label for this snapshot arm."),
})

/**
 * One side of a comparison.
 *
 * Order matters: the bare-{@link EngineConfig} shorthand is last, because it accepts
 * any object and would otherwise swallow every other branch.
 */
export const ARM_SPEC_SCHEMA = z
	.union([
		MAILWOMAN_ARM_SCHEMA,
		EXTERNAL_ARM_SCHEMA,
		ORACLE_ARM_SCHEMA,
		RECORDED_ARM_SCHEMA,
		WORKTREE_ARM_SCHEMA,
		SNAPSHOT_ARM_SCHEMA,
		ENGINE_CONFIG_SCHEMA,
	])
	.describe(
		'A mailwoman configuration ({kind:"mailwoman", config}, or the bare config as shorthand), an external endpoint ' +
			'({kind:"external", engine, endpoint}), a reference geocoder ({kind:"oracle", provider}), a stored past run ' +
			'({kind:"recorded", run_id}), a recorded external snapshot directory ({kind:"snapshot", path}), or ANOTHER ' +
			`VERSION OF THE SOURCE run in its own process ({kind:"worktree", ref}) — ref ${stringifyJSON(WORKING_TREE_REF)} ` +
			"being your uncommitted edits."
	)

/**
 * Turn whatever arrived into an {@link ArmSpec}, or refuse with a reason a caller can act on.
 *
 * @throws On a deferred kind, an unknown kind, or an external arm missing its endpoint.
 */
export function normalizeArmSpec(raw: unknown, label: string): ArmSpec {
	if (!raw) return { kind: "mailwoman", config: {} }

	if (typeof raw !== "object" || Array.isArray(raw)) {
		throw new TypeError(`Arm ${label} must be an object: a mailwoman config, or {kind:"external", engine, endpoint}.`)
	}

	const record = raw as Record<string, unknown>
	const kind = record["kind"]

	if (!kind) return { kind: "mailwoman", config: ENGINE_CONFIG_SCHEMA.parse(record) }

	if (kind === "mailwoman") {
		return { kind: "mailwoman", config: ENGINE_CONFIG_SCHEMA.parse(record["config"] ?? {}) }
	}

	if (kind === "external") {
		const engine = record["engine"]
		const endpoint = record["endpoint"]

		if (typeof engine !== "string" || !Object.values(ExternalEngine).includes(engine as ExternalEngine)) {
			throw new Error(
				`Arm ${label}: external \`engine\` must be one of ${Object.values(ExternalEngine).join(", ")}, got ` +
					`${stringifyJSON(engine)}.`
			)
		}

		if (typeof endpoint !== "string" || !endpoint.trim()) {
			throw new Error(
				`Arm ${label}: an external arm needs an \`endpoint\` naming an ALREADY-RUNNING service, e.g. ` +
					"http://127.0.0.1:4000. There is no default — this server starts nothing, so a defaulted endpoint would " +
					"only turn a missing rig into a silent one."
			)
		}

		return {
			kind: "external",
			engine: engine as ExternalEngine,
			endpoint,
			...(typeof record["version"] === "string" ? { version: record["version"] } : {}),
		}
	}

	if (kind === "oracle") {
		const provider = record["provider"]

		if (!Object.values(OracleProviderName).includes(provider as OracleProviderName)) {
			throw new Error(
				`Arm ${label}: oracle \`provider\` must be one of ${Object.values(OracleProviderName).join(", ")}, got ` +
					`${stringifyJSON(provider)}.`
			)
		}

		return { kind: "oracle", provider: provider as OracleProviderName }
	}

	if (kind === "recorded") {
		const runID = record["run_id"]

		if (typeof runID !== "string" || !runID.trim()) {
			throw new Error(
				`Arm ${label}: a recorded arm needs a \`run_id\`. List what is stored with mwdev_runs — a run is not ` +
					"addressable by its inputs, because two runs over the same inputs are exactly what a recorded arm compares."
			)
		}

		const arm = record["arm"]

		return {
			kind: "recorded",
			runID,
			arm: typeof arm === "string" && arm.trim() ? arm : DEFAULT_RECORDED_ARM,
		}
	}

	if (kind === "worktree") {
		const ref = record["ref"]

		if (typeof ref !== "string" || !ref.trim()) {
			throw new Error(
				`Arm ${label}: a worktree arm needs a \`ref\` — a git ref to check out, or ` +
					`${stringifyJSON(WORKING_TREE_REF)} for the uncommitted working tree. There is no default, because ` +
					"the two plausible ones mean opposite things: HEAD would silently discard the edits a caller is trying " +
					"to measure."
			)
		}

		return { kind: "worktree", ref: ref.trim(), config: (record["config"] as EngineConfig | null) ?? {} }
	}

	if (kind === "snapshot") {
		const path = record["path"]

		if (typeof path !== "string" || !path.trim()) {
			throw new Error(
				`Arm ${label}: a snapshot arm needs a \`path\` pointing to a recorded snapshot directory under ` +
					"$MAILWOMAN_DATA_ROOT."
			)
		}

		const customLabel = record["label"]

		return {
			kind: "snapshot",
			path: path.trim(),
			...(typeof customLabel === "string" && customLabel.trim() ? { label: customLabel.trim() } : {}),
		}
	}

	throw new Error(
		`Arm ${label}: unknown kind ${stringifyJSON(kind)}. Expected "mailwoman", "external", "oracle", "recorded", ` +
			'"snapshot" or "worktree".'
	)
}

/**
 * A short name for an arm, for the sentences a reader relays.
 */
export function armLabel(arm: ArmSpec): string {
	if (arm.kind === "mailwoman") return "mailwoman"

	if (arm.kind === "external") return arm.engine

	if (arm.kind === "oracle") return `oracle:${arm.provider}`

	if (arm.kind === "worktree") return `worktree:${arm.ref}`

	if (arm.kind === "snapshot") return arm.label ?? `snapshot:${basename(arm.path)}`

	return `recorded:${arm.runID}/${arm.arm}`
}
