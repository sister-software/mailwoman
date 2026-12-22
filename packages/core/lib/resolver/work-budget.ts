// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Deterministic counter-based per-request work budgets for Node, WASM, and Workers.
 *
 * Truncation depends on integer counters rather than wall-clock time.
 * Identical inputs yield identical candidates and usage counts regardless of latency.
 */

/**
 * Counter ceilings enforced across one geocode or resolver request.
 *
 * @public
 */
export interface WorkBudget {
	/**
	 * Maximum SQLite statements executed before subsequent statements return empty rows.
	 */
	readonly maxQueries: number

	/**
	 * Maximum cumulative rows scanned across executed statements before further queries stop.
	 */
	readonly maxRowsScanned: number

	/**
	 * Maximum uncached HTTP or R2 `Range` fetches before remote page reads stop.
	 */
	readonly maxRangeFetches: number

	/**
	 * Maximum secondary recovery or fallback passes executed after the primary lookup pass.
	 */
	readonly maxFallbackPasses: number
}

/**
 * Deterministic work counters captured for one request.
 *
 * @public
 */
export interface WorkBudgetUsage {
	/**
	 * SQLite statements admitted and executed under this budget.
	 */
	readonly queries: number

	/**
	 * Cumulative rows returned across admitted statements.
	 */
	readonly rowsScanned: number

	/**
	 * Uncached HTTP or R2 `Range` fetches admitted under this budget.
	 */
	readonly rangeFetches: number

	/**
	 * Secondary fallback passes admitted under this budget.
	 */
	readonly fallbackPasses: number

	/**
	 * True when any counter ceiling stopped further queries, range fetches, or fallback passes.
	 */
	readonly truncated: boolean

	/**
	 * Alias of {@link truncated} matching trace and response telemetry naming.
	 */
	readonly budgetTruncated: boolean
}

/**
 * Default per-request work budget for Node.js runtimes.
 *
 * @public
 */
export const WORK_BUDGET_NODE_DEFAULT: WorkBudget = Object.freeze({
	maxQueries: 64,
	maxRowsScanned: 50_000,
	maxRangeFetches: 128,
	maxFallbackPasses: 8,
})

/**
 * Default per-request work budget for Cloudflare Workers aligned with Worker subrequest and CPU caps.
 *
 * @public
 */
export const WORK_BUDGET_WORKER_DEFAULT: WorkBudget = Object.freeze({
	maxQueries: 24,
	maxRowsScanned: 10_000,
	maxRangeFetches: 32,
	maxFallbackPasses: 4,
})

/**
 * Unbounded work budget for offline audit or batch tools that explicitly opt out of truncation.
 *
 * @public
 */
export const WORK_BUDGET_UNLIMITED: WorkBudget = Object.freeze({
	maxQueries: Number.MAX_SAFE_INTEGER,
	maxRowsScanned: Number.MAX_SAFE_INTEGER,
	maxRangeFetches: Number.MAX_SAFE_INTEGER,
	maxFallbackPasses: Number.MAX_SAFE_INTEGER,
})

function normalizeLimit(value: number): number {
	if (Number.isNaN(value) || value <= 0) return 0

	if (!Number.isFinite(value)) return Number.MAX_SAFE_INTEGER

	return Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(value))
}

function freezeBudget(budget: WorkBudget): WorkBudget {
	return Object.freeze({
		maxQueries: normalizeLimit(budget.maxQueries),
		maxRowsScanned: normalizeLimit(budget.maxRowsScanned),
		maxRangeFetches: normalizeLimit(budget.maxRangeFetches),
		maxFallbackPasses: normalizeLimit(budget.maxFallbackPasses),
	})
}

/**
 * Mutable per-request counter tracker enforcing a {@link WorkBudget}.
 *
 * None of its methods consult a system clock.
 *
 * @public
 */
export class WorkBudgetTracker {
	readonly #limits: WorkBudget
	#queries = 0
	#rowsScanned = 0
	#rangeFetches = 0
	#fallbackPasses = 0
	#truncated = false

	constructor(budget: WorkBudget = WORK_BUDGET_NODE_DEFAULT) {
		this.#limits = freezeBudget(budget)
	}

	/**
	 * The immutable counter limits enforced by this tracker.
	 */
	get limits(): WorkBudget {
		return this.#limits
	}

	/**
	 * True once any counter ceiling stopped work or scanned rows exceeded `maxRowsScanned`.
	 */
	get truncated(): boolean {
		return this.#truncated
	}

	/**
	 * Records one query attempt and returns whether the statement may execute.
	 *
	 * Returns `false` and marks the tracker truncated when `maxQueries` or `maxRowsScanned` is spent.
	 */
	allowQuery(): boolean {
		if (this.#queries >= this.#limits.maxQueries || this.#rowsScanned >= this.#limits.maxRowsScanned) {
			this.#truncated = true

			return false
		}

		this.#queries += 1

		return true
	}

	/**
	 * Charges `count` returned rows against `maxRowsScanned`.
	 *
	 * Marks the tracker truncated when cumulative scanned rows exceed `maxRowsScanned`.
	 */
	recordRows(count: number): void {
		if (!Number.isFinite(count) || count <= 0) return

		this.#rowsScanned += Math.trunc(count)

		if (this.#rowsScanned > this.#limits.maxRowsScanned) {
			this.#truncated = true
		}
	}

	/**
	 * Records one uncached HTTP or R2 range fetch and returns whether the fetch may proceed.
	 *
	 * Returns `false` and marks the tracker truncated when `maxRangeFetches` is exhausted.
	 */
	allowRangeFetch(): boolean {
		if (this.#rangeFetches >= this.#limits.maxRangeFetches) {
			this.#truncated = true

			return false
		}

		this.#rangeFetches += 1

		return true
	}

	/**
	 * Records one secondary fallback pass and returns whether the pass may start.
	 *
	 * Returns `false` and marks the tracker truncated when `maxFallbackPasses` is exhausted
	 * or when query, row, or range-fetch budgets are already spent.
	 */
	allowFallbackPass(): boolean {
		if (this.isSpent() || this.#fallbackPasses >= this.#limits.maxFallbackPasses) {
			this.#truncated = true

			return false
		}

		this.#fallbackPasses += 1

		return true
	}

	/**
	 * Returns whether any cumulative query, row-scan, or range-fetch ceiling is exhausted.
	 */
	isSpent(): boolean {
		return (
			this.#queries >= this.#limits.maxQueries ||
			this.#rowsScanned >= this.#limits.maxRowsScanned ||
			this.#rangeFetches >= this.#limits.maxRangeFetches
		)
	}

	/**
	 * Returns the count of additional rows that may be scanned before `maxRowsScanned`.
	 */
	remainingRows(): number {
		return Math.max(0, this.#limits.maxRowsScanned - this.#rowsScanned)
	}

	/**
	 * Returns the count of additional uncached range fetches allowed before `maxRangeFetches`.
	 */
	remainingRangeFetches(): number {
		return Math.max(0, this.#limits.maxRangeFetches - this.#rangeFetches)
	}

	/**
	 * Marks the tracker truncated when a remote worker stops a read at its counter boundary.
	 */
	markTruncated(): void {
		this.#truncated = true
	}

	/**
	 * Returns an immutable point-in-time snapshot of all work counters.
	 */
	snapshot(): WorkBudgetUsage {
		return {
			queries: this.#queries,
			rowsScanned: this.#rowsScanned,
			rangeFetches: this.#rangeFetches,
			fallbackPasses: this.#fallbackPasses,
			truncated: this.#truncated,
			budgetTruncated: this.#truncated,
		}
	}
}

/**
 * Returns `budget` when it is a {@link WorkBudgetTracker}, or constructs a fresh tracker.
 *
 * @public
 */
export function resolveWorkBudgetTracker(
	budget: WorkBudget | WorkBudgetTracker | undefined,
	defaultBudget: WorkBudget = WORK_BUDGET_NODE_DEFAULT
): WorkBudgetTracker {
	if (budget instanceof WorkBudgetTracker) return budget

	return new WorkBudgetTracker(budget ?? defaultBudget)
}
