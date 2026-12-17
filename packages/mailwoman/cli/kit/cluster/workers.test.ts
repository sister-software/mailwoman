// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	defaultServeWorkers,
	MAX_DEFAULT_SERVE_WORKERS,
	SERVE_MEMORY_BUDGET_PER_WORKER_BYTES,
} from "#cli/kit/cluster/workers"

const GiB = 1024 ** 3

describe("defaultServeWorkers", () => {
	test("caps at MAX_DEFAULT_SERVE_WORKERS even on large multi-core servers", () => {
		expect(defaultServeWorkers(32, 128 * GiB)).toBe(MAX_DEFAULT_SERVE_WORKERS)
		expect(defaultServeWorkers(16, 64 * GiB)).toBe(MAX_DEFAULT_SERVE_WORKERS)
	})

	test("scales down with available memory so laptops and small containers preserve SQLite page cache headroom", () => {
		expect(defaultServeWorkers(10, 16 * GiB)).toBe(4)
		expect(defaultServeWorkers(8, 8 * GiB)).toBe(2)
		expect(defaultServeWorkers(4, 4 * GiB)).toBe(1)
		expect(defaultServeWorkers(4, 2 * GiB)).toBe(1)
	})

	test("never exceeds the host CPU count", () => {
		expect(defaultServeWorkers(2, 64 * GiB)).toBe(2)
		expect(defaultServeWorkers(1, 32 * GiB)).toBe(1)
	})

	test("budgets 4 GiB per worker by default", () => {
		expect(SERVE_MEMORY_BUDGET_PER_WORKER_BYTES).toBe(4 * GiB)
	})
})
