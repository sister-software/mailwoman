// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bounded LRU cache for decoded 3D landmark meshes in `<Scene3D>`.
 *
 * When unused meshes leave the cache, `<Scene3D>` omits their `SimpleMeshLayer` on the
 * next frame so deck.gl disposes their WebGL vertex buffers and CPU typed arrays.
 */

/**
 * Default upper bound on decoded GLB landmark meshes kept resident in `<Scene3D>`.
 */
export const LANDMARK_MODEL_CACHE_LIMIT = 8

export class LandmarkModelCache<TMesh> {
	readonly #maxEntries: number
	readonly #entries = new Map<string, TMesh | null>()

	constructor(maxEntries: number = LANDMARK_MODEL_CACHE_LIMIT) {
		this.#maxEntries = Math.max(1, Math.floor(maxEntries))
	}

	get size(): number {
		return this.#entries.size
	}

	has(id: string): boolean {
		return this.#entries.has(id)
	}

	get(id: string): TMesh | null | undefined {
		return this.#entries.get(id)
	}

	markLoading(id: string): void {
		this.#entries.delete(id)
		this.#entries.set(id, null)
	}

	touch(id: string): void {
		const value = this.#entries.get(id)

		if (value === undefined) return
		this.#entries.delete(id)
		this.#entries.set(id, value)
	}

	setLoaded(id: string, mesh: TMesh, protectedIDs?: ReadonlySet<string>): string[] {
		this.#entries.delete(id)
		this.#entries.set(id, mesh)

		return this.evictOverflow(protectedIDs)
	}

	evictOverflow(protectedIDs?: ReadonlySet<string>): string[] {
		const evicted: string[] = []

		for (const id of this.#entries.keys()) {
			if (this.#entries.size <= this.#maxEntries) break

			if (protectedIDs?.has(id)) continue

			this.#entries.delete(id)
			evicted.push(id)
		}

		return evicted
	}

	clear(): void {
		this.#entries.clear()
	}
}
