// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Differential test suite comparing the verified Lean 4 specifications
 * (`formal/.lake/build/bin/mw-formal-oracle`) against Mailwoman's live TypeScript
 * implementations across deterministic seeded random inputs.
 */

import { type BIOLabel, COMPONENT_TAGS, type ComponentTag } from "@mailwoman/codex/component"
import { numbersHousesInSettlements } from "@mailwoman/codex/labels/house-number/settlement"
import { buildAddressTree } from "@mailwoman/core/decoder/build-tree"
import type { AddressNode, DecoderToken } from "@mailwoman/core/decoder/types"
import { validateTree } from "@mailwoman/core/decoder/validate-tree"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { repoRootPath } from "@mailwoman/core/paths"
import type { ResolvedPlace } from "@mailwoman/core/resolver"
import { type OutcomeLayer, type OutcomeMembership, outcomeSatisfies } from "@mailwoman/core/resolver/outcome"
import { runFileSync } from "@mailwoman/core/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/core/values/json"
import { type CoverageBasis, requireExclusionBasis } from "@mailwoman/evidence/coverage"
import {
	EMAIL_STATES,
	type EmailEvent,
	emailMachine,
	LICENSE_STATES,
	type LicenseEvent,
	licenseMachine,
	PaymentState,
} from "@mailwoman/license-worker/ledger/machines"
import type { LicenseState } from "@mailwoman/license-worker/ledger/schema"
import { publicLicenseStatus } from "@mailwoman/license-worker/policy"
import { repeatsSingletonTag } from "@mailwoman/neural/decode/cardinality-filter"
import { conformanceKey, type OutcomeOrder, partitionByOutcome } from "@mailwoman/resolver/outcome/ordering"
import { TextSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import { type JobEvent, jobMachine, type JobState } from "#dev-mcp/process/jobs"

const ORACLE_BINARY = repoRootPath("formal", ".lake", "build", "bin", "mw-formal-oracle")
const HAS_ORACLE_BINARY = await pathExists(ORACLE_BINARY)

interface OracleResponse<T> {
	ok: boolean
	result?: T
	error?: string
}

/**
 * Deterministic 32-bit xorshift PRNG for reproducible differential cases.
 */
function createSeededRandom(seed: number): () => number {
	let state = seed >>> 0

	return () => {
		state ^= state << 13
		state ^= state >>> 17
		state ^= state << 5

		return (state >>> 0) / 2 ** 32
	}
}

function chooseItem<T>(rng: () => number, items: readonly T[]): T {
	return items[Math.floor(rng() * items.length)]!
}

function runOracleBatch<T>(requests: readonly Record<string, unknown>[]): T[] {
	const payload = `${requests.map((req) => stringifyJSON(req)).join("\n")}\n`
	const stdout = runFileSync(ORACLE_BINARY, [], { input: payload, maxBuffer: 64 * 1024 * 1024 })
	const lines = TextSpliterator.from(stdout, { skipEmpty: true }).toArray()

	expect(lines).toHaveLength(requests.length)

	return lines.map((line, index) => {
		const parsed = parseJSONStrict<OracleResponse<T>>(line)

		if (!parsed.ok) {
			throw new Error(`Lean oracle rejected request ${index}: ${parsed.error ?? "unknown error"}`)
		}

		return parsed.result as T
	})
}

describe.skipIf(!HAS_ORACLE_BINARY)("Lean 4 formal oracle differential checks", () => {
	it("matches buildAddressTree parent attachment across 500 western and settlement trees", () => {
		const rng = createSeededRandom(0x4d_57_00_01)
		const modes = ["western", "settlement"] as const

		const cases: Array<{
			mode: (typeof modes)[number]
			raw: string
			tokens: DecoderToken[]
			spans: Array<{ id: number; tag: ComponentTag; start: number; stop: number }>
		}> = []

		for (let i = 0; i < 500; i++) {
			const mode = modes[i % modes.length]!
			const spanCount = 1 + Math.floor(rng() * 10)
			const segments: string[] = []
			const tokens: DecoderToken[] = []
			const spans: Array<{ id: number; tag: ComponentTag; start: number; stop: number }> = []
			let offset = 0

			for (let s = 0; s < spanCount; s++) {
				if (s > 0) {
					const sep = ", "

					segments.push(sep)

					tokens.push({
						piece: sep,
						start: offset,
						end: offset + sep.length,
						label: "O",
						confidence: 0.99,
					})

					offset += sep.length
				}

				const tag = chooseItem(rng, COMPONENT_TAGS)
				const text = `tok${s}`
				const start = offset
				const end = offset + text.length

				segments.push(text)

				tokens.push({
					piece: text,
					start,
					end,
					label: `B-${tag}` as BIOLabel,
					confidence: 0.95,
				})

				spans.push({ id: s, tag, start, stop: end })
				offset = end
			}

			cases.push({ mode, raw: segments.join(""), tokens, spans })
		}

		const responses = runOracleBatch<Array<{ id: number; parentID: number | null; rootID: number }>>(
			cases.map((c) => ({ op: "containment_parents", mode: c.mode, spans: c.spans }))
		)

		const settlementCountry = "DE"

		expect(numbersHousesInSettlements(settlementCountry)).toBe(true)
		expect(numbersHousesInSettlements("US")).toBe(false)

		for (const [index, c] of cases.entries()) {
			const tree = buildAddressTree(c.raw, c.tokens, { country: c.mode === "settlement" ? settlementCountry : "US" })
			const validity = validateTree(tree)

			expect(validity.violations.filter((v) => v.type === "illegal-edge")).toEqual([])

			const startToID = new Map(c.spans.map((s) => [s.start, s.id]))
			const actualParents = new Map<number, number | null>()

			const visit = (node: AddressNode, parentID: number | null): void => {
				const id = startToID.get(node.start)!

				actualParents.set(id, parentID)

				for (const child of node.children) {
					visit(child, id)
				}
			}

			for (const root of tree.roots) {
				visit(root, null)
			}

			for (const entry of responses[index]!) {
				expect(actualParents.get(entry.id)).toBe(entry.parentID)
			}
		}
	})

	it("matches repeatsSingletonTag across 300 randomized BIO sequences", () => {
		const rng = createSeededRandom(0x4d_57_00_02)
		const labels: string[] = ["O", ...COMPONENT_TAGS.flatMap((t) => [`B-${t}`, `I-${t}`])]

		const cases: Array<{
			path: number[]
			counted: boolean[]
			pieces: Array<{ label: string; counted: boolean }>
		}> = []

		for (let i = 0; i < 300; i++) {
			const length = Math.floor(rng() * 18)
			const path: number[] = []
			const counted: boolean[] = []
			const pieces: Array<{ label: string; counted: boolean }> = []

			for (let pos = 0; pos < length; pos++) {
				const labelIdx = Math.floor(rng() * labels.length)
				const isCounted = rng() < 0.75

				path.push(labelIdx)
				counted.push(isCounted)
				pieces.push({ label: labels[labelIdx]!, counted: isCounted })
			}

			cases.push({ path, counted, pieces })
		}

		const responses = runOracleBatch<{ repeats: boolean; emittedTags: string[] }>(
			cases.map((c) => ({ op: "cardinality_repeats", pieces: c.pieces }))
		)

		for (const [index, c] of cases.entries()) {
			expect(repeatsSingletonTag(c.path, labels, c.counted)).toBe(responses[index]!.repeats)
		}
	})

	it("matches requireExclusionBasis across 300 randomized coverage inputs", () => {
		const rng = createSeededRandom(0x4d_57_00_03)
		const bases: Array<CoverageBasis | null> = ["designated", "surveyed", "source_present", null]
		const folds = ["fold-a", "fold-b"]
		const countryValues = ["US", "us", "FR", "DE", null]
		const countrySets: Array<string[] | null> = [null, ["US", "CA"], ["FR"], []]

		const cases = Array.from({ length: 300 }, (_, i) => {
			const cellMissing = rng() < 0.25
			const basis = chooseItem(rng, bases)
			const cell = cellMissing ? null : { basis }
			const probeFold = chooseItem(rng, folds)
			const layerFold = chooseItem(rng, folds)
			const country = chooseItem(rng, countryValues)
			const countries = chooseItem(rng, countrySets)

			return {
				layer: "ban",
				source: "ban-2026",
				vintage: "2026-10",
				h3Cell: 1000 + i,
				cell,
				probeFold,
				layerFold,
				country,
				countries,
			}
		})

		const responses = runOracleBatch<{
			source: string
			vintage: string
			scope: { layer: string; h3Cell: number; basis: CoverageBasis; fold: string }
		} | null>(cases.map((c) => ({ op: "evidence_require_exclusion", ...c })))

		for (const [index, c] of cases.entries()) {
			const actual = requireExclusionBasis({
				layer: c.layer,
				source: c.source,
				vintage: c.vintage,
				h3Cell: c.h3Cell,
				cell: c.cell,
				probeFold: c.probeFold,
				layerFold: c.layerFold,
				country: c.country,
				countries: c.countries ? new Set(c.countries) : null,
			})

			const expected = responses[index]!

			if (expected === null) {
				expect(actual).toBeNull()
			} else {
				expect(actual).toEqual({
					kind: "exclusion",
					source: expected.source,
					vintage: expected.vintage,
					scope: expected.scope,
				})
			}
		}
	})

	it("matches outcomeSatisfies across 200 hierarchical outcome pairs", () => {
		const rng = createSeededRandom(0x4d_57_00_04)

		const atoms = [
			"postal_address",
			"postal_address.residential",
			"postal_address.residential.unit",
			"postal_address_extra",
			"venue",
			"venue.transit",
			"venue.transit.station",
			"settlement",
			"settlement.city",
			"a",
			"ab",
			"a.b",
			"a.",
			"",
		]

		const pairs: Array<{ requested: string; member: string }> = []

		for (let i = 0; i < 200; i++) {
			pairs.push({ requested: chooseItem(rng, atoms), member: chooseItem(rng, atoms) })
		}

		const responses = runOracleBatch<boolean>(pairs.map((p) => ({ op: "resolver_outcome_satisfies", ...p })))

		for (const [index, pair] of pairs.entries()) {
			expect(outcomeSatisfies(pair.requested, pair.member)).toBe(responses[index])
		}
	})

	it("matches partitionByOutcome and conformanceKey across 300 randomized candidate sets", () => {
		const rng = createSeededRandom(0x4d_57_00_05)
		const layers = ["candidate", "landmarks", "openstreetmap", "custom_layer"] as const
		const countries = ["US", "FR", "DE", null] as const

		const outcomePool = [
			"postal_address",
			"postal_address.residential",
			"venue",
			"venue.transit",
			"settlement",
			"settlement.city",
		] as const

		const cases: Array<{
			order: OutcomeOrder
			posterior: Record<string, number> | null
			posteriorPairs: Array<[string, number]> | null
			ranked: ResolvedPlace[]
			leanRanked: Array<Record<string, unknown>>
		}> = []

		for (let i = 0; i < 300; i++) {
			const hasHint = rng() < 0.35
			const hint = hasHint ? chooseItem(rng, outcomePool) : null
			const headLen = Math.floor(rng() * 4)
			const headOrder = Array.from({ length: headLen }, () => chooseItem(rng, outcomePool))
			const order: OutcomeOrder = { hint, headOrder }

			const hasPosterior = rng() < 0.65

			const posterior = hasPosterior
				? {
						US: rng() < 0.5 ? 70 : 0,
						FR: rng() < 0.5 ? 30 : 0,
					}
				: null

			const posteriorPairs: Array<[string, number]> | null = posterior
				? Object.entries(posterior).map(([k, v]) => [k, v])
				: null

			const count = Math.floor(rng() * 12)
			const allProminence = rng() < 0.5
			const ranked: ResolvedPlace[] = []
			const leanRanked: Array<Record<string, unknown>> = []

			for (let c = 0; c < count; c++) {
				const id = `cand-${c}`
				const exactMatch = rng() < 0.5
				const country = chooseItem(rng, countries)
				const contextAdmits = rng() < 0.7
				const layer = chooseItem(rng, layers)
				const outcomeCount = Math.floor(rng() * 3)
				const outcomes = Array.from({ length: outcomeCount }, () => chooseItem(rng, outcomePool))
				const hasProm = allProminence || rng() < 0.4
				const sitelinkProminence = hasProm ? Math.floor(rng() * 10) - 2 : null

				const place: ResolvedPlace = {
					id,
					name: id,
					placetype: "locality",
					country,
					lat: 0,
					lon: 0,
					parent_id: null,
					score: 1,
					prominence: null,
					population: null,
					referential: null,
					encyclopedic: null,
					importance: null,
					exactMatch,
					contextAdmits,
					layer: layer as OutcomeLayer,
					outcomes: outcomes.map((outcome): OutcomeMembership => ({ outcome, contested: false, sources: ["test"] })),
					...(sitelinkProminence != null ? { sitelinkProminence } : {}),
				}

				ranked.push(place)

				leanRanked.push({
					id,
					exactMatch,
					country,
					contextAdmits,
					layer,
					outcomes,
					sitelinkProminence,
				})
			}

			cases.push({ order, posterior, posteriorPairs, ranked, leanRanked })
		}

		const responses = runOracleBatch<{ ids: string[]; conformanceKeys: string[] }>(
			cases.map((c) => ({
				op: "resolver_partition_by_outcome",
				order: { hint: c.order.hint, headOrder: c.order.headOrder ?? [] },
				posterior: c.posteriorPairs,
				ranked: c.leanRanked,
			}))
		)

		for (const [index, c] of cases.entries()) {
			const actual = partitionByOutcome(c.ranked, c.order, c.posterior)
			const expected = responses[index]!

			expect(actual.map((p) => p.id)).toEqual(expected.ids)
			expect(actual.map((p) => conformanceKey(p, c.posterior))).toEqual(expected.conformanceKeys)
		}
	})

	it("matches licenseMachine, emailMachine, and jobMachine across all states and randomized events", () => {
		const rng = createSeededRandom(0x4d_57_00_06)
		const subStatuses = ["active", "past_due", "canceled", "unpaid", "trialing"] as const
		const dates = ["2026-11-01", "2026-11-11", "2026-11-20"] as const
		const graceValues: Array<string | null> = [null, "", ...dates]

		const paymentValues: Array<PaymentState | null> = [
			null,
			PaymentState.PastDue,
			PaymentState.Disputed,
			PaymentState.DisputeWon,
			PaymentState.Refunded,
		]

		const licenseCases: Array<{ state: LicenseState; event: LicenseEvent }> = []

		for (const state of LICENSE_STATES) {
			for (let i = 0; i < 60; i++) {
				const kindRoll = i % 5

				if (kindRoll === 0) {
					licenseCases.push({
						state,
						event: {
							kind: "subscription",
							status: chooseItem(rng, subStatuses),
							deleted: rng() < 0.5,
							graceUntil: chooseItem(rng, graceValues),
							today: chooseItem(rng, dates),
						},
					})
				} else if (kindRoll === 1) {
					licenseCases.push({ state, event: { kind: "payment-failed" } })
				} else if (kindRoll === 2) {
					licenseCases.push({ state, event: { kind: "dispute-opened" } })
				} else if (kindRoll === 3) {
					const amounts = [0, -100, 500, 1000]
					const amount = chooseItem(rng, amounts)
					const amountRefunded = chooseItem(rng, [0, 200, 500, 1000, 1500])

					licenseCases.push({ state, event: { kind: "refund", amount, amountRefunded } })
				} else {
					licenseCases.push({
						state,
						event: {
							kind: "correction",
							to: chooseItem(rng, LICENSE_STATES),
							paymentState: chooseItem(rng, paymentValues),
						},
					})
				}
			}
		}

		const licenseResponses = runOracleBatch<{
			next: LicenseState
			publicStatus: string
			subscriptionState: string | null
			paymentState: PaymentState | null
		}>(licenseCases.map((c) => ({ op: "license_step", state: c.state, event: c.event })))

		for (const [index, c] of licenseCases.entries()) {
			const actual = licenseMachine.transition(c.state, c.event)
			const expected = licenseResponses[index]!

			expect(actual.next).toBe(expected.next)
			expect(publicLicenseStatus(actual.next)).toBe(expected.publicStatus)
			expect(actual.record.subscriptionState ?? null).toBe(expected.subscriptionState)
			expect(actual.record.paymentState ?? null).toBe(expected.paymentState)
		}

		const emailCases: Array<{ state: (typeof EMAIL_STATES)[number]; event: EmailEvent }> = []

		for (const state of EMAIL_STATES) {
			emailCases.push({ state, event: { kind: "sent", messageID: "msg_42" } })
			emailCases.push({ state, event: { kind: "sent", messageID: "" } })
			emailCases.push({ state, event: { kind: "failed" } })
		}

		const emailResponses = runOracleBatch<{ next: string; messageID: string | null }>(
			emailCases.map((c) => ({ op: "email_step", state: c.state, event: c.event }))
		)

		for (const [index, c] of emailCases.entries()) {
			const actual = emailMachine.transition(c.state, c.event)
			const expected = emailResponses[index]!

			expect(actual.next).toBe(expected.next)
			expect(actual.record.messageID ?? null).toBe(expected.messageID)
		}

		const jobStates: readonly JobState[] = ["running", "succeeded", "failed", "cancelled"]

		const jobEvents: readonly JobEvent[] = [
			{ kind: "cancel" },
			{ kind: "error" },
			{ kind: "close", code: 0, signal: null },
			{ kind: "close", code: 1, signal: null },
			{ kind: "close", code: null, signal: null },
			{ kind: "close", code: 0, signal: "SIGTERM" },
			{ kind: "close", code: null, signal: "SIGKILL" },
			{ kind: "close", code: 0, signal: "" as NodeJS.Signals },
		]

		const jobCases = jobStates.flatMap((state) => jobEvents.map((event) => ({ state, event })))

		const jobResponses = runOracleBatch<{ next: JobState }>(
			jobCases.map((c) => ({ op: "job_step", state: c.state, event: c.event }))
		)

		for (const [index, c] of jobCases.entries()) {
			expect(jobMachine.transition(c.state, c.event).next).toBe(jobResponses[index]!.next)
		}
	})
})
