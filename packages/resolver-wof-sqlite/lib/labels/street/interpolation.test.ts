// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it, vi } from "vitest"

import { StreetInterpolator } from "#labels/street/interpolation"
import type { StreetSegmentDatabase } from "#labels/street/segment-schema"

describe("StreetInterpolator construction", () => {
	it("closes an owned connection when statement preparation fails", async () => {
		await using directory = await temporaryDirectory("interpolation-construction-")
		const path = directory.path("malformed.db")

		{
			using database = new DatabaseClient<StreetSegmentDatabase>(path)

			await database.schema.createTable("street_segment").addColumn("unrelated", "text").execute()
		}

		const dispose = vi.spyOn(DatabaseClient.prototype, Symbol.dispose)

		try {
			expect(() => new StreetInterpolator({ dbPath: path.toString() })).toThrow(/no such column/)
			expect(dispose).toHaveBeenCalledTimes(1)
		} finally {
			dispose.mockRestore()
		}
	})

	it("leaves a borrowed connection open when construction fails", async () => {
		using database = DatabaseClient.temp<StreetSegmentDatabase>()

		await database.schema.createTable("street_segment").addColumn("unrelated", "text").execute()

		const dispose = vi.spyOn(database, Symbol.dispose)

		try {
			expect(() => new StreetInterpolator({ database })).toThrow(/no such column/)
			expect(dispose).not.toHaveBeenCalled()
			expect(database.prepare("SELECT 1 AS value").get()).toEqual({ value: 1 })
		} finally {
			dispose.mockRestore()
		}
	})
})
