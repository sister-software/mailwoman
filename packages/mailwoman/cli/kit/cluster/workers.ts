// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Default worker count for `mailwoman serve`.
 *
 *   On a 16-core host, geocoding throughput peaked at 8 workers (13, 26, 44, 55, and 51
 *   rows/s at 1, 2, 4, 8, and 12 workers; `docs/engineering/reference/performance.mdx`).
 *   Each worker holds roughly 600 MB of model and SQLite state.
 *
 *   The shared gazetteer also needs operating-system page cache headroom.
 *   The default therefore budgets 4 GiB of host RAM per worker.
 */

import { availableParallelism, totalMemoryBytes } from "@mailwoman/core/utils/system"

/**
 * Peak worker count before SQLite I/O contention lowers aggregate geocoding throughput.
 */
export const MAX_DEFAULT_SERVE_WORKERS = 8

/**
 * Host memory budgeted per default worker, leaving headroom for the SQLite page cache.
 */
export const SERVE_MEMORY_BUDGET_PER_WORKER_BYTES = 4 * 1024 ** 3

/**
 * Compute the default cluster worker count from host CPU parallelism and total memory.
 */
export function defaultServeWorkers(
	cpus: number = availableParallelism(),
	totalMemory: number = totalMemoryBytes()
): number {
	const safeCPUs = Math.max(1, Math.floor(cpus))
	const byMemory = Math.max(1, Math.floor(totalMemory / SERVE_MEMORY_BUDGET_PER_WORKER_BYTES))

	return Math.max(1, Math.min(MAX_DEFAULT_SERVE_WORKERS, safeCPUs, byMemory))
}
