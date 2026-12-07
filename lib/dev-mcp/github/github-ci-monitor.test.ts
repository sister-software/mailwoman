// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it, vi } from "vitest"

import { monitorPullRequestChecks, waitForPullRequestChecks } from "#dev-mcp/github/ci-monitor"

describe("GitHub CI monitor", () => {
	it("waits until GitHub attaches a check", async () => {
		const run = vi
			.fn()
			.mockResolvedValueOnce({ stdout: "0\n", stderr: "" })
			.mockResolvedValueOnce({ stdout: "1\n", stderr: "" })

		const delay = vi.fn(async () => undefined)

		await waitForPullRequestChecks("sister-software/mailwoman", "head-a", run, delay)

		expect(run).toHaveBeenCalledTimes(2)
		expect(delay).toHaveBeenCalledOnce()
	})

	it("fails fast on the first failed check by default without waiting for a new push", async () => {
		const failed = Object.assign(new Error("checks failed"), { code: 1, stdout: "failed head-a\n", stderr: "" })

		const run = vi
			.fn()
			.mockResolvedValueOnce({ stdout: "head-a\n", stderr: "" })
			.mockResolvedValueOnce({ stdout: "1\n", stderr: "" })
			.mockRejectedValueOnce(failed)

		const writes: string[] = []

		await expect(
			monitorPullRequestChecks("sister-software/mailwoman", 2366, {
				run,
				delay: async () => undefined,
				write: (output) => writes.push(output.stdout),
			})
		).rejects.toThrow("checks failed")

		expect(writes).toEqual(["failed head-a\n"])
		expect(run).toHaveBeenCalledTimes(3)
	})

	it("follows a new head after the first head fails when followAttempts is set", async () => {
		const failed = Object.assign(new Error("checks failed"), { code: 1, stdout: "failed head-a\n", stderr: "" })

		const run = vi
			.fn()
			.mockResolvedValueOnce({ stdout: "head-a\n", stderr: "" })
			.mockResolvedValueOnce({ stdout: "1\n", stderr: "" })
			.mockRejectedValueOnce(failed)
			.mockResolvedValueOnce({ stdout: "head-b\n", stderr: "" })
			.mockResolvedValueOnce({ stdout: "1\n", stderr: "" })
			.mockResolvedValueOnce({ stdout: "head-b passed\n", stderr: "" })
			.mockResolvedValueOnce({ stdout: "head-b\n", stderr: "" })

		const writes: string[] = []

		await monitorPullRequestChecks("sister-software/mailwoman", 2366, {
			run,
			delay: async () => undefined,
			followAttempts: 1,
			write: (output) => writes.push(output.stdout),
		})

		expect(writes).toEqual(["failed head-a\n", "head-b passed\n"])
		expect(run).toHaveBeenCalledTimes(7)
	})
})
