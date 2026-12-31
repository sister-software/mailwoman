// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test, vi } from "vitest"

import {
	resolveWorkBudgetTracker,
	WORK_BUDGET_NODE_DEFAULT,
	WORK_BUDGET_UNLIMITED,
	WORK_BUDGET_WORKER_DEFAULT,
	type WorkBudget,
	WorkBudgetTracker,
} from "#resolver/work-budget"

describe("WorkBudget presets", () => {
	test("exports frozen presets with expected counter ceilings", () => {
		expect(Object.isFrozen(WORK_BUDGET_NODE_DEFAULT)).toBe(true)
		expect(Object.isFrozen(WORK_BUDGET_WORKER_DEFAULT)).toBe(true)
		expect(Object.isFrozen(WORK_BUDGET_UNLIMITED)).toBe(true)

		expect(WORK_BUDGET_NODE_DEFAULT).toEqual({
			maxQueries: 64,
			maxRowsScanned: 50_000,
			maxRangeFetches: 128,
			maxFallbackPasses: 8,
		})

		expect(WORK_BUDGET_WORKER_DEFAULT).toEqual({
			maxQueries: 24,
			maxRowsScanned: 10_000,
			maxRangeFetches: 32,
			maxFallbackPasses: 4,
		})

		expect(WORK_BUDGET_UNLIMITED).toEqual({
			maxQueries: Number.MAX_SAFE_INTEGER,
			maxRowsScanned: Number.MAX_SAFE_INTEGER,
			maxRangeFetches: Number.MAX_SAFE_INTEGER,
			maxFallbackPasses: Number.MAX_SAFE_INTEGER,
		})
	})
})

describe("WorkBudgetTracker", () => {
	test("enforces exact query boundary without consulting clocks", () => {
		const dateNowSpy = vi.spyOn(Date, "now")
		const perfNowSpy = vi.spyOn(performance, "now")

		try {
			const tracker = new WorkBudgetTracker({
				maxQueries: 2,
				maxRowsScanned: 100,
				maxRangeFetches: 4,
				maxFallbackPasses: 2,
			})

			expect(tracker.allowQuery()).toBe(true)
			expect(tracker.allowQuery()).toBe(true)
			expect(tracker.isSpent()).toBe(true)
			expect(tracker.truncated).toBe(false)

			expect(tracker.allowQuery()).toBe(false)
			expect(tracker.truncated).toBe(true)
			expect(tracker.isTruncated()).toBe(true)
			expect(tracker.hasDeniedRead()).toBe(true)
			expect(tracker.deniedReads).toBe(1)

			expect(tracker.snapshot()).toEqual({
				queries: 2,
				rowsScanned: 0,
				rangeFetches: 0,
				fallbackPasses: 0,
				truncated: true,
				budgetTruncated: true,
				firstDeniedOperation: "query",
			})

			expect(dateNowSpy).not.toHaveBeenCalled()
			expect(perfNowSpy).not.toHaveBeenCalled()
		} finally {
			dateNowSpy.mockRestore()
			perfNowSpy.mockRestore()
		}
	})

	test("tracks scanned rows, remainingRows, and row-cap exhaustion", () => {
		const tracker = new WorkBudgetTracker({
			maxQueries: 10,
			maxRowsScanned: 50,
			maxRangeFetches: 10,
			maxFallbackPasses: 4,
		})

		expect(tracker.remainingRows()).toBe(50)
		expect(tracker.allowQuery()).toBe(true)
		tracker.recordRows(30)
		expect(tracker.remainingRows()).toBe(20)
		expect(tracker.isSpent()).toBe(false)
		expect(tracker.truncated).toBe(false)

		// Negative or zero counts do not reduce scanned rows.
		tracker.recordRows(0)
		tracker.recordRows(-5)
		expect(tracker.remainingRows()).toBe(20)

		expect(tracker.allowQuery()).toBe(true)
		tracker.recordRows(20)
		expect(tracker.remainingRows()).toBe(0)
		expect(tracker.isSpent()).toBe(true)
		expect(tracker.truncated).toBe(false)

		// Any subsequent query stops and marks truncated.
		expect(tracker.allowQuery()).toBe(false)
		expect(tracker.truncated).toBe(true)

		expect(tracker.snapshot()).toEqual({
			queries: 2,
			rowsScanned: 50,
			rangeFetches: 0,
			fallbackPasses: 0,
			truncated: true,
			budgetTruncated: true,
			firstDeniedOperation: "rows",
		})
	})

	test("marks truncated when a single statement overflows maxRowsScanned", () => {
		const tracker = new WorkBudgetTracker({
			maxQueries: 10,
			maxRowsScanned: 10,
			maxRangeFetches: 10,
			maxFallbackPasses: 2,
		})

		expect(tracker.allowQuery()).toBe(true)
		tracker.recordRows(15)
		expect(tracker.remainingRows()).toBe(0)
		expect(tracker.isSpent()).toBe(true)
		expect(tracker.truncated).toBe(true)
		expect(tracker.hasDeniedRead()).toBe(true)
		expect(tracker.firstDeniedOperation).toBe("rows")
	})

	test("meters uncached range fetches and blocks further fetches or fallbacks at cap", () => {
		const tracker = new WorkBudgetTracker({
			maxQueries: 10,
			maxRowsScanned: 100,
			maxRangeFetches: 2,
			maxFallbackPasses: 3,
		})

		expect(tracker.remainingRangeFetches()).toBe(2)
		expect(tracker.allowRangeFetch()).toBe(true)
		expect(tracker.allowRangeFetch()).toBe(true)
		expect(tracker.remainingRangeFetches()).toBe(0)
		expect(tracker.isSpent()).toBe(true)
		expect(tracker.truncated).toBe(false)

		expect(tracker.allowRangeFetch()).toBe(false)
		expect(tracker.allowFallbackPass()).toBe(false)

		expect(tracker.snapshot()).toEqual({
			queries: 0,
			rowsScanned: 0,
			rangeFetches: 2,
			fallbackPasses: 0,
			truncated: true,
			budgetTruncated: true,
			firstDeniedOperation: "range_fetch",
		})
	})

	test("allows queries inside the final admitted fallback pass while blocking the next fallback pass", () => {
		const tracker = new WorkBudgetTracker({
			maxQueries: 5,
			maxRowsScanned: 100,
			maxRangeFetches: 10,
			maxFallbackPasses: 1,
		})

		expect(tracker.allowQuery()).toBe(true)
		expect(tracker.allowFallbackPass()).toBe(true)
		expect(tracker.isSpent()).toBe(false)
		// Queries inside the admitted fallback pass continue while query budget remains.
		expect(tracker.allowQuery()).toBe(true)
		// A second fallback pass exceeds maxFallbackPasses and sets truncated.
		expect(tracker.allowFallbackPass()).toBe(false)

		expect(tracker.snapshot()).toEqual({
			queries: 2,
			rowsScanned: 0,
			rangeFetches: 0,
			fallbackPasses: 1,
			truncated: true,
			budgetTruncated: true,
			firstDeniedOperation: "fallback_pass",
		})

		expect(tracker.isTruncated()).toBe(true)
		expect(tracker.hasDeniedRead()).toBe(false)
	})

	test("preserves firstDeniedOperation across subsequent denials and infers operation in markTruncated", () => {
		const tracker = new WorkBudgetTracker({
			maxQueries: 5,
			maxRowsScanned: 100,
			maxRangeFetches: 1,
			maxFallbackPasses: 1,
		})

		expect(tracker.allowRangeFetch()).toBe(true)
		expect(tracker.isSpent()).toBe(true)
		expect(tracker.isTruncated()).toBe(false)

		// markTruncated records range_fetch without incrementing queries.
		tracker.markTruncated()

		expect(tracker.snapshot()).toEqual({
			queries: 0,
			rowsScanned: 0,
			rangeFetches: 1,
			fallbackPasses: 0,
			truncated: true,
			budgetTruncated: true,
			firstDeniedOperation: "range_fetch",
		})

		expect(tracker.hasDeniedRead()).toBe(true)

		// Subsequent fallback-pass denial preserves the first denied operation.
		expect(tracker.allowFallbackPass()).toBe(false)
		expect(tracker.firstDeniedOperation).toBe("range_fetch")
	})

	test("normalizes negative or non-finite limits deterministically", () => {
		const custom: WorkBudget = {
			maxQueries: -3,
			maxRowsScanned: Number.NaN,
			maxRangeFetches: Number.POSITIVE_INFINITY,
			maxFallbackPasses: 1.9,
		}

		const tracker = new WorkBudgetTracker(custom)

		expect(tracker.limits).toEqual({
			maxQueries: 0,
			maxRowsScanned: 0,
			maxRangeFetches: Number.MAX_SAFE_INTEGER,
			maxFallbackPasses: 1,
		})

		expect(tracker.allowQuery()).toBe(false)
		expect(tracker.truncated).toBe(true)
	})

	test("resolveWorkBudgetTracker reuses an existing tracker and instantiates fresh trackers for presets", () => {
		const existing = new WorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		expect(resolveWorkBudgetTracker(existing)).toBe(existing)

		const a = resolveWorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)
		const b = resolveWorkBudgetTracker(WORK_BUDGET_WORKER_DEFAULT)

		expect(a).not.toBe(b)
		expect(a.limits).toEqual(WORK_BUDGET_WORKER_DEFAULT)

		const defaultTracker = resolveWorkBudgetTracker(undefined)

		expect(defaultTracker.limits).toEqual(WORK_BUDGET_NODE_DEFAULT)
	})
})
