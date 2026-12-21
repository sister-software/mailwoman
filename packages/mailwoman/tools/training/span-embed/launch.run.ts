// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Launches `trainer train-embed` on Modal A100-40GB (`--commercial` or `--open-source`).
 *
 * Fetches completed checkpoints and packs them into `span-embed.mwn1`.
 *
 * Usage:
 * - `node packages/mailwoman/tools/training/span-embed/launch.run.ts start --config <config.json> (--commercial | --open-source)`
 * - `node packages/mailwoman/tools/training/span-embed/launch.run.ts fetch <runKey> --out <dir>`
 */

import { readLocalBuffer, readLocalJSONFile, tryReadLocalJSONFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { integerArgument, parseArguments } from "@mailwoman/core/scripting/arguments"
import { runFile } from "@mailwoman/core/scripting/process"
import { resolvePath } from "path-ts"

import type { ModalBoundary, TrainerImageBuild } from "#tools/training/launch/boundary"
import {
	TRAINER_BASE_IMAGES,
	trainerBaseCommands,
	trainerBuildScript,
	trainerDependencyCommands,
	trainerImageName,
	TrainerLicense,
	trainerRustToolchain,
	trainerSourceBundle,
	type TrainerVariant,
} from "#tools/training/launch/image"
import { launchSettings } from "#tools/training/launch/settings"
import { TRAIN_TIMEOUT_SECONDS } from "#tools/training/launch/wall-clock"
import {
	DEFAULT_SPAN_EMBED_MAX_COST_USD,
	fetchAndPackSpanEmbedRun,
	type SpanEmbedLaunchDependencies,
	type SpanEmbedLaunchRecord,
	type SpanEmbedRunConfigJSON,
	startSpanEmbedLaunch,
} from "#tools/training/span-embed/launch"
import type { SpanEmbedPairsManifest } from "#tools/training/span-embed/pairs"

const { values, positionals } = parseArguments({
	allowPositionals: true,
	options: {
		config: { type: "string" },
		"pairs-manifest": { type: "string" },
		device: { type: "string" },
		cpu: { type: "boolean", default: false },
		threads: { type: "string", default: "4" },
		"timeout-seconds": { type: "string", default: String(TRAIN_TIMEOUT_SECONDS) },
		"max-cost-usd": { type: "string", default: String(DEFAULT_SPAN_EMBED_MAX_COST_USD) },
		"dry-run": { type: "boolean", default: false },
		commercial: { type: "boolean", default: false },
		"open-source": { type: "boolean", default: false },
		out: { type: "string" },
	},
})

const [command, runKey] = positionals
const settings = launchSettings
const recordPath = (key: string) => resolvePath(settings.MAILWOMAN_DATA_ROOT, "launch", "span-embed", `${key}.json`)
const log = (line: string) => console.log(line)

let boundary: ModalBoundary | null = null

async function modal(): Promise<ModalBoundary> {
	if (!boundary) {
		const { SDKModalBoundary } = await import("#tools/training/launch/modal-boundary")

		boundary = new SDKModalBoundary({
			appName: settings.MAILWOMAN_MODAL_APP,
			volumeName: settings.MAILWOMAN_MODAL_VOLUME,
			mount: settings.MAILWOMAN_VOLUME_MOUNT,
			...(settings.MAILWOMAN_MODAL_R2_SECRET ? { secretName: settings.MAILWOMAN_MODAL_R2_SECRET } : {}),
			log,
		})
	}

	return boundary
}

async function imageBuild(variant: TrainerVariant, license: TrainerLicense): Promise<TrainerImageBuild> {
	const [toolchain, bundle, dependencyCommands] = await Promise.all([
		trainerRustToolchain(),
		trainerSourceBundle(),
		trainerDependencyCommands(variant, license),
	])

	await using scratch = await temporaryDirectory("mailwoman-span-embed-bundle-")
	const list = scratch.path("files.txt").toString()
	const archive = scratch.path("trainer.tar.gz").toString()

	await writeLocalTextFile(bundle.files, list)
	await runFile("tar", ["-czf", archive, "-C", repoRootPath().toString(), "-T", list])

	return {
		name: trainerImageName(variant, toolchain, bundle.digest, license),
		baseImage: TRAINER_BASE_IMAGES[variant],
		baseCommands: trainerBaseCommands(variant, toolchain),
		dependencyCommands,
		buildScript: trainerBuildScript(variant, license),
		bundle: await readLocalBuffer(archive),
	}
}

async function checkLocalGrant() {
	if (!settings.MAILWOMAN_TRAINING_GRANT) return null

	const { checkTrainingEntitlement } = await import("@mailwoman/core/license/training")

	return checkTrainingEntitlement(settings.MAILWOMAN_TRAINING_GRANT)
}

function buildDependencies(dryRun: boolean): SpanEmbedLaunchDependencies {
	const lazy = new Proxy({} as ModalBoundary, {
		get: (_, name: keyof ModalBoundary) => {
			if (dryRun) throw new Error(`a dry run reaches no Modal call (${String(name)})`)

			return async (...args: unknown[]) => ((await modal())[name] as (...a: unknown[]) => unknown)(...args)
		},
	})

	return {
		boundary: dryRun ? { ...lazy, list: async () => [] } : lazy,
		imageBuild,
		checkLocalGrant,
		readRecord: (key) => tryReadLocalJSONFile<SpanEmbedLaunchRecord>(recordPath(key)),
		writeRecord: (record) => writeLocalJSONFile(record, recordPath(record.runKey)),
		log,
	}
}

switch (command) {
	case "start": {
		if (!values.config) throw new Error("start needs --config <config.json>")

		if (values.commercial === values["open-source"]) {
			throw new Error("start takes exactly one of --commercial and --open-source")
		}

		const config = await readLocalJSONFile<SpanEmbedRunConfigJSON>(resolvePath(values.config))

		const pairsManifest = values["pairs-manifest"]
			? await readLocalJSONFile<SpanEmbedPairsManifest>(resolvePath(values["pairs-manifest"]))
			: null

		const maxCostUSD = Number(values["max-cost-usd"])

		if (!Number.isFinite(maxCostUSD) || maxCostUSD <= 0) {
			throw new Error(`--max-cost-usd must be a positive number, got ${values["max-cost-usd"]}`)
		}

		const device = values.cpu ? "cpu" : (values.device ?? settings.MAILWOMAN_MODAL_TRAIN_GPU)

		const record = await startSpanEmbedLaunch(
			config,
			{
				device,
				mount: settings.MAILWOMAN_VOLUME_MOUNT,
				threads: integerArgument(values.threads, "--threads"),
				timeoutSeconds: integerArgument(values["timeout-seconds"], "--timeout-seconds"),
				maxCostUSD,
				dryRun: values["dry-run"],
				license: values.commercial ? TrainerLicense.Commercial : TrainerLicense.OpenSource,
				...(settings.MAILWOMAN_MODAL_TRAINING_SECRET
					? { trainingSecret: settings.MAILWOMAN_MODAL_TRAINING_SECRET }
					: {}),
				...(settings.MAILWOMAN_MODAL_PROVENANCE_SECRET
					? { provenanceSecret: settings.MAILWOMAN_MODAL_PROVENANCE_SECRET }
					: {}),
				pairsManifest,
			},
			buildDependencies(values["dry-run"])
		)

		console.log(`run key: ${record.runKey}`)

		break
	}

	case "fetch": {
		if (!runKey) throw new Error("fetch requires <runKey>")

		if (!values.out) throw new Error("fetch requires --out <dir>")

		const result = await fetchAndPackSpanEmbedRun(runKey, resolvePath(values.out), buildDependencies(false))

		console.log(`fetched ${result.fetchedFiles.length} file(s); packed ${result.mwn1Path} (${result.byteLength} bytes)`)

		break
	}

	default:
		throw new Error("usage: launch.run.ts (start --config <config.json> ... | fetch <runKey> --out <dir>)")
}
