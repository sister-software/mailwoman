// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Bounded LRU cache for decoded 3D landmark meshes with entry-count and GPU byte limits.
 */

/**
 * Default entry-count upper bound when no explicit budget overrides it.
 */
export const LANDMARK_MODEL_CACHE_LIMIT = 8

/**
 * Default GPU buffer byte budget (32 MiB) for resident landmark meshes.
 */
export const DEFAULT_LANDMARK_GPU_BUDGET_BYTES = 32 * 1024 * 1024

interface CacheEntry<TMesh> {
	mesh: TMesh | null
	bytes: number
}

export class LandmarkModelCache<TMesh> {
	readonly #maxEntries: number
	readonly #maxBytes: number
	readonly #onEvict: ((id: string, mesh: TMesh) => void) | undefined
	readonly #entries = new Map<string, CacheEntry<TMesh>>()
	#totalBytes = 0

	constructor(
		maxEntries: number = LANDMARK_MODEL_CACHE_LIMIT,
		maxBytes: number = DEFAULT_LANDMARK_GPU_BUDGET_BYTES,
		onEvict?: (id: string, mesh: TMesh) => void
	) {
		this.#maxEntries = Math.max(1, Math.floor(maxEntries))
		this.#maxBytes = Math.max(1, Math.floor(maxBytes))
		this.#onEvict = onEvict
	}

	get size(): number {
		return this.#entries.size
	}

	get totalBytes(): number {
		return this.#totalBytes
	}

	has(id: string): boolean {
		return this.#entries.has(id)
	}

	get(id: string): TMesh | null | undefined {
		return this.#entries.get(id)?.mesh
	}

	markLoading(id: string): void {
		const prev = this.#entries.get(id)

		if (prev) {
			this.#totalBytes -= prev.bytes
			this.#entries.delete(id)
		}

		this.#entries.set(id, { mesh: null, bytes: 0 })
	}

	touch(id: string): void {
		const entry = this.#entries.get(id)

		if (entry === undefined) return
		this.#entries.delete(id)
		this.#entries.set(id, entry)
	}

	delete(id: string): TMesh | null | undefined {
		const entry = this.#entries.get(id)

		if (entry === undefined) return undefined
		this.#totalBytes -= entry.bytes
		this.#entries.delete(id)

		return entry.mesh
	}

	setLoaded(id: string, mesh: TMesh, protectedIDs?: ReadonlySet<string>, byteSize = 0): string[] {
		const prev = this.#entries.get(id)

		if (prev) {
			this.#totalBytes -= prev.bytes
			this.#entries.delete(id)
		}

		const safeBytes = Math.max(0, Math.floor(byteSize))
		this.#entries.set(id, { mesh, bytes: safeBytes })
		this.#totalBytes += safeBytes

		return this.evictOverflow(protectedIDs)
	}

	evictOverflow(protectedIDs?: ReadonlySet<string>): string[] {
		const evicted: string[] = []

		for (const [id, entry] of this.#entries) {
			if (this.#entries.size <= this.#maxEntries && this.#totalBytes <= this.#maxBytes) break

			if (protectedIDs?.has(id)) continue

			this.#totalBytes -= entry.bytes
			this.#entries.delete(id)
			evicted.push(id)

			if (entry.mesh !== null) {
				this.#onEvict?.(id, entry.mesh)
			}
		}

		return evicted
	}

	clear(): void {
		this.#entries.clear()
		this.#totalBytes = 0
	}
}
