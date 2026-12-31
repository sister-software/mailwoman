// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { RangeDatabase } from "@mailwoman/resolver-wof-wasm/httpvfs/database"
import { describe, expect, test, vi } from "vitest"

import { type Gazetteer, mountGazetteer, openGazetteerFromDatabase } from "#explorers/Gazette/gazetteer"

function makeFakeDatabase(closeSpy = vi.fn()): RangeDatabase {
	return {
		query: async <Row = Record<string, unknown>>(sql: string): Promise<Row[]> => {
			if (sql.includes("country_codes")) return [{ id: 1, code: "GB" }] as Row[]

			if (sql.includes("placetype_codes")) return [{ id: 2, placetype: "locality" }] as Row[]

			if (sql.includes("layer_manifest")) return [{ version: "2026-12-01" }] as Row[]

			return []
		},
		bytesRead: async () => 0,
		close: closeSpy,
	}
}

describe("openGazetteerFromDatabase", () => {
	test("loads code tables and manifest over a shared RangeDatabase without closing it", async () => {
		const closeSpy = vi.fn()
		const database = makeFakeDatabase(closeSpy)

		const gazetteer = await openGazetteerFromDatabase(database)

		expect(gazetteer.database).toBe(database)
		expect(gazetteer.codes.countries.get(1)).toBe("GB")
		expect(gazetteer.codes.placetypes.get(2)).toBe("locality")
		expect(gazetteer.version).toBe("2026-12-01")
		expect(closeSpy).not.toHaveBeenCalled()
	})
})

describe("mountGazetteer", () => {
	test("closes the opened database handle on unmount", async () => {
		const closeSpy = vi.fn()
		const onOpen = vi.fn()
		const onError = vi.fn()
		const gazetteer = await openGazetteerFromDatabase(makeFakeDatabase(closeSpy))

		const dispose = mountGazetteer(async () => gazetteer, { onOpen, onError })

		await vi.waitFor(() => expect(onOpen).toHaveBeenCalledWith(gazetteer))
		expect(closeSpy).not.toHaveBeenCalled()

		dispose()

		expect(closeSpy).toHaveBeenCalledTimes(1)
		expect(onError).not.toHaveBeenCalled()
	})

	test("closes the database handle when unmounted while openGazetteer is still in flight", async () => {
		const closeSpy = vi.fn()
		const onOpen = vi.fn()
		const onError = vi.fn()
		let resolveOpen: (value: Gazetteer) => void = () => {}

		const pending = new Promise<Gazetteer>((resolve) => {
			resolveOpen = resolve
		})

		const dispose = mountGazetteer(() => pending, { onOpen, onError })

		dispose()

		const gazetteer = await openGazetteerFromDatabase(makeFakeDatabase(closeSpy))

		resolveOpen(gazetteer)
		await pending
		await Promise.resolve()

		expect(onOpen).not.toHaveBeenCalled()
		expect(closeSpy).toHaveBeenCalledTimes(1)
	})
})
