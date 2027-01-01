// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The plan → execute interface for external writes.
 *
 *   `computeReleasePlan` describes what a release of this checkout would publish — head,
 *   version, each release workspace's manifest version, weights artifacts the checkout
 *   doesn't contain, plus destinations — then seals it under a digest.
 *   An external-write operation reads the plan file and recomputes the plan from its checkout.
 *
 *   It refuses when head is dirty, head moved, or the digest differs: the tree
 *   being published is then not the tree that was planned.
 *
 *   The digest covers everything but itself, over canonical JSON (sorted keys), so two checkouts of
 *   the same commit with the same manifests produce the same plan regardless of where they live.
 */

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { dirtyTrackedFiles, gitHead } from "@mailwoman/platform-node/repo/git"
import { canonicalJSON } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"

import { releaseWorkspaces } from "#release-kit/release/stage"
import {
	type ArtifactOrigin,
	hfVersionBase,
	planWeightsMaterialization,
	readBaseModelVersion,
} from "#release-kit/weights/fetch-hf-weights"

export interface ReleasePlanPackage {
	workspace: string
	name: string
	version: string
}

export interface ReleasePlanDestinations {
	npmRegistry: string
	/**
	 * The versioned Hugging Face bucket directory the weights artifacts are read from.
	 */
	hfBase: string
}

export interface ReleasePlan {
	gitHead: string
	version: string
	packages: ReleasePlanPackage[]
	artifacts: Array<{
		workspace: string
		filename: string
		origin: ArtifactOrigin["kind"]
		/**
		 * The bucket directory a `hf` artifact is read from when it isn't `destinations.hfBase` —
		 * a character-path family's own directory.
		 */
		base: string | null
		expectedMD5: string | null
	}>
	destinations: ReleasePlanDestinations
	planDigest: string
}

const NPM_REGISTRY = "https://registry.npmjs.org"

export async function computeReleasePlan(repoRoot: string): Promise<ReleasePlan> {
	const head = await gitHead(repoRoot)
	const root = await readPackageJSON<{ version: string }>(resolvePath(repoRoot, "package.json"))
	const packages: ReleasePlanPackage[] = []

	for (const workspace of await releaseWorkspaces(repoRoot)) {
		const manifest = await readPackageJSON<{ name: string; version: string }>(
			resolvePath(repoRoot, workspace, "package.json")
		)

		packages.push({ workspace, name: manifest.name, version: manifest.version })
	}

	const modelVersion = await readBaseModelVersion(repoRoot)
	const hfBase = await hfVersionBase(repoRoot, modelVersion)

	const artifacts: ReleasePlan["artifacts"] = (
		await planWeightsMaterialization(repoRoot, { version: modelVersion })
	).map((artifact) => ({
		workspace: artifact.workspace,
		filename: artifact.filename,
		origin: artifact.origin.kind,
		base: artifact.origin.kind === "hf" && artifact.origin.base !== hfBase ? artifact.origin.base : null,
		expectedMD5: artifact.expectedMD5 || null,
	}))

	const body = {
		gitHead: head,
		version: root.version,
		packages,
		artifacts,
		destinations: { npmRegistry: NPM_REGISTRY, hfBase },
	}

	return { ...body, planDigest: sha256Hex(canonicalJSON(body)) }
}

/**
 * Read a plan file and refuse unless the checkout still matches it.
 *
 * Answers the recomputed plan so the caller publishes from what it verified.
 */
export async function assertPlanHolds(repoRoot: string, planPath: string): Promise<ReleasePlan> {
	const planned = await readLocalJSONFile<ReleasePlan>(resolvePath(repoRoot, planPath))
	const dirty = await dirtyTrackedFiles(repoRoot)

	if (dirty.length) {
		throw new Error(
			`release plan: HEAD is dirty — ${dirty.length} tracked file(s) carry uncommitted changes:\n${dirty.join("\n")}`
		)
	}

	const current = await computeReleasePlan(repoRoot)

	if (current.gitHead !== planned.gitHead) {
		throw new Error(`release plan: HEAD is ${current.gitHead} but the plan was computed at ${planned.gitHead}.`)
	}

	if (current.planDigest !== planned.planDigest) {
		throw new Error(
			`release plan: the recomputed digest ${current.planDigest} differs from the planned ${planned.planDigest} — ` +
				"the version, the release list, a manifest, or the weights artifact set changed since the plan was written."
		)
	}

	return current
}
