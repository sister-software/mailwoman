// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `mailwoman cloudflare bootstrap` — idempotent R2 multipart uploader
 *   and smoke verifier for customer Cloudflare replicas.
 *
 *   Lives strictly under `packages/mailwoman/cli/` so `mailwoman/lib` never depends
 *   on `@mailwoman/gazetteer/tools/publish/public-bucket`.
 */

import { Spinner } from "@inkjs/ui"
import { stringifyJSON } from "@mailwoman/core/values/json"
import {
	planPublicBucketUploads,
	publishToPublicBucket,
	type PublicBucketUpload,
} from "@mailwoman/gazetteer/tools/publish/public-bucket"
import { Box, Text } from "ink"

import { type CommandComponent, type CommandSpec, CommandTaskResult, useCommandTask } from "#cli-kit"

/**
 * Supported Cloudflare replica bootstrap profiles and their approximate upload footprints.
 */
export const CLOUDFLARE_BOOTSTRAP_PROFILES = {
	"parse-only": {
		estimatedBytesLabel: "~50 MiB",
		description: "Packed neural weights, lexicons, postcodes, and slim decoder FST.",
	},
	geocoder: {
		estimatedBytesLabel: "~6.3 GB",
		description: "Parse-only artifacts plus candidate.db, admin-h3.db, and wof-polygons.db.",
	},
	"geocoder+osm": {
		estimatedBytesLabel: "~33 GB",
		description: "Geocoder artifacts plus OpenStreetMap places, POI, and street databases (private bucket).",
	},
	full: {
		estimatedBytesLabel: "~33 GB + PMTiles",
		description: "Geocoder + OpenStreetMap databases plus vector/terrain PMTiles archives.",
	},
} as const

export type CloudflareBootstrapProfile = keyof typeof CLOUDFLARE_BOOTSTRAP_PROFILES

const BYTES_PER_MIB = 1024 * 1024
const BYTES_PER_GIB = 1024 * 1024 * 1024

/**
 * Formats a byte count into a human-readable MiB/GiB string for upfront upload summaries.
 */
export function formatByteTotal(bytes: number): string {
	if (bytes >= BYTES_PER_GIB) {
		return `${(bytes / BYTES_PER_GIB).toFixed(2)} GiB`
	}

	if (bytes >= BYTES_PER_MIB) {
		return `${(bytes / BYTES_PER_MIB).toFixed(1)} MiB`
	}

	return `${bytes} B`
}

/**
 * Filters planned staged uploads according to the requested bootstrap `profile`.
 */
export function filterUploadsForProfile(
	uploads: readonly PublicBucketUpload[],
	profile: CloudflareBootstrapProfile
): PublicBucketUpload[] {
	if (profile === "full" || profile === "geocoder+osm") {
		return [...uploads]
	}

	if (profile === "parse-only") {
		return uploads.filter(
			(upload) =>
				!upload.relativePath.startsWith("gazetteer/") &&
				!upload.relativePath.startsWith("polygons/") &&
				!upload.relativePath.startsWith("osm-planet/") &&
				!upload.relativePath.startsWith("tiles/")
		)
	}

	// `geocoder`: permissive gazetteer + polygons + parse assets, excluding OSM planet DBs and tiles.
	return uploads.filter(
		(upload) => !upload.relativePath.startsWith("osm-planet/") && !upload.relativePath.startsWith("tiles/")
	)
}

/**
 * Runs a lightweight post-deploy smoke receipt against `smokeURL`.
 */
export async function runCloudflareSmokeReceipt(
	smokeURL: string,
	fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; healthStatus: number; parseStatus: number }> {
	const base = smokeURL.replace(/\/+$/u, "")
	const healthRes = await fetchFn(`${base}/health`)

	const parseRes = await fetchFn(`${base}/parse`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON({ address: "350 Fifth Ave, New York, NY 10118" }),
	})

	return {
		ok: healthRes.ok && parseRes.ok,
		healthStatus: healthRes.status,
		parseStatus: parseRes.status,
	}
}

interface BootstrapTaskOutput {
	profile: CloudflareBootstrapProfile
	estimatedBytesLabel: string
	selectedCount: number
	selectedBytes: number
	dryRun: boolean
	summary: Awaited<ReturnType<typeof publishToPublicBucket>>
	smoke: { ok: boolean; healthStatus: number; parseStatus: number } | null
}

function renderBootstrapSummary(result: BootstrapTaskOutput) {
	return (
		<Box flexDirection="column">
			<Text>
				Profile: {result.profile} (expected {result.estimatedBytesLabel}; staged {result.selectedCount} objects,{" "}
				{formatByteTotal(result.selectedBytes)})
			</Text>
			<Text>
				Bucket: {result.summary.bucket} — uploaded {result.summary.uploaded} objects (
				{formatByteTotal(result.summary.bytes)}
				{result.dryRun ? ", dry-run" : ""})
			</Text>
			{result.smoke ? (
				<Text>
					Smoke receipt: {result.smoke.ok ? "ok" : "failed"} (/health={result.smoke.healthStatus}, /parse=
					{result.smoke.parseStatus})
				</Text>
			) : null}
		</Box>
	)
}

/**
 * Native command-line specification for `mailwoman cloudflare bootstrap`.
 */
export const spec = {
	name: "bootstrap",
	description: "Upload staged Mailwoman artifacts to Cloudflare R2 with multipart resume and optional smoke checks.",
	options: {
		bucket: { type: "string", required: true, description: "Target Cloudflare R2 bucket name" },
		profile: {
			type: "string",
			default: "geocoder",
			description: "Replica profile: parse-only (~50 MiB), geocoder (~6.3 GB), geocoder+osm (~33 GB), or full",
		},
		src: { type: "string", required: true, description: "Local staged directory mirroring the bucket layout" },
		prefix: { type: "string", default: "mailwoman", description: "Bucket object key prefix" },
		"dry-run": {
			type: "boolean",
			default: false,
			description: "Print object counts and byte totals without uploading",
		},
		"skip-unchanged": {
			type: "boolean",
			default: true,
			description: "Skip identity-encoded objects already present at matching byte size",
		},
		"smoke-url": {
			type: "string",
			description: "Optional deployed API base URL (such as https://api.example.com) for a post-deploy smoke receipt",
		},
	},
} as const satisfies CommandSpec

function assertBootstrapProfile(raw: string): CloudflareBootstrapProfile {
	if (raw in CLOUDFLARE_BOOTSTRAP_PROFILES) {
		return raw as CloudflareBootstrapProfile
	}

	const valid = Object.keys(CLOUDFLARE_BOOTSTRAP_PROFILES).join(", ")

	throw new Error(`Unknown Cloudflare bootstrap profile "${raw}". Valid profiles: ${valid}.`)
}

const CloudflareBootstrap: CommandComponent<typeof spec> = ({ options }) => {
	const state = useCommandTask(async () => {
		const profile = assertBootstrapProfile(options.profile)
		const profileInfo = CLOUDFLARE_BOOTSTRAP_PROFILES[profile]
		const planned = await planPublicBucketUploads(options.src, options.prefix)
		const selected = filterUploadsForProfile(planned, profile)
		const totalBytes = selected.reduce((sum, item) => sum + item.size, 0)

		const summary = await publishToPublicBucket({
			src: options.src,
			bucket: options.bucket,
			prefix: options.prefix,
			dryRun: options.dryRun,
			skipUnchanged: options.skipUnchanged,
		})

		const smoke = options.smokeUrl ? await runCloudflareSmokeReceipt(options.smokeUrl) : null

		return {
			profile,
			estimatedBytesLabel: profileInfo.estimatedBytesLabel,
			selectedCount: selected.length,
			selectedBytes: totalBytes,
			dryRun: options.dryRun,
			summary,
			smoke,
		}
	})

	return (
		<CommandTaskResult
			state={state}
			running={<Spinner label={`bootstrapping Cloudflare R2 bucket ${options.bucket} (${options.profile})…`} />}
			done={renderBootstrapSummary}
		/>
	)
}

export default CloudflareBootstrap
