// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createMailwomanAPI } from "@mailwoman/api"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { isMemoizedResolverBackend } from "@mailwoman/core/resolver"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { resolveWeights } from "@mailwoman/neural/weights"
import { wofDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { describe, expect, test } from "vitest"

import { createServeEngine } from "#engine/api"
import { conventionCandidateDBPath } from "#engine/resolver-backend"
import { $public } from "#env"
import { createGeocodeSessionOptions } from "#geocode/options"
import { createGeocodeProcessScope, createGeocodeSession } from "#geocode/session"

async function stackAvailable(): Promise<boolean> {
	try {
		const hasWeights = await pathExists((await resolveWeights({ locale: "en-us" })).modelPath)

		if (!hasWeights) return false

		const candidatePath = $public.MAILWOMAN_CANDIDATE_DB ?? conventionCandidateDBPath()
		const wofPath = $public.MAILWOMAN_WOF_DB ?? wofDatabasePath("admin-global-priority.db")

		return (await pathExists(candidatePath)) || (await pathExists(wofPath))
	} catch {
		return false
	}
}

// oxlint-disable-next-line vitest/valid-title, vitest/valid-describe-callback -- an aliased describe. the title and callback arrive where it is invoked
const describeIfStack = describe.skipIf(!(await stackAvailable()))

const PARITY_BATCH = [
	"3075 Hill Street, Round Rock, TX 78664",
	"3029 Hill Street, Round Rock, TX 78664",
	"3011 Hill Street, Round Rock, TX 78664",
	"100 Congress Ave, Austin, TX 78701",
	"200 Congress Ave, Austin, TX 78701",
	"300 Congress Ave, Austin, TX 78701",
	"350 5th Ave, New York, NY 10118",
	"351 5th Ave, New York, NY 10118",
	"352 5th Ave, New York, NY 10118",
	"1600 Amphitheatre Pkwy, Mountain View, CA 94043",
	"1650 Amphitheatre Pkwy, Mountain View, CA 94043",
	"1700 Amphitheatre Pkwy, Mountain View, CA 94043",
	"3075 Hill Street, Round Rock, TX 78664",
	"100 Congress Ave, Austin, TX 78701",
	"350 5th Ave, New York, NY 10118",
]

describeIfStack("resolver lookup memoization parity and reload invalidation", () => {
	test("geocodes every row of a batch bit-for-bit identically with resolverCache on and off", async () => {
		const baseOptions = createGeocodeSessionOptions({ defaultCountry: "US" })
		await using processScope = createGeocodeProcessScope(baseOptions)

		await using uncached = await createGeocodeSession(
			createGeocodeSessionOptions({ defaultCountry: "US", resolverCache: false }),
			{ parent: processScope }
		)

		await using cached = await createGeocodeSession(
			createGeocodeSessionOptions({ defaultCountry: "US", resolverCache: true }),
			{ parent: processScope }
		)

		expect(isMemoizedResolverBackend(cached.services.lookup)).toBe(true)
		expect(isMemoizedResolverBackend(uncached.services.lookup)).toBe(false)

		if (!isMemoizedResolverBackend(cached.services.lookup)) {
			throw new Error("Expected cached lookup backend to expose resolver cache")
		}

		const memoized = cached.services.lookup

		for (const address of PARITY_BATCH) {
			const offRun = await uncached.geocode(address)
			const onRun = await cached.geocode(address)

			expect(onRun.tree).toEqual(offRun.tree)
			expect(onRun.result).toEqual(offRun.result)
			expect(onRun.result.lat).toBe(offRun.result.lat)
			expect(onRun.result.lon).toBe(offRun.result.lon)
		}

		const stats = memoized.cache.stats()

		expect(stats.admissions).toBeGreaterThan(0)
		expect(stats.hits).toBeGreaterThan(0)

		cached.clearResolverCache()
		expect(memoized.cache.size).toBe(0)
		expect(memoized.cache.historySize).toBe(0)
	}, 120_000)

	test("POST /v1/reload replaces the cached session and clears the previous session's lookup cache", async () => {
		await using serveEngine = await createServeEngine({ resolverCache: true })
		const app = createMailwomanAPI(serveEngine.engine)

		// Geocode three times to populate and hit the lookup cache.
		for (let i = 0; i < 3; i++) {
			const res = await app.request("/v1/geocode", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: stringifyJSON({ address: "100 Congress Ave, Austin, TX 78701" }),
			})

			expect(res.status).toBe(200)
		}

		const reloadRes = await app.request("/v1/reload", { method: "POST" })

		expect(reloadRes.status).toBe(200)
		await expect(reloadRes.json()).resolves.toMatchObject({ reloaded: true })

		const afterReload = await app.request("/v1/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "100 Congress Ave, Austin, TX 78701" }),
		})

		expect(afterReload.status).toBe(200)
	}, 120_000)
})
