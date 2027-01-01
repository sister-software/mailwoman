// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Resolves module specifiers against the checkout, or against an overlay where a planned move has already
 *   happened.
 *
 *   The host reports every `out/` path as absent. Subpath maps list `types` first, so a built checkout would otherwise
 *   resolve to `.d.ts` files emitted from the old paths.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { isFile } from "@mailwoman/platform-node/fs/readers/stat"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { dirname, resolvePath } from "path-ts"
import { type FileSystemCallbacks, serverFS } from "typescript/fs"
import { API, ModuleKind, ModuleResolutionKind, type RawCompilerOptions } from "typescript/sync"

import type { ModuleMove } from "#repo-health/move/types"

/**
 * These options match the workspaces' `tsconfig.json` so that resolution agrees with `tsc`.
 */
const RESOLUTION_OPTIONS: RawCompilerOptions = {
	module: ModuleKind.NodeNext,
	moduleResolution: ModuleResolutionKind.NodeNext,
	allowImportingTsExtensions: true,
}

const BUILD_OUTPUT = /(?:^|\/)out\//u

/**
 * Resolves specifiers to repo-relative source files.
 */
export interface MoveResolver extends Disposable {
	/**
	 * Returns the repo-relative file that `specifier` resolves to from the repo-relative
	 * `containingFile`, or `undefined` when it doesn't resolve.
	 */
	resolve(specifier: string, containingFile: string): string | undefined
}

/**
 * Maps `<repoRoot>/node_modules/<pkgName>` to `<repoRoot>/<pkgDir>` for each package directory
 * touched by `moves` or `contents`, so overlay checks match paths reached through workspace symlinks.
 */
async function collectPackageLinks(
	repoRoot: string,
	moves: readonly ModuleMove[],
	contents: ReadonlyMap<string, string>
): Promise<Array<readonly [linkPrefix: string, targetDir: string]>> {
	const checkedDirs = new Set<string>()
	const links = new Map<string, string>()

	const candidates = [...moves.flatMap((move) => [move.from, move.to]), ...contents.keys()]

	for (const candidate of candidates) {
		let dir = dirname(candidate)

		while (dir && dir !== "." && !checkedDirs.has(dir)) {
			checkedDirs.add(dir)

			const manifestPath = resolvePath(repoRoot, dir, "package.json")

			if (await isFile(manifestPath)) {
				const manifest = await readPackageJSON(manifestPath).catch(() => null)

				if (manifest?.name) {
					links.set(resolvePath(repoRoot, "node_modules", manifest.name), resolvePath(repoRoot, dir))
				}

				break
			}

			const parent = dirname(dir)

			if (parent === dir) break

			dir = parent
		}
	}

	return [...links].toSorted((a, b) => b[0].length - a[0].length)
}

/**
 * Creates a resolver that sees the tree as though `moves` had already happened.
 *
 * With no moves, the resolver reads the checkout as it stands.
 *
 * `contents` overrides file text by repo-relative path.
 * Callers pass the rewritten manifests here, because a subpath key keeps its name
 * after a move while its target changes.
 */
export async function createMoveResolver(
	repoRoot: string,
	moves: readonly ModuleMove[] = [],
	contents: ReadonlyMap<string, string> = new Map()
): Promise<MoveResolver> {
	const absolute = (path: string): string => resolvePath(repoRoot, path)
	const origins = new Map(moves.map((move) => [absolute(move.to), absolute(move.from)]))
	const removed = new Set(moves.map((move) => absolute(move.from)))
	const directories = new Set<string>()

	for (const move of moves) {
		const segments = move.to.split("/")

		for (let depth = 1; depth < segments.length; depth++) {
			directories.add(absolute(segments.slice(0, depth).join("/")))
		}
	}

	const overridden = new Map([...contents].map(([path, text]) => [absolute(path), text]))

	const originTexts = new Map(
		await Promise.all(
			[...origins].map(async ([destination, origin]) => [destination, await readLocalTextFile(origin)] as const)
		)
	)

	const packageLinks = moves.length || contents.size ? await collectPackageLinks(repoRoot, moves, contents) : []

	/**
	 * Converts a path through a workspace `node_modules` symlink to its real path,
	 * so it matches the overlay keys even when the moved file doesn't yet exist on disk.
	 */
	const canonical = (path: string): string => {
		if (!packageLinks.length || !path.includes("/node_modules/")) return path

		for (const [linkPrefix, targetDir] of packageLinks) {
			if (path === linkPrefix) return targetDir

			if (path.startsWith(`${linkPrefix}/`)) return `${targetDir}${path.slice(linkPrefix.length)}`
		}

		return path
	}

	const fs: FileSystemCallbacks = {
		fileExists: (path) => {
			const real = canonical(path)

			if (origins.has(real)) return true

			if (removed.has(real) || BUILD_OUTPUT.test(real)) return false

			return serverFS.useOS
		},
		readFile: (path) => {
			const real = canonical(path)

			if (overridden.has(real)) return overridden.get(real)

			if (originTexts.has(real)) return originTexts.get(real)

			if (removed.has(real) || BUILD_OUTPUT.test(real)) return undefined

			return serverFS.useOS
		},
		directoryExists: (path) => {
			const real = canonical(path)

			if (directories.has(real)) return true

			if (BUILD_OUTPUT.test(`${real}/`)) return false

			return serverFS.useOS
		},
		realpath: (path) => {
			const real = canonical(path)

			if (origins.has(real) || directories.has(real)) return real

			return serverFS.useOS
		},
		stat: serverFS.fakeStat,
		getAccessibleEntries: serverFS.useOS,
		writeFile: serverFS.noop,
		removeFile: serverFS.noop,
	}

	const api = new API({ cwd: repoRoot, fs })
	const resolver = api.createModuleResolver(RESOLUTION_OPTIONS)
	const answers = new Map<string, Map<string, string | undefined>>()

	return {
		resolve(specifier, containingFile) {
			let answered = answers.get(containingFile)

			if (!answered) {
				answered = new Map<string, string | undefined>()

				answers.set(containingFile, answered)
			}

			if (answered.has(specifier)) return answered.get(specifier)

			const resolved = resolver.resolveModuleName(specifier, dirname(absolute(containingFile)), ModuleKind.ESNext)
				.resolvedModule?.resolvedFileName

			const source = resolved?.startsWith(`${repoRoot}/`) ? resolved.slice(repoRoot.length + 1) : resolved

			answered.set(specifier, source)

			return source
		},
		[Symbol.dispose]() {
			resolver.dispose()
			api.close()
		},
	}
}
