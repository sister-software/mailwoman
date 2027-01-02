// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Ported tests for `api-engine.ts`, the wired `MailwomanAPIEngine` behind `mailwoman serve`.
 *
 *   The engine is built once because `createServeEngine()` performs its slow model
 *   and SQLite setup eagerly.
 *   The validation-layer 400 responses never reach the engine, so the error-path assertions run
 *   whether or not WOF and address-point data are present on this host.
 */

import { createMailwomanAPI } from "@mailwoman/api"
import { metricsSnapshot, resetMetricsForTest, serveNode } from "@mailwoman/api-kit"
import { flattenTreeNodes } from "@mailwoman/core/decoder"
import { resolveWeights } from "@mailwoman/neural/weights"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { resolveModulePath } from "@mailwoman/platform-node/module/resolvers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { addressPointDatabasePath } from "@mailwoman/resolver-wof-sqlite/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import type { AddressTree } from "@mailwoman/sdk/wire/geocode"
import { beforeAll, beforeEach, describe, expect, test } from "vitest"

import { createCapabilityEngine, createServeEngine } from "#engine/api"
import { conventionCandidateDBPath } from "#engine/resolver-backend"
import { $public } from "#env"
import { GEOCODE_SESSION_DEFAULTS } from "#geocode/options"

const candidatePath = $public.MAILWOMAN_CANDIDATE_DB ?? conventionCandidateDBPath()
const txSitus = addressPointDatabasePath("address-points-us-tx.db")
const hasStack = (await pathExists(candidatePath)) && (await pathExists(txSitus))
// oxlint-disable-next-line vitest/valid-title, vitest/valid-describe-callback -- an aliased describe. the title and callback arrive where it is invoked
const describeIfStack = describe.skipIf(!hasStack)

/**
 * `/parse` needs only the model weights.
 */
async function weightsPresent(): Promise<boolean> {
	try {
		// Ask the resolver rather than probing a package path literal directly.
		// A skip guard that stops matching doesn't fail, it skips, so the suite
		// disappears from the run while the run reports success.
		return await pathExists((await resolveWeights({ locale: "en-us" })).modelPath)
	} catch {
		return false
	}
}

// oxlint-disable-next-line vitest/valid-title, vitest/valid-describe-callback -- an aliased describe. the title and callback arrive where it is invoked
const describeIfWeights = describe.skipIf(!(await weightsPresent()))

let app: ReturnType<typeof createMailwomanAPI>

let sessionOptions: Awaited<ReturnType<typeof createServeEngine>>["sessionOptions"]

beforeAll(async () => {
	const serveEngine = await createServeEngine()

	app = createMailwomanAPI(serveEngine.engine)
	sessionOptions = serveEngine.sessionOptions
}, 120_000)

beforeEach(() => {
	resetMetricsForTest()
})

async function postJSON(path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
	const res = await app.request(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON(body),
	})

	return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe("api-engine — error paths (run unconditionally)", () => {
	test("POST /geocode: 400 when `address` is missing", async () => {
		const r = await postJSON("/geocode", {})
		expect(r.status).toBe(400)
		expect(r.body["error"]).toBe("address is required")
	})

	test("POST /batch: 400 when `addresses` is not a string array", async () => {
		const r = await postJSON("/batch", { addresses: [1, 2] })
		expect(r.status).toBe(400)
	})

	test("POST /batch: 200 + empty results for an empty array", async () => {
		const r = await postJSON("/batch", { addresses: [] })
		expect(r.status).toBe(200)
		expect((r.body as { results: unknown[] }).results).toEqual([])
	})

	test("POST /parse/batch: 400 when `addresses` is not a string array", async () => {
		const r = await postJSON("/parse/batch", { addresses: [1, 2] })
		expect(r.status).toBe(400)
	})

	test("POST /parse/batch: 200 + empty results for an empty array", async () => {
		const r = await postJSON("/parse/batch", { addresses: [] })
		expect(r.status).toBe(200)
		expect((r.body as { results: unknown[] }).results).toEqual([])
	})

	test("GET and POST /reverse: 400 when coordinates are out of range", async () => {
		const getRes = await app.request("/reverse?lat=91&lon=0")
		expect(getRes.status).toBe(400)

		const postRes = await postJSON("/reverse", { lat: 0, lon: 181 })
		expect(postRes.status).toBe(400)
	})
})

describe("api-engine — session options (run unconditionally)", () => {
	test("the server states no locale, so its sessions record the locale as the default and never as a caller's", () => {
		expect(sessionOptions.locale).toBe(GEOCODE_SESSION_DEFAULTS.locale)
		expect(sessionOptions.localeSource).toBe("default")
	})
})

describe("api-engine — /health (run unconditionally, never throws)", () => {
	test("GET /health: returns status + data shape", async () => {
		const res = await app.request("/health")
		expect(res.status).toBe(200)

		const body = (await res.json()) as {
			status: string
			data: { situs_states: number; interpolation_states: number }
		}

		expect(body.status).toBe("ok")
		expect(typeof body.data.situs_states).toBe("number")
		expect(typeof body.data.interpolation_states).toBe("number")
	})

	// The resolver itself is pinned rather than only its observable.
	// The third candidate is a CWD-relative dev-tree path that happens to exist when the suite
	// runs from the repo root, so the /health assertion below would survive a broken resolution.
	test("the weights card resolves through the package graph, not the CWD-relative dev fallback", () => {
		expect(resolveModulePath("@mailwoman/neural-weights-en-us/model-card.json")).toBe(
			workspacePath("neural-weights-en-us", "model-card.json")
		)
	})

	// The `model` block is `readModelCard`'s only observable.
	// It is deterministic in a checkout without dev weights linked, because the
	// card is committed while the binaries are not.
	test("GET /health: the model block comes from the resolved weights package's card", async () => {
		const res = await app.request("/health")
		const body = (await res.json()) as { model: { name?: unknown; locale?: unknown; labels?: unknown } | null }

		expect(body.model).not.toBeNull()
		expect(body.model!.name).toBe("neural-weights-en-us")
		expect(body.model!.locale).toBe("en-us")
		expect(typeof body.model!.labels).toBe("number")
	})
})

describeIfWeights(
	"api-engine — /parse (native neural output)",
	() => {
		test("POST /parse: returns ordered components + the decoded tree, in engine reading order", async () => {
			const r = await postJSON("/parse", { address: "3075 Hill Street, Round Rock, TX 78664" })
			expect(r.status).toBe(200)

			const body = r.body as {
				input: string
				components: Array<{ tag: string; value: string }>
				tree: { roots: unknown[] }
			}

			expect(body.input).toBe("3075 Hill Street, Round Rock, TX 78664")
			expect(body.components.length).toBeGreaterThan(0)
			expect(body.components.some((c) => c.tag === "house_number" && c.value === "3075")).toBe(true)
			expect(Array.isArray(body.tree.roots)).toBe(true)
			expect(body.tree.roots.length).toBeGreaterThan(0)
		})

		test("POST /parse: debug:true rides an XML diagnostic report back in the response", async () => {
			const r = await postJSON("/parse", { address: "3075 Hill Street, Round Rock, TX 78664", debug: true })
			expect(r.status).toBe(200)
			expect(typeof r.body["debug"]).toBe("string")
			expect(r.body["debug"] as string).toContain("<")
		})

		test("POST /parse/batch: parses multiple addresses in input order and isolates blank rows", async () => {
			const r = await postJSON("/parse/batch", {
				addresses: ["3075 Hill Street, Round Rock, TX 78664", "   ", "1600 Pennsylvania Ave NW, Washington, DC 20500"],
			})

			expect(r.status).toBe(200)

			const results = (
				r.body as {
					results: Array<
						| { input: string; components: Array<{ tag: string; value: string }>; tree: { roots: unknown[] } }
						| { input: string; error: string }
					>
				}
			).results

			expect(results).toHaveLength(3)
			expect("components" in results[0]! && results[0].components.some((c) => c.value === "3075")).toBe(true)
			expect(results[1]).toEqual({ input: "", error: "address is required" })
			expect("components" in results[2]! && results[2].components.some((c) => c.value === "1600")).toBe(true)
		})
	},
	60_000
)

describeIfStack("api-engine — success path against real WOF + TX databases", () => {
	test("POST /geocode: resolves a TX address to a street-level coordinate", async () => {
		const r = await postJSON("/geocode", { address: "3075 Hill Street, Round Rock, TX 78664" })
		expect(r.status).toBe(200)
		const body = r.body as { lat: number; lon: number; resolution_tier: string; region: string }
		expect(body.region).toBe("TX")
		expect(["address_point", "interpolated"]).toContain(body.resolution_tier)
		expect(typeof body.lat).toBe("number")
		expect(typeof body.lon).toBe("number")
		expect(body).toHaveProperty("tree", null)
	}, 60_000)

	test("POST /geocode: include_tree answers the spans /parse decodes, beside the same coordinate", async () => {
		const address = "3075 Hill Street, Round Rock, TX 78664"
		const withTree = await postJSON("/geocode", { address, include_tree: true })
		const plain = await postJSON("/geocode", { address })
		const parsed = await postJSON("/parse", { address })

		expect(withTree.status).toBe(200)

		// The geocoder adds resolver hints to node metadata, such as the region's country hint, so the spans compare.
		const spans = (tree: unknown) =>
			flattenTreeNodes(tree as AddressTree).map(({ tag, value, start, end, confidence }) => ({
				tag,
				value,
				start,
				end,
				confidence,
			}))

		const body = withTree.body as { lat: number; lon: number; tree: unknown }

		expect(spans(body.tree)).toEqual(spans((parsed.body as { tree: unknown }).tree))
		expect([body.lat, body.lon]).toEqual([(plain.body as { lat: number }).lat, (plain.body as { lon: number }).lon])
	}, 60_000)

	test("GET /metrics: reflects a recorded /geocode call", async () => {
		const before = (await (await app.request("/metrics")).json()) as { timings: { total: number } }
		expect(before.timings.total).toBe(0)

		await postJSON("/geocode", { address: "3075 Hill Street, Round Rock, TX 78664" })

		const after = (await (await app.request("/metrics")).json()) as {
			timings: { total: number; tiers: Record<string, number> }
		}

		expect(after.timings.total).toBe(1)

		expect(Object.keys(after.timings.tiers)).toEqual(
			expect.arrayContaining([expect.stringMatching(/^(address_point|interpolated)$/)])
		)
	}, 60_000)

	test("POST /batch: returns results in input order, one slot per input, with per-row metrics recorded", async () => {
		const addresses = ["3075 Hill Street, Round Rock, TX 78664", "3029 Hill Street, Round Rock, TX 78664"]
		const r = await postJSON("/batch", { addresses })
		expect(r.status).toBe(200)
		const results = (r.body as { results: Array<{ input: string }> }).results
		expect(results).toHaveLength(2)
		expect(results[0]!.input).toBe(addresses[0])
		expect(results[1]!.input).toBe(addresses[1])

		// Per-row metrics land in the engine under their own tiers while the route
		// records a whole-call `batch` tier.
		const snapshot = metricsSnapshot()

		const perRowTotal = Object.entries(snapshot.timings.tiers)
			.filter(([tier]) => tier !== "batch")
			.reduce((sum, [, count]) => sum + count, 0)

		expect(perRowTotal).toBe(2)
	}, 60_000)

	test("POST /reload: returns { reloaded: true, versions }", async () => {
		const res = await app.request("/reload", { method: "POST" })
		expect(res.status).toBe(200)
		const body = (await res.json()) as { reloaded: boolean; versions: unknown }
		expect(body.reloaded).toBe(true)
	})

	test("RemoteResolver round-trips a parsed tree → street-level via /resolve", async () => {
		const [{ NeuralAddressClassifier }, { RemoteResolver }] = await Promise.all([
			import("@mailwoman/neural"),
			import("@mailwoman/resolver"),
		])

		await using handle = await serveNode({
			fetch: app.fetch,
			port: 0,
			hostname: "127.0.0.1",
		})

		const classifier = await NeuralAddressClassifier.loadFromWeights({ locale: "en-US" })
		const tree = await classifier.parse("3075 Hill Street, Round Rock, TX 78664", { postcodeRepair: true })
		const remote = new RemoteResolver({ endpoint: `http://127.0.0.1:${handle.port}/resolve` })
		const resolved = await remote.resolveTree(tree, { defaultCountry: { country: "US", source: "caller" } })

		const flat: Array<(typeof resolved.roots)[number]> = []

		const walk = (n: (typeof resolved.roots)[number]) => {
			flat.push(n)
			n.children.forEach(walk)
		}

		resolved.roots.forEach(walk)
		const street = flat.find((n) => n.tag === "street")
		expect(street?.metadata?.["resolution_tier"]).toBeDefined()
	}, 60_000)
})

describeIfWeights("createCapabilityEngine — weights-backed profiles", () => {
	test("parse-only profile boots with an empty data root without requiring a gazetteer", async () => {
		await using dir = await temporaryDirectory("mw-parse-only-empty-")
		await using serveEngine = await createCapabilityEngine({ profile: "parse-only", dataRoot: dir.path })

		expect(serveEngine.preflight).toEqual({ ok: true })
		expect(serveEngine.engine.parse).toBeDefined()
		expect(serveEngine.engine.geocode).toBeUndefined()
		expect(serveEngine.engine.reverse).toBeUndefined()
		expect(serveEngine.ogc).toBeNull()

		const parseApp = createMailwomanAPI(serveEngine.engine, {
			capabilities: serveEngine.capabilities,
		})

		const parseRes = await parseApp.request("/parse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "1600 Pennsylvania Ave NW, Washington DC" }),
		})

		expect(parseRes.status).toBe(200)

		const readyRes = await parseApp.request("/ready")

		expect(readyRes.status).toBe(200)

		const readyText = await readyRes.text()

		expect(readyText).not.toContain(dir.path.toString())

		const geocodeRes = await parseApp.request("/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: stringifyJSON({ address: "1600 Pennsylvania Ave NW" }),
		})

		expect(geocodeRes.status).toBe(404)
	})

	test("lazy mode defers classifier startup until the first parse request and disposes cleanly", async () => {
		await using dir = await temporaryDirectory("mw-lazy-parse-only-")

		await using serveEngine = await createCapabilityEngine({
			profile: "parse-only",
			dataRoot: dir.path,
			lazy: true,
		})

		expect(serveEngine.preflight).toEqual({ ok: true })

		const readyBefore = await serveEngine.engine.readiness?.()

		expect(readyBefore?.capabilities?.["parse"]).toBe("ready")
		expect(readyBefore?.capabilities?.["geocode"]).toBe("disabled")

		const parsed = await serveEngine.engine.parse?.("10 Rue de Rivoli, Paris", { inputMode: "auto", debug: false })

		expect(parsed?.input).toBe("10 Rue de Rivoli, Paris")
		expect(parsed?.components.length).toBeGreaterThan(0)
	})
})
