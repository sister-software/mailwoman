// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Builds the gazetteer backend a resolver reads: it finds the candidate and admin databases
 * under the data root and opens the backend and its capital index over them.
 */

import { ServingRole } from "@mailwoman/core/layers"
import type { ResolverBackend } from "@mailwoman/core/resolver"
import { createLogger } from "@mailwoman/logger"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { repoRootPathBuilder } from "@mailwoman/platform-node/paths"
import { extractDelimited } from "@mailwoman/platform-node/scripting/arguments"
import { CommandError } from "@mailwoman/platform-node/scripting/command"
import type { PlaceLookup, WOFCandidateTableLookup } from "@mailwoman/resolver-wof-sqlite"
import { readCapitalPoints } from "@mailwoman/resolver-wof-sqlite/candidate/capital-schema"
import { CapitalIndex, type CapitalPoint } from "@mailwoman/resolver-wof-sqlite/candidate/capitals"
import { wofDatabaseRoot, wofExtractPaths } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import type { PathBuilder, PathBuilderLike } from "path-ts"

import { LayerCatalog } from "#data/catalog"
import { BUNDLES } from "#data/published/bundles"
import { $public } from "#env"

/**
 * Returns the default candidate gazetteer path, where `mailwoman data pull candidate` writes it.
 */
export function conventionCandidateDBPath(dataRoot: PathBuilderLike = dataRootPath()): string {
	return wofDatabaseRoot(dataRoot)("candidate.db").toString()
}

/**
 * Resolves the candidate gazetteer path from an explicit option, then `$MAILWOMAN_CANDIDATE_DB`,
 * then the candidate the active selection names, then the default path.
 *
 * An explicit or environment path that doesn't exist yields `null` without trying the default path.
 * The value `none` disables candidate database resolution and yields `null`.
 *
 * A data root without `active.json` resolves as it did before the selection existed.
 *
 * @param catalog One reading of the active selection, read from `dataRoot` when omitted.
 * @throws {@link UnreadableArtifactError} when the selection or the selected
 * candidate exists and cannot be read.
 */
export async function resolveCandidateDBPath(
	explicit?: string | null,
	dataRoot: PathBuilderLike = dataRootPath(),
	catalog?: LayerCatalog
): Promise<string | null> {
	const pinned = explicit ?? $public.MAILWOMAN_CANDIDATE_DB

	if (pinned === "none") return null

	if (pinned) return (await pathExists(pinned)) ? pinned : null

	const snapshot = catalog ?? (await LayerCatalog.read(dataRoot))
	const selected = await snapshot.firstPath(ServingRole.Candidate, { country: null, subdivision: null })

	if (selected) return selected

	const convention = conventionCandidateDBPath(dataRoot)

	return (await pathExists(convention)) ? convention : null
}

/**
 * Returns the WOF admin database paths from an explicit comma-separated list,
 * then `$MAILWOMAN_WOF_DB`, then the default set from {@link wofExtractPaths}.
 *
 * The paths may not exist.
 * Each caller decides how to handle a missing database.
 */
export function resolveWOFDatabasePaths(explicit?: string, dataRoot: PathBuilderLike = dataRootPath()): string[] {
	const raw = explicit ?? $public.MAILWOMAN_WOF_DB

	if (raw) {
		return extractDelimited(raw)
	}

	return [...wofExtractPaths(dataRoot)]
}

/**
 * Builds the preflight message that servers print when no candidate gazetteer is present.
 */
export function buildNoGazetteerMessage(opts: {
	dataRoot: PathBuilder
	docsPath: string
	supportsCandidateDBFlag?: boolean
}): string {
	const placesBundle = BUNDLES["places"]
	const sizeBytes = placesBundle?.artifacts.reduce((sum, artifact) => sum + artifact.approxBytes, 0) ?? 0
	const sizeHint = sizeBytes > 0 ? `, ~${ByteFormatter.formatSI(sizeBytes)}` : ""

	const candidatePointer = opts.supportsCandidateDBFlag
		? "    --candidate-db <path> / $MAILWOMAN_CANDIDATE_DB   (custom places database)"
		: "    $MAILWOMAN_CANDIDATE_DB                         (custom places database)"

	return [
		"✗ No gazetteer data found — geocoding requires a local places database (candidate.db).",
		"",
		`  Quickest setup (worldwide place resolution${sizeHint}):`,
		"    mailwoman data pull places",
		"",
		`  Installs into ${opts.dataRoot} and activates automatically — then re-run.`,
		"",
		"  Or point at an existing candidate database:",
		candidatePointer,
		"",
		`  Docs: https://mailwoman.post${opts.docsPath}`,
	].join("\n")
}

interface ResolverLookupModule {
	WOFCandidateTableLookup: typeof WOFCandidateTableLookup
}

/**
 * Creates the place lookup backed by `candidate.db` (`WOFCandidateTableLookup`).
 *
 * Throws {@link CommandError} when no candidate gazetteer resolves.
 */
export async function createResolverBackend(
	mod: ResolverLookupModule,
	opts: {
		candidateDB?: string | null
		dataRoot?: PathBuilderLike
		/**
		 * The snapshot of the active selection the caller already read,
		 * so the backend resolves from its generation.
		 */
		catalog?: LayerCatalog
	} = {}
): Promise<PlaceLookup & Pick<ResolverBackend, "ancestors">> {
	const candidate = await resolveCandidateDBPath(opts.candidateDB, opts.dataRoot, opts.catalog)

	if (!candidate) {
		const root = opts.dataRoot ?? dataRootPath()

		throw new CommandError(
			`No candidate gazetteer (candidate.db) found under ${root}. Run \`mailwoman data pull places\`, ` +
				"set $MAILWOMAN_DATA_ROOT or $MAILWOMAN_CANDIDATE_DB, or pass --candidate-db."
		)
	}

	createLogger({ name: "resolver" }).debug(`candidate-table backend: ${candidate}`)

	return new mod.WOFCandidateTableLookup({ databasePath: candidate })
}

/**
 * Returns the repository path of the capital-status reference that `mailwoman gazetteer capitals` writes.
 */
export function conventionCapitalsPath(): PathBuilder {
	return repoRootPathBuilder("data", "gazetteer", "capitals-v1.json")
}

/**
 * Loads the capital-status reference into a {@link CapitalIndex}.
 *
 * The candidate gazetteer's `capital` table takes precedence over the repository file.
 * When neither exists, `missing: "degrade"` returns `null` and the default mode throws.
 * A malformed repository file throws in both modes.
 */
export async function loadCapitalIndex(opts: {
	candidateDB?: PathBuilderLike | null
	path?: PathBuilderLike
	missing?: "throw" | "degrade"
}): Promise<CapitalIndex | null> {
	if (opts.candidateDB && (await pathExists(opts.candidateDB))) {
		using db = new DatabaseClient<WOFDatabase>(opts.candidateDB, { readOnly: true })

		const points = readCapitalPoints(db)

		if (points) {
			createLogger({ name: "resolver" }).debug(`capital reference: ${points.length} rows from the candidate artifact`)

			return new CapitalIndex(points)
		}
	}

	const path = opts.path ?? conventionCapitalsPath()

	if (!(await pathExists(path))) {
		if (opts.missing === "degrade") {
			createLogger({ name: "resolver" }).debug(
				`capital reference: none in the candidate artifact or at ${path} — capital promotion degrades to a no-op`
			)

			return null
		}

		throw new Error(
			`capital_tier is on, but neither the candidate artifact nor ${path} carries the capitals reference — ` +
				"pull a candidate.db that includes the `capital` table, or build the repo file with `mailwoman gazetteer capitals`"
		)
	}

	const parsed = await readLocalJSONFile<{ version?: number; entries?: CapitalPoint[] }>(path)

	if (parsed.version !== 1 || !Array.isArray(parsed.entries)) {
		throw new Error(`${path} is not a v1 capitals reference — rebuild with \`mailwoman gazetteer capitals\``)
	}

	if (parsed.entries.length && !Array.isArray(parsed.entries[0]?.k)) {
		throw new Error(`${path} predates the name-set field — rebuild with \`mailwoman gazetteer capitals\``)
	}

	return new CapitalIndex(parsed.entries)
}

/**
 * The installed WOF extracts the active selection lists, in its order, or `null` when it lists none.
 *
 * @throws {@link UnreadableArtifactError} when the selection or a selected extract cannot be read.
 */
export async function selectedWOFExtracts(
	dataRoot: PathBuilderLike = dataRootPath(),
	catalog?: LayerCatalog
): Promise<string[] | null> {
	const snapshot = catalog ?? (await LayerCatalog.read(dataRoot))
	const selected = await snapshot.resolve(ServingRole.WOFExtract, { country: null, subdivision: null })

	return selected.length ? selected.map((source) => source.path) : null
}

/**
 * Returns the paths from `explicit`, or the default WOF set, that exist on disk.
 *
 * Without `explicit`, the WOF extracts the active selection lists are the set, in the selection's order.
 * The extracts are attached together rather than consulted one at a time, so every installed
 * source of the entry is returned and a missing one is skipped, as a missing conventional file is.
 *
 * A data root whose selection lists no WOF extract reads the conventional set.
 *
 * @param catalog One reading of the active selection, read from `dataRoot` when omitted.
 * @throws {@link UnreadableArtifactError} when the selection or a selected extract cannot be read.
 */
export async function existingWOFDatabasePaths(
	explicit?: readonly string[] | null,
	dataRoot: PathBuilderLike = dataRootPath(),
	catalog?: LayerCatalog
): Promise<string[]> {
	const envExplicit = !explicit && $public.MAILWOMAN_WOF_DB ? extractDelimited($public.MAILWOMAN_WOF_DB) : null
	const effectiveExplicit = explicit ?? envExplicit

	if (!effectiveExplicit) {
		const selected = await selectedWOFExtracts(dataRoot, catalog)

		if (selected) return selected
	}

	const candidates = effectiveExplicit ?? wofExtractPaths(dataRoot)
	const existing: string[] = []

	for (const databasePath of candidates) {
		if (await pathExists(databasePath)) {
			existing.push(databasePath)
		}
	}

	return existing
}
