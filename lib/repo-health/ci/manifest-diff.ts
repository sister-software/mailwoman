// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Classifies diffs to workspace `package.json` manifests and `yarn.lock` so `ci-scope`
 * can scope workspace-local edits to their owning workspaces and transitive consumers
 * while keeping packaging, governance, and external lockfile resolution changes on full scope.
 */

import { isPlainObject } from "@mailwoman/core/values/objects"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { GitClient } from "@mailwoman/platform-node/repo/git"
import { canonicalJSON, parseJSONStrict } from "@mailwoman/sdk/values/json"
import { resolvePath } from "path-ts"
import { TextSpliterator } from "spliterator"

interface WorkspaceIdentity {
	name: string
	directory: string
}

/**
 * Classification result for one changed manifest or lockfile path.
 */
export interface ManifestDiffDecision {
	/**
	 * Workspace names selected by a scoped edit.
	 * Empty when `fullReason` is set.
	 */
	workspaces: string[]
	/**
	 * Reason the edit requires every suite, or `null` when it stays scoped to `workspaces`.
	 */
	fullReason: string | null
}

/**
 * Per-file diff classifications for changed workspace `package.json` manifests and `yarn.lock`.
 * Keyed by repository-relative path.
 */
export type ManifestDiffMap = Readonly<Record<string, ManifestDiffDecision>>

/**
 * Top-level `package.json` keys whose changes stay inside the owning workspace
 * and its transitive consumers.
 *
 * Repository-wide tests outside a workspace's consumer graph read `repository`
 * (`workspace-repository.test.ts`), `license` (`license-expressions.test.ts`), and packaging fields
 * (`files`, `mailwoman`, `version`, `private`, `publishConfig`, `bin`, `man`, `engines`, and `type`).
 * Any key outside this set forces `full: true`.
 */
const WORKSPACE_LOCAL_MANIFEST_FIELDS = new Set([
	"scripts",
	"dependencies",
	"devDependencies",
	"peerDependencies",
	"peerDependenciesMeta",
	"optionalDependencies",
	"exports",
	"imports",
	"sideEffects",
	"browserslist",
	"description",
	"keywords",
	"homepage",
	"bugs",
	"contributors",
])

/**
 * Maximum buffer for `git show` reads of `yarn.lock` and manifests.
 */
const BLOB_MAX_BUFFER = 64 * 1024 * 1024

const RESOLUTION_LINE = /^  resolution: "([^"]+)"$/u
const WORKSPACE_RESOLUTION = /^(@[^/@]+\/[^/@]+|[^/@]+)@workspace:(.+)$/u

function parseManifestObject(text: string): Record<string, unknown> | null {
	try {
		const parsed = parseJSONStrict<unknown>(text)

		return isPlainObject(parsed) ? parsed : null
	} catch {
		return null
	}
}

/**
 * Classifies a diff to one workspace's `package.json` by comparing its base and head revisions.
 *
 * A change stays scoped to `workspace.name` when both revisions exist, parse as JSON objects,
 * keep `workspace.name`, and modify only keys in {@linkcode WORKSPACE_LOCAL_MANIFEST_FIELDS}.
 */
export function classifyManifestDiff(
	file: string,
	workspace: WorkspaceIdentity,
	baseText: string | null,
	headText: string | null
): ManifestDiffDecision {
	if (baseText == null) {
		return {
			workspaces: [],
			fullReason: `The change to ${file} requires every suite because the manifest was added.`,
		}
	}

	if (headText == null) {
		return {
			workspaces: [],
			fullReason: `The change to ${file} requires every suite because the manifest was removed.`,
		}
	}

	const baseObject = parseManifestObject(baseText)
	const headObject = parseManifestObject(headText)

	if (!baseObject || !headObject) {
		return {
			workspaces: [],
			fullReason: `The change to ${file} requires every suite because the manifest is not a JSON object.`,
		}
	}

	if (baseObject["name"] !== workspace.name || headObject["name"] !== workspace.name) {
		return {
			workspaces: [],
			fullReason: `The change to ${file} requires every suite because the workspace name changed.`,
		}
	}

	const keys = [...new Set([...Object.keys(baseObject), ...Object.keys(headObject)])].toSorted()
	const disallowed: string[] = []

	for (const key of keys) {
		const hasBase = Object.hasOwn(baseObject, key)
		const hasHead = Object.hasOwn(headObject, key)

		if (hasBase === hasHead && canonicalJSON(baseObject[key]) === canonicalJSON(headObject[key])) continue

		if (!WORKSPACE_LOCAL_MANIFEST_FIELDS.has(key)) {
			disallowed.push(key)
		}
	}

	if (disallowed.length) {
		return {
			workspaces: [],
			fullReason: `The change to ${file} requires every suite because it changed ${disallowed.join(", ")}.`,
		}
	}

	return { workspaces: [workspace.name], fullReason: null }
}

interface ParsedLockStanza {
	key: string
	text: string
	resolution: string | null
}

type ParseYarnLockResult = { ok: true; stanzas: Map<string, ParsedLockStanza> } | { ok: false; reason: string }

function parseYarnLockStanzas(text: string): ParseYarnLockResult {
	const rawStanzas: Array<{ header: string; lines: string[]; resolution: string | null }> = []
	let current: { header: string; lines: string[]; resolution: string | null } | null = null

	for (const rawLine of TextSpliterator.from(text, { trim: false })) {
		const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine

		if (!line.length || line.startsWith("#")) continue

		if (line.startsWith(" ") || line.startsWith("\t")) {
			if (!current) {
				return { ok: false, reason: "an indented line appeared before any stanza" }
			}

			current.lines.push(line)

			const match = RESOLUTION_LINE.exec(line)

			if (match) {
				current.resolution = match[1]!
			}

			continue
		}

		if (!line.endsWith(":")) {
			return { ok: false, reason: `unrecognized top-level line "${line}"` }
		}

		current = { header: line, lines: [line], resolution: null }
		rawStanzas.push(current)
	}

	const stanzas = new Map<string, ParsedLockStanza>()

	for (const stanza of rawStanzas) {
		const key = stanza.resolution ?? stanza.header

		if (stanzas.has(key)) {
			return { ok: false, reason: `duplicate stanza key "${key}"` }
		}

		stanzas.set(key, {
			key,
			text: stanza.lines.join("\n"),
			resolution: stanza.resolution,
		})
	}

	return { ok: true, stanzas }
}

/**
 * Classifies a diff to `yarn.lock` by comparing base and head lockfile stanzas.
 *
 * A change stays scoped only when every modified stanza is a non-root workspace
 * stanza whose `<name>@workspace:<directory>` resolution exists in both revisions
 * and matches a workspace in `workspaces`.
 * Any change to `__metadata`, an external npm stanza, the root workspace stanza,
 * or a newly added or removed stanza selects every suite.
 */
export function classifyYarnLockDiff(
	workspaces: readonly WorkspaceIdentity[],
	baseText: string | null,
	headText: string | null
): ManifestDiffDecision {
	if (baseText == null || headText == null) {
		return {
			workspaces: [],
			fullReason: "The change to yarn.lock requires every suite because one revision is absent.",
		}
	}

	const baseParsed = parseYarnLockStanzas(baseText)

	if (!baseParsed.ok) {
		return {
			workspaces: [],
			fullReason: `The change to yarn.lock requires every suite because base parsing failed (${baseParsed.reason}).`,
		}
	}

	const headParsed = parseYarnLockStanzas(headText)

	if (!headParsed.ok) {
		return {
			workspaces: [],
			fullReason: `The change to yarn.lock requires every suite because head parsing failed (${headParsed.reason}).`,
		}
	}

	const byDirectory = new Map(workspaces.map((workspace) => [workspace.directory, workspace.name]))
	const allKeys = [...new Set([...baseParsed.stanzas.keys(), ...headParsed.stanzas.keys()])].toSorted()
	const affected = new Set<string>()

	for (const key of allKeys) {
		const baseStanza = baseParsed.stanzas.get(key)
		const headStanza = headParsed.stanzas.get(key)

		if (baseStanza && headStanza && baseStanza.text === headStanza.text) continue

		if (!baseStanza || !headStanza) {
			return {
				workspaces: [],
				fullReason: `The change to yarn.lock requires every suite because stanza ${key} was ${baseStanza ? "removed" : "added"}.`,
			}
		}

		const workspaceMatch = headStanza.resolution ? WORKSPACE_RESOLUTION.exec(headStanza.resolution) : null

		if (!workspaceMatch) {
			return {
				workspaces: [],
				fullReason: `The change to yarn.lock requires every suite because non-workspace stanza ${key} changed.`,
			}
		}

		const [, name, directory] = workspaceMatch

		if (directory === ".") {
			return {
				workspaces: [],
				fullReason: "The change to yarn.lock requires every suite because the root workspace stanza changed.",
			}
		}

		if (byDirectory.get(directory!) !== name) {
			return {
				workspaces: [],
				fullReason: `The change to yarn.lock requires every suite because workspace stanza ${key} does not match a known workspace.`,
			}
		}

		affected.add(name!)
	}

	return { workspaces: [...affected].toSorted(), fullReason: null }
}

/**
 * Inputs for reading and classifying changed workspace manifests and `yarn.lock` from git.
 */
export interface InspectManifestDiffsOptions {
	root: string
	workspaces: readonly WorkspaceIdentity[]
	changed: readonly string[]
	baseRef: string
	/**
	 * Git commit or ref for the head revision, or `null` to read the working tree on disk.
	 */
	headRef: string | null
}

async function readBlobAtRef(client: GitClient, revision: string, file: string): Promise<string | null> {
	const listing = await client.read(["ls-tree", "-z", revision, "--", file])

	if (!listing.length) return null

	return client.read(["show", `${revision}:${file}`], { maxBuffer: BLOB_MAX_BUFFER, trim: false })
}

async function readHeadContent(
	client: GitClient,
	root: string,
	headRef: string | null,
	file: string
): Promise<string | null> {
	if (headRef != null) {
		return readBlobAtRef(client, headRef, file)
	}

	const absolutePath = resolvePath(root, file)

	if (!(await pathExists(absolutePath))) return null

	return readLocalTextFile(absolutePath)
}

/**
 * Reads base and head revisions of `yarn.lock` and changed workspace `package.json`
 * files and classifies each diff.
 *
 * Uses `git merge-base <baseRef> <headRef ?? HEAD>` as the base revision so three-dot diffs
 * (`base...head`) compare against the branch fork point and ignore unrelated commits on `baseRef`.
 */
export async function inspectManifestDiffs(options: InspectManifestDiffsOptions): Promise<ManifestDiffMap> {
	const manifestByPath = new Map(
		options.workspaces.map((workspace) => [`${workspace.directory}/package.json`, workspace])
	)

	const changedManifests = options.changed.filter((file) => manifestByPath.has(file))
	const lockfileChanged = options.changed.includes("yarn.lock")

	if (!changedManifests.length && !lockfileChanged) {
		return {}
	}

	await using client = new GitClient({ cwd: options.root })
	const mergeBase = await client.read(["merge-base", options.baseRef, options.headRef ?? "HEAD"])
	const entries: Array<[string, ManifestDiffDecision]> = []

	for (const file of changedManifests) {
		const workspace = manifestByPath.get(file)!

		const [baseText, headText] = await Promise.all([
			readBlobAtRef(client, mergeBase, file),
			readHeadContent(client, options.root, options.headRef, file),
		])

		entries.push([file, classifyManifestDiff(file, workspace, baseText, headText)])
	}

	if (lockfileChanged) {
		const [baseText, headText] = await Promise.all([
			readBlobAtRef(client, mergeBase, "yarn.lock"),
			readHeadContent(client, options.root, options.headRef, "yarn.lock"),
		])

		entries.push(["yarn.lock", classifyYarnLockDiff(options.workspaces, baseText, headText)])
	}

	return Object.fromEntries(entries)
}
