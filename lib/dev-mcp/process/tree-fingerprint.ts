// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The staleness guard for a long-lived process holding an imported module graph: the fingerprint
 * covers the newest mtime across the workspaces an engine imports, plus `head` and the dirty set.
 * A change makes the engine unreachable rather than wrong.
 */

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { gitHead, workingTreeStatus } from "@mailwoman/platform-node/repo/git"
import { type PathBuilder, resolvePathBuilder, type PathBuilderLike } from "path-ts"
import { Globerator } from "spliterator/node/fs"

/**
 * Workspaces whose source an engine's module graph reaches, so an edit here
 * invalidates every resident engine.
 *
 * This is deliberately a list rather than "every workspace", because a docs edit cannot change
 * a geocode and evicting on unrelated commits trains the operator to ignore the signal.
 */
export const FINGERPRINTED_WORKSPACES = [
	"packages/mailwoman",
	"packages/core",
	"packages/neural",
	"packages/resolver",
	"packages/resolver-wof-sqlite",
	"packages/normalize",
	"packages/recognizer",
	"packages/postcode",
	"packages/locale-hint",
	"packages/kind-classifier",
	"packages/phrase-grouper",
	"packages/codex",
] as const

/**
 * Directory names that never affect behavior but change constantly; `out/` is excluded on purpose
 * because the daemon imports source, so a recompile must not read as a source edit.
 */
const SKIP_DIRECTORIES = new Set(["node_modules", "out", ".git", "test", "__pycache__"])

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".json"]

/**
 * A snapshot of the source an engine depends on, taken so a stale process is detected rather than trusted.
 */
export interface TreeFingerprint {
	/**
	 * The hash callers compare.
	 * It is opaque, so only equality is meaningful.
	 */
	digest: string
	gitHead: string
	/**
	 * Paths with uncommitted changes, as `git status --porcelain` reports them, listed
	 * so a result can say which files were uncommitted when it was produced rather than to refuse.
	 */
	dirtyFiles: string[]
	/**
	 * Newest source mtime found, in epoch milliseconds, reported so a human can tell "I
	 * edited something" from "I switched branches" when a fingerprint moves.
	 */
	newestMtimeMs: number
	newestPath: string | null
	/**
	 * Source files walked.
	 *
	 * A zero would mean the walk found no source file and every fingerprint would agree with
	 * every other, so {@link computeTreeFingerprint} throws rather than returning it.
	 */
	filesWalked: number
}

async function newestSourceMtime(root: PathBuilder): Promise<{ mtimeMs: number; path: string | null; count: number }> {
	let newest = 0
	let newestPath: string | null = null
	let count = 0
	const stack = [root]

	while (stack.length) {
		const dir = stack.pop()!
		let entries

		try {
			entries = await Globerator.from("*", { cwd: dir, withFileTypes: true, onlyFiles: false }).toArray()
		} catch {
			// A workspace absent from this checkout contributes no file rather than throwing.
			// The caller's emptiness check catches a list that's wrong in total.
			continue
		}

		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (!SKIP_DIRECTORIES.has(entry.name)) {
					stack.push(dir(entry.name))
				}

				continue
			}

			if (!SOURCE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) continue

			count++

			const full = dir(entry.name)
			const { mtimeMs } = await statPath(full)

			if (mtimeMs > newest) {
				newest = mtimeMs
				newestPath = full.toString()
			}
		}
	}

	return { mtimeMs: newest, path: newestPath, count }
}

/**
 * Fingerprint the source an engine depends on.
 *
 * @throws If the walk found no source files at all — see {@link TreeFingerprint.filesWalked}.
 */
export async function computeTreeFingerprint(repoRoot: PathBuilderLike): Promise<TreeFingerprint> {
	let newestMtimeMs = 0
	let newestPath: string | null = null
	let filesWalked = 0

	for (const workspace of FINGERPRINTED_WORKSPACES) {
		const result = await newestSourceMtime(resolvePathBuilder(repoRoot, workspace))

		filesWalked += result.count

		if (result.mtimeMs > newestMtimeMs) {
			newestMtimeMs = result.mtimeMs
			newestPath = result.path
		}
	}

	if (filesWalked === 0) {
		throw new Error(
			`tree fingerprint: walked 0 source files under ${repoRoot}. ` +
				`A fingerprint over nothing matches every other fingerprint over nothing, which would silently disable ` +
				`the staleness guard rather than report it.`
		)
	}

	const head = await gitHead(repoRoot).catch(() => "")
	const statusLines = await workingTreeStatus(repoRoot).catch(() => [])
	const dirtyFiles = statusLines.map((line) => line.slice(3).trim())

	const digest = sha256Hex(`${head}\n${newestMtimeMs}\n${filesWalked}\n${dirtyFiles.join("\n")}`).slice(0, 16)

	return { digest, gitHead: head, dirtyFiles, newestMtimeMs, newestPath, filesWalked }
}

/**
 * The message a tool returns when the process's imported modules predate
 * the current source: restarting the process is the only permitted response
 * and this message must not offer another, because Node cannot evict an imported module
 * and an in-process reload would report the new fingerprint over the old code.
 * To A/B a source change, run each arm in its own process.
 */
export function staleEngineMessage(engineFingerprint: TreeFingerprint, current: TreeFingerprint): string {
	const changed = current.newestPath ? ` Newest source: ${current.newestPath}.` : ""

	return (
		`This process imported tree ${engineFingerprint.digest}; the working tree is now ${current.digest}.` +
		`${changed} Node cannot evict an imported module, so this process can only serve the old code. ` +
		"Call `mwdev_restart` and re-run — it re-forks the worker with a fresh module graph; `reload` cannot help, " +
		"because it rebuilds sessions around the same already-imported modules. To compare a source change, run each " +
		"arm in a separate process."
	)
}
