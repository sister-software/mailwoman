// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Retention of installed artifacts: session leases, the prune plan and its execution.
 *
 *   Retention policy. Prune keeps every artifact that one of these references:
 *
 *   - the active generation.
 *   - the generations before it, back to {@link DEFAULT_RETAINED_GENERATIONS} in all, so a rollback has
 *     its files.
 *   - a generation a live session holds through a lease under `<data-root>/leases/`.
 *
 *   Prune deletes only installed artifacts under `db/<role>/<hex>/` that none of those references. It never
 *   deletes a file at a conventional path, a partial transfer kept for a resume, or an acquired source input.
 *   A file is never deleted because its name looks older.
 *
 *   A plan records the generation and the leases it read. Execution holds the installer and selection locks,
 *   reads both again, and refuses when either changed, so a concurrent activation or a new session between
 *   planning and execution stops the prune rather than deleting what it now needs.
 */

import type { ActiveSelection, ArtifactID, LayerInstallationID } from "@mailwoman/core/layers"
import { acquireDirectoryLock, processExists } from "@mailwoman/platform-node/fs/lock"
import type { Dirent } from "@mailwoman/platform-node/fs/readers"
import { tryReadLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { tryStat } from "@mailwoman/platform-node/fs/readers/stat"
import {
	removeEmptyDirectory,
	removePathIfPresent,
	writeLocalJSONFileAtomically,
} from "@mailwoman/platform-node/fs/writers"
import { hostName } from "@mailwoman/platform-node/utils/system"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { type PathBuilderLike, resolvePath } from "path-ts"
import { Globerator } from "spliterator/node/fs"

import { catalogPaths, LayerCatalog, readActiveSelection, readInstallations } from "#data/catalog"
import { readInstalledCopies } from "#data/install/plan"

/**
 * The generations a prune keeps by default: the active one and the one a rollback restores.
 */
export const DEFAULT_RETAINED_GENERATIONS = 2

/**
 * One session's hold on a selection generation.
 */
export interface SelectionLease {
	pid: number
	host: string
	generation: number
	startedAt: string
}

/**
 * Record that this process reads `generation`, so a prune keeps its artifacts until the lease is disposed.
 *
 * A data root this process cannot write, such as a read-only mount, takes no lease.
 * Prune cannot see this reader.
 * The returned lease has `path: null`.
 */
export async function holdSelectionLease(
	dataRoot: PathBuilderLike,
	generation: number
): Promise<Disposable & { path: string | null }> {
	const path = catalogPaths(dataRoot).root("leases", `${process.pid}-${generation}-${Date.now()}.json`).toString()
	const lease: SelectionLease = { pid: process.pid, host: hostName(), generation, startedAt: new Date().toISOString() }

	try {
		await writeLocalJSONFileAtomically(lease, path)
	} catch {
		return { path: null, [Symbol.dispose]: () => {} }
	}

	return {
		path,
		[Symbol.dispose]: () => {
			// Synchronous teardown runs at session disposal.
			// The removal is started and not awaited.
			// A lease file left behind belongs to an exited process, and prune ignores
			// leases for pids that no longer exist.
			void removePathIfPresent(path).catch(() => {})
		},
	}
}

/**
 * Maximum read-and-lease attempts {@linkcode holdActiveSelection} makes before refusing.
 *
 * A retry is needed only when an activation lands between the read and the lease, so a third
 * consecutive miss means the selection is being rewritten continuously rather than once.
 */
export const LEASE_ATTEMPTS = 3

/**
 * A catalog snapshot and a lease on its generation, published while that generation is still the active one.
 *
 * A prune reads the leases once, under its lock, and never deletes the active generation's artifacts.
 * A lease published after a prune read the leases is therefore safe only if its generation
 * was still active when it landed: a prune planned against that generation keeps it,
 * and one planned against an earlier generation is refused for the moved selection.
 *
 * When the selection moved between the snapshot and the lease, the lease is released
 * and the snapshot read again.
 *
 * @throws When the selection moves on each of {@linkcode LEASE_ATTEMPTS} attempts.
 */
export async function holdActiveSelection(
	dataRoot: PathBuilderLike
): Promise<{ catalog: LayerCatalog; lease: (Disposable & { path: string | null }) | null }> {
	for (let attempt = 0; attempt < LEASE_ATTEMPTS; attempt++) {
		const catalog = await LayerCatalog.read(dataRoot)
		const generation = catalog.generation

		if (!generation) return { catalog, lease: null }

		const lease = await holdSelectionLease(dataRoot, generation)

		if ((await readActiveSelection(dataRoot))?.generation === generation) return { catalog, lease }

		lease[Symbol.dispose]()
	}

	throw new Error(`the active selection under ${dataRoot} changed on each of ${LEASE_ATTEMPTS} attempts to lease it`)
}

/**
 * The leases of live processes under the data root.
 *
 * A lease of a process that no longer exists on this host is left by one that
 * exited without disposing it, and is ignored.
 * A lease from another host is kept, because its process's liveness cannot be read from here.
 */
export async function readLiveLeases(dataRoot: PathBuilderLike): Promise<SelectionLease[]> {
	return (await readLeases(dataRoot)).live
}

/**
 * One lease file, or `null` when the file no longer exists.
 *
 * A lease that exists but cannot be read, parsed or validated may belong to a running
 * session, so it stops the prune rather than counting as no reader.
 *
 * @throws When the file cannot be read or parsed, or lacks a valid `pid`, `host` or `generation`.
 */
async function readLeaseFile(path: string): Promise<SelectionLease | null> {
	let value: Partial<SelectionLease> | null

	try {
		value = await tryReadLocalJSONFile<Partial<SelectionLease>>(path)
	} catch (error) {
		throw new Error(`prune refused: the lease ${path} cannot be read`, { cause: error })
	}

	if (value == null) return null

	const { pid, host, generation, startedAt } = value

	if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid < 1) {
		throw new TypeError(`prune refused: the lease ${path} is not a lease: pid ${String(pid)}`)
	}

	if (typeof host !== "string" || !host) {
		throw new TypeError(`prune refused: the lease ${path} is not a lease: host ${String(host)}`)
	}

	if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 1) {
		throw new TypeError(`prune refused: the lease ${path} is not a lease: generation ${String(generation)}`)
	}

	if (typeof startedAt !== "string") {
		throw new TypeError(`prune refused: the lease ${path} is not a lease: startedAt ${String(startedAt)}`)
	}

	return { pid, host, generation, startedAt }
}

/**
 * The live leases, and the paths of lease files whose process on this host no longer exists.
 */
async function readLeases(dataRoot: PathBuilderLike): Promise<{ live: SelectionLease[]; stale: string[] }> {
	const directory = catalogPaths(dataRoot).root("leases")
	let entries: Dirent[]

	try {
		entries = await Globerator.from("*.json", { cwd: directory, withFileTypes: true }).toArray()
	} catch (error) {
		if ((error as { code?: unknown } | null)?.code === "ENOENT") return { live: [], stale: [] }

		throw error
	}

	const here = hostName()
	const live: SelectionLease[] = []
	const stale: string[] = []

	for (const entry of entries) {
		const path = directory(entry.name).toString()
		const lease = await readLeaseFile(path)

		// The session removed its lease after the directory was listed.
		if (!lease) continue

		if (lease.host === here && !processExists(lease.pid)) {
			stale.push(path)

			continue
		}

		live.push(lease)
	}

	return { live: live.toSorted((a, b) => a.generation - b.generation || a.pid - b.pid), stale }
}

/**
 * One installed artifact a prune would delete.
 */
export interface PruneCandidate {
	installationID: LayerInstallationID
	artifactID: ArtifactID
	/**
	 * The artifact's directory, `db/<role>/<hex>/`.
	 */
	directory: string
	/**
	 * The installed file.
	 *
	 * Prune deletes it with the directory's `manifest.json` and `receipt.json`.
	 */
	path: string
	bytes: number
}

/**
 * What a prune would delete and what it keeps, read from one selection snapshot.
 */
export interface PrunePlan {
	dataRoot: string
	generation: number | null
	/**
	 * The generations whose artifacts are kept: the retained ones and the ones live leases hold.
	 */
	retainedGenerations: number[]
	leases: SelectionLease[]
	candidates: PruneCandidate[]
	reclaimableBytes: number
	/**
	 * Installed artifacts kept, with the generations that reference each.
	 */
	kept: Array<{ artifactID: ArtifactID; generations: number[] }>
}

function artifactKey(installationID: string, artifactID: string): string {
	return `${installationID}|${artifactID}`
}

/**
 * The history record of a generation the plan keeps.
 *
 * The plan keeps the artifacts a kept generation's record selects.
 * A record that's missing, unparsable or without an entries list stops the plan,
 * because reading it as empty would list that generation's artifacts for deletion.
 *
 * @throws When the record is missing, cannot be read or parsed, or has no `entries` array.
 */
async function readRetainedGeneration(dataRoot: string, generation: number): Promise<ActiveSelection> {
	const path = catalogPaths(dataRoot).selectionHistory(`${generation}.json`).toString()
	let record: ActiveSelection | null

	try {
		record = await tryReadLocalJSONFile<ActiveSelection>(path)
	} catch (error) {
		throw new Error(`prune refused: generation ${generation}'s record ${path} cannot be read`, { cause: error })
	}

	if (!record) {
		throw new Error(`prune refused: generation ${generation} is retained, but its record ${path} is missing`)
	}

	if (!Array.isArray(record.entries)) {
		throw new TypeError(`prune refused: generation ${generation}'s record ${path} has no entries list`)
	}

	return record
}

/**
 * The number of generations a prune keeps, refused unless it is a positive safe integer.
 *
 * @throws When `retain` isn't a whole number from 1 to `Number.MAX_SAFE_INTEGER`.
 */
function assertRetainCount(retain: number): number {
	if (!Number.isSafeInteger(retain) || retain < 1) {
		throw new RangeError(`retain must be a positive whole number of generations, got ${String(retain)}`)
	}

	return retain
}

/**
 * Refuse a candidate list that identifies an artifact the active selection reads.
 *
 * This holds whatever the retain count and the plan say, so a plan built from a bad count
 * or altered after planning cannot delete the active generation's files.
 */
function assertActiveArtifactsKept(selection: ActiveSelection | null, candidates: readonly PruneCandidate[]): void {
	if (!selection) return

	const active = new Set(selection.entries.flatMap((entry) => entry.order.map((source) => source.artifactID)))

	for (const candidate of candidates) {
		if (active.has(candidate.artifactID)) {
			throw new Error(
				`prune refused: the active generation ${selection.generation} selects ${candidate.artifactID}, which the plan lists for deletion at ${candidate.directory}`
			)
		}
	}
}

/**
 * Plan a prune without deleting anything.
 *
 * @param options.retain The number of generations to keep, counting the active one.
 * A positive whole number.
 * @throws When `retain` isn't a positive safe integer, or when a selection,
 * installation, manifest or lease record cannot be read.
 */
export async function planPrune(dataRoot: PathBuilderLike, options: { retain?: number } = {}): Promise<PrunePlan> {
	const root = resolvePath(dataRoot.toString())
	const retain = assertRetainCount(options.retain ?? DEFAULT_RETAINED_GENERATIONS)
	const selection = await readActiveSelection(root)
	const leases = await readLiveLeases(root)
	const generations = new Set<number>()

	if (selection) {
		for (
			let generation = selection.generation;
			generation > selection.generation - retain && generation > 0;
			generation--
		) {
			generations.add(generation)
		}
	}

	for (const lease of leases) {
		generations.add(lease.generation)
	}

	if (selection && !generations.has(selection.generation)) {
		throw new Error(`prune refused: the plan does not retain the active generation ${selection.generation}`)
	}

	const referencedBy = new Map<string, number[]>()

	for (const generation of generations) {
		const record = generation === selection?.generation ? selection : await readRetainedGeneration(root, generation)

		for (const entry of record.entries) {
			for (const source of entry.order) {
				const key = artifactKey(source.installationID, source.artifactID)

				referencedBy.set(key, [...(referencedBy.get(key) ?? []), generation])
			}
		}
	}

	const candidates: PruneCandidate[] = []
	const kept: PrunePlan["kept"] = []

	for (const copy of await readInstalledCopies(root)) {
		const references = referencedBy.get(artifactKey(copy.installationID, copy.artifactID))
		// An artifact shared by two installations is kept while either reference survives.
		const sharedReference = [...referencedBy.keys()].some((key) => key.endsWith(`|${copy.artifactID}`))

		if (references?.length || sharedReference) {
			kept.push({ artifactID: copy.artifactID, generations: references ?? [] })

			continue
		}

		candidates.push({
			installationID: copy.installationID,
			artifactID: copy.artifactID,
			directory: resolvePath(copy.path, ".."),
			path: copy.path.toString(),
			bytes: copy.manifest.bytes,
		})
	}

	assertActiveArtifactsKept(selection, candidates)

	return {
		dataRoot: root,
		generation: selection?.generation ?? null,
		retainedGenerations: [...generations].toSorted((a, b) => a - b),
		leases,
		candidates,
		reclaimableBytes: candidates.reduce((sum, candidate) => sum + candidate.bytes, 0),
		kept,
	}
}

/**
 * Raise unless every candidate's directory is `<dataRoot>/db/<role>/<hex>`,
 * with `<hex>` its own artifact's digest.
 *
 * Prune deletes a candidate's file, `manifest.json` and `receipt.json`,
 * then its directory when that left it empty.
 * A candidate whose file sits at a conventional path, such as a `legacy` installation
 * registered in place under `db/wof/`, shares its directory with other layers' files,
 * so it is refused before anything is deleted.
 */
export function assertContentAddressedCandidates(dataRoot: string, candidates: readonly PruneCandidate[]): void {
	const root = `${resolvePath(dataRoot).toString()}/db/`

	for (const candidate of candidates) {
		const hex = candidate.artifactID.slice("sha256:".length)
		const directory = resolvePath(candidate.directory).toString()
		const relative = directory.startsWith(root) ? directory.slice(root.length).split("/") : []

		if (relative.length !== 2 || relative[1] !== hex || !/^[0-9a-f]{64}$/u.test(hex)) {
			throw new Error(
				`prune refused: ${candidate.installationID}'s directory ${directory} is not db/<role>/${hex || "<hex>"} under ` +
					`${dataRoot}, so deleting it could remove files another installation or a conventional layer path holds`
			)
		}

		const path = typeof candidate.path === "string" ? resolvePath(candidate.path).toString() : null
		const name = path?.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : null

		if (!name || name.includes("/") || INSTALLATION_RECORDS.includes(name)) {
			throw new Error(
				`prune refused: ${candidate.installationID}'s file ${String(candidate.path)} is not a file directly inside ` +
					`${directory}, so deleting it could remove a file outside the artifact's directory`
			)
		}
	}
}

/**
 * The two records an installation writes beside its artifact.
 */
const INSTALLATION_RECORDS = ["manifest.json", "receipt.json"]

/**
 * The files SQLite writes beside a database while it is open, removed with the database they belong to.
 */
const SQLITE_SIDECAR_SUFFIXES = ["-wal", "-shm", "-journal"]

/**
 * Delete what a plan lists, after checking that the selection and the leases it read haven't changed.
 *
 * An installation record whose every artifact is deleted is removed with them.
 * `kept` lists the candidates whose directory still held a file prune didn't install,
 * and their bytes are not counted.
 *
 * @throws When another installer holds a lock, when the selection generation
 * or the live leases differ from the plan's, when the plan lists an artifact the
 * active generation selects, or when a candidate's directory isn't content-addressed
 * or its file isn't directly inside it, before any file is deleted.
 */
export async function executePrune(
	plan: PrunePlan
): Promise<{ deleted: PruneCandidate[]; kept: PruneCandidate[]; reclaimedBytes: number }> {
	assertContentAddressedCandidates(plan.dataRoot, plan.candidates)

	const paths = catalogPaths(plan.dataRoot)

	await using _installer = await acquireDirectoryLock(
		paths.installLock,
		() => `an installer is running under ${plan.dataRoot}; run the prune again once it finishes`
	)

	await using _selection = await acquireDirectoryLock(
		paths.lock,
		() => `a selection replacement is running under ${plan.dataRoot}; run the prune again once it finishes`
	)

	const current = await readActiveSelection(plan.dataRoot)
	const { live: leases, stale } = await readLeases(plan.dataRoot)

	if ((current?.generation ?? null) !== plan.generation) {
		throw new Error(
			`prune refused: the selection moved from generation ${plan.generation ?? "none"} to ${current?.generation ?? "none"} after planning; plan again`
		)
	}

	if (stringifyJSON(leases) !== stringifyJSON(plan.leases)) {
		throw new Error("prune refused: the sessions holding generations changed after planning; plan again")
	}

	assertActiveArtifactsKept(current, plan.candidates)

	// A lease left by a process that exited keeps no generation, so its file is removed.
	for (const path of stale) {
		await removePathIfPresent(path)
	}

	const deleted: PruneCandidate[] = []
	const kept: PruneCandidate[] = []

	// Prune removes the records first.
	// If interrupted, it leaves a directory without a manifest.
	// Readers treat that directory as no artifact, rather than finding a manifest for a deleted file.
	// The directory is removed only when that left it empty.
	// Prune keeps a directory that still contains a file it didn't install.
	// It also keeps the installation record, so a later prune can inspect the directory again.
	for (const candidate of plan.candidates) {
		if (!(await tryStat(candidate.directory))) continue

		for (const file of [
			...INSTALLATION_RECORDS.map((name) => resolvePath(candidate.directory, name)),
			candidate.path,
			...SQLITE_SIDECAR_SUFFIXES.map((suffix) => `${candidate.path}${suffix}`),
		]) {
			await removePathIfPresent(file)
		}

		if (await removeEmptyDirectory(candidate.directory)) {
			deleted.push(candidate)
		} else {
			kept.push(candidate)
		}
	}

	const gone = new Set(deleted.map((candidate) => artifactKey(candidate.installationID, candidate.artifactID)))

	for (const installation of await readInstallations(plan.dataRoot)) {
		if (installation.artifacts.every((artifact) => gone.has(artifactKey(installation.id, artifact.artifactID)))) {
			await removePathIfPresent(paths.installations(`${installation.id}.json`))
		}
	}

	return { deleted, kept, reclaimedBytes: deleted.reduce((sum, candidate) => sum + candidate.bytes, 0) }
}
