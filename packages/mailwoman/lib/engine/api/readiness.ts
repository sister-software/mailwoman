// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Health and capability readiness helpers for {@link createCapabilityEngine}.
 */

import type { APICapability, HealthData, ReadinessSnapshot } from "@mailwoman/api"
import { API_CAPABILITIES } from "@mailwoman/api/capabilities"
import type { CapabilityStatus } from "@mailwoman/api/operations/retrieve/ready"
import { parseDataPolicy, refusesShareAlike } from "@mailwoman/license/refusals"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { tryParsingJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilder } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { readReleaseManifest } from "#data/catalog/release"
import { existingWOFDatabasePaths } from "#engine/resolver-backend"
import { $public } from "#env"

async function wofPathsForRoot(dataRoot: PathBuilder): Promise<string[]> {
	const env = $public.MAILWOMAN_WOF_DB
	const explicit = env ? extractDelimited(env) : null

	return existingWOFDatabasePaths(explicit, dataRoot)
}

async function readModelCard(): Promise<Record<string, unknown> | null> {
	const candidates: string[] = []

	if ($public.MAILWOMAN_MODEL_CARD) {
		candidates.push($public.MAILWOMAN_MODEL_CARD)
	}

	try {
		candidates.push(resolveModulePath("@mailwoman/neural-weights-en-us/model-card.json"))
	} catch {
		// A weights package that doesn't resolve here falls through to the next candidate.
	}

	candidates.push("packages/neural-weights-en-us/model-card.json")

	for (const p of candidates) {
		try {
			if (await pathExists(p)) {
				const card = tryParsingJSON<Record<string, unknown>>(await readLocalTextFile(p))

				if (card) return card
			}
		} catch {
			// Unreadable — try the next candidate.
		}
	}

	return null
}

async function countDatabases(dataRoot: PathBuilder, subdir: string, prefix: string): Promise<number> {
	try {
		const re = new RegExp(`^${prefix}-us-[a-z]{2}\\.db$`)

		return await Globerator.from("*.db", { cwd: `${dataRoot}/${subdir}`, absolute: false })
			.filter((file) => re.test(file))
			.reduce((count) => count + 1, 0)
	} catch {
		return 0
	}
}

/**
 * The `/health` data block: model card plus data-root inventory, best-effort and never throwing.
 */
export async function buildHealthData(dataRoot: PathBuilder): Promise<HealthData> {
	const card = await readModelCard()
	const wofDBs: string[] = []

	for (const p of await wofPathsForRoot(dataRoot)) {
		if (await pathExists(p)) {
			wofDBs.push(p)
		}
	}

	let versions: Record<string, string> | null

	try {
		versions = await readReleaseManifest(dataRoot)
	} catch {
		versions = null
	}

	return {
		model: card
			? {
					name: card["name"],
					version: card["version"],
					locale: card["locale"],
					labels: Array.isArray(card["labels"]) ? card["labels"].length : null,
					format: card["format"],
				}
			: null,
		data: {
			data_root: dataRoot.toString(),
			versions,
			wof_dbs: wofDBs,
			situs_states: await countDatabases(dataRoot, "address-points", "address-points"),
			interpolation_states: await countDatabases(dataRoot, "interpolation", "interpolation"),
		},
	}
}

/**
 * Read layer vintages without exposing host filesystem paths.
 */
export async function readLayerVintages(dataRoot: PathBuilder): Promise<Record<string, string>> {
	const layers: Record<string, string> = {}

	try {
		const manifest = await readReleaseManifest(dataRoot)

		if (manifest) {
			for (const [family, version] of Object.entries(manifest)) {
				layers[family] = version
			}
		}
	} catch {
		// An unreadable release manifest doesn't break readiness reporting.
	}

	return layers
}

/**
 * Evaluate standing `MAILWOMAN_DATA_POLICY` refusals without leaking host paths.
 */
export function activePolicyRefusals(rawPolicy: string | null): string[] {
	if (!rawPolicy) return []

	try {
		const refusals = parseDataPolicy(rawPolicy)
		const notes: string[] = []

		if (refusesShareAlike(refusals)) {
			notes.push("share-alike (ODbL-1.0) layers refused by data policy")
		}

		if (rawPolicy.trim().toLowerCase() === "strict") {
			notes.push("strict policy refuses candidate.db and non-permissive layers")
		}

		return notes
	} catch {
		return ["unrecognized MAILWOMAN_DATA_POLICY expression"]
	}
}

/**
 * Build the `engine.readiness()` callback for {@link createCapabilityEngine}.
 */
export function buildCapabilityReadiness(params: {
	capabilities: ReadonlySet<APICapability> | null
	hasParse: boolean
	hasGeocode: boolean
	hasReverse: boolean
	hasPOI: boolean
	hasTiles: boolean
	hasOGC: boolean
	dataRoot: PathBuilder
}): () => Promise<ReadinessSnapshot> {
	return async () => {
		const rawPolicy = $public.MAILWOMAN_DATA_POLICY ?? null
		const policyRefusals = activePolicyRefusals(rawPolicy)
		const layers = await readLayerVintages(params.dataRoot)
		const states: Partial<Record<string, CapabilityStatus>> = {}
		const enabled = (cap: APICapability) => params.capabilities === null || params.capabilities.has(cap)

		for (const cap of API_CAPABILITIES) {
			if (!enabled(cap)) {
				states[cap] = "disabled"

				continue
			}

			switch (cap) {
				case "parse":
					states[cap] = params.hasParse ? "ready" : "degraded"

					break
				case "format":
					states[cap] = "ready"

					break
				case "geocode":
					states[cap] = params.hasGeocode ? "ready" : "degraded"

					break
				case "reverse":
					states[cap] = params.hasReverse ? "ready" : "degraded"

					break
				case "poi":
					states[cap] = params.hasPOI ? "ready" : "degraded"

					break
				case "tiles":
					states[cap] = params.hasTiles ? "ready" : params.capabilities ? "degraded" : "disabled"

					break
				case "ogc":
					states[cap] = params.hasOGC ? "ready" : params.capabilities ? "degraded" : "disabled"

					break
				case "processes":
					states[cap] = params.capabilities?.has("processes") ? "ready" : "disabled"

					break
			}
		}

		return {
			capabilities: states,
			dataPolicy: rawPolicy,
			policyRefusals,
			layers,
		}
	}
}
