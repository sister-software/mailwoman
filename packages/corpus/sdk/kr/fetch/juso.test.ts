// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"
import { afterEach, describe, expect, it, vi } from "vitest"

import { assertUnrestrictedJusoProductID, fetchJusoKR } from "#sdk/kr/fetch/juso"

describe("assertUnrestrictedJusoProductID", () => {
	it("admits only the unrestricted text-only product IDs 8 (주소DB) and 2 (영문)", () => {
		expect(() => assertUnrestrictedJusoProductID("8")).not.toThrow()
		expect(() => assertUnrestrictedJusoProductID("2")).not.toThrow()
	})

	it("refuses coordinate and other portal product IDs, citing the Road Name Address Act", () => {
		for (const sn of ["1", "3", "4", "5", "6", "7", "9", "10", "", "entrc"]) {
			expect(() => assertUnrestrictedJusoProductID(sn), sn).toThrow(/도로명주소법 제25조 제10항/u)
			expect(() => assertUnrestrictedJusoProductID(sn), sn).toThrow(/시행령 제46조/u)
		}
	})
})

describe("fetchJusoKR", () => {
	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it("requests only unrestricted text-only product IDs 8 and 2 from the portal listing API", async () => {
		const requestedProducts: string[] = []

		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: string, init?: RequestInit) => {
				const payload = parseJSONStrict<{ rtlDtaDtlSn: string }>(String(init?.body ?? "{}"))

				requestedProducts.push(payload.rtlDtaDtlSn)

				return new Response(stringifyJSON({ results: { allMonthFileList: [] } }), {
					status: 200,
					headers: { "content-type": "application/json" },
				})
			})
		)

		await using scratch = await temporaryDirectory("juso-kr-test-")
		const summary = await fetchJusoKR({ snapshots: { root: scratch.path, force: false, vintage: null } })

		expect(requestedProducts).toEqual(["8", "2"])
		expect(summary.failed).toBe(1)
	})
})
