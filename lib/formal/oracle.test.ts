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
import {
	checkOutcomeOptions,
	type OutcomeLayer,
	type OutcomeMembership,
	OutcomeRequestError,
	outcomeSatisfies,
	unionOutcomes,
} from "@mailwoman/core/resolver/outcome"
import { runFileSync, spawnProcessSync } from "@mailwoman/core/scripting/process"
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
import { summarizeLicense } from "@mailwoman/license/obligations"
import { deploymentAdmission, trainingAdmission } from "@mailwoman/license/product/entitlement"
import {
	licenseExpiryInstant,
	LicenseKeyPayloadSchema,
	type TrainingGrantVerification,
} from "@mailwoman/license/product/token"
import {
	routeFamilyForText,
	routeFamilyWithLeadingRun,
	routeFamilyWithPostcode,
} from "@mailwoman/neural/classifier/script-router"
import { repeatsSingletonTag } from "@mailwoman/neural/decode/cardinality-filter"
import {
	decodeSegmentationsKBest,
	decodeSemiMarkov,
	type SemiCRFTransitions,
} from "@mailwoman/neural/decode/semi-markov"
import { buildBIOEndMask, buildBIOStartMask, buildBIOTransitionMask, viterbi } from "@mailwoman/neural/decode/viterbi"
import { packByteUnitsToWindow, segmentByteUnits } from "@mailwoman/neural/input/byte-units"
import { adminContainmentVerdict, partitionByContainment } from "@mailwoman/resolver/admin/containment"
import { conformanceKey, type OutcomeOrder, partitionByOutcome } from "@mailwoman/resolver/outcome/ordering"
import { evaluateReleaseSpec, type PairedRow } from "mailwoman/tools/eval-harness/release/evaluate"
import { type ReleaseRequirementSpec, validateReleaseSpec } from "mailwoman/tools/eval-harness/release/requirements"
import { TextSpliterator } from "spliterator"
import { describe, expect, it } from "vitest"

import { type JobEvent, jobMachine, type JobState } from "#dev-mcp/process/jobs"

const ORACLE_BINARY = repoRootPath("formal", ".lake", "build", "bin", "mw-formal-oracle")
const VERDICT_BINARY = repoRootPath("formal", ".lake", "build", "bin", "mw-verify-verdict")
const HAS_ORACLE_BINARY = (await pathExists(ORACLE_BINARY)) && (await pathExists(VERDICT_BINARY))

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

	it("matches viterbi BIO decoding across 300 randomized integer score matrices", () => {
		const rng = createSeededRandom(0x4d_57_01_01)

		const labelSets: readonly (readonly string[])[] = [
			["O", "B-street", "I-street", "B-locality", "I-locality"],
			["O", "B-house_number", "I-house_number", "B-street", "I-street", "B-postcode", "I-postcode"],
			["O", "B-venue", "I-venue"],
		]

		const cases: Array<{
			labels: readonly string[]
			emissions: number[][]
			transitions: number[][]
			startTransitions: number[]
			endTransitions: number[]
		}> = []

		for (let i = 0; i < 300; i++) {
			const labels = chooseItem(rng, labelSets)
			const n = labels.length
			const seqLen = Math.floor(rng() * 8)

			const emissions = Array.from({ length: seqLen }, () =>
				Array.from({ length: n }, () => Math.floor(rng() * 41) - 20)
			)

			const transitions = Array.from({ length: n }, () => Array.from({ length: n }, () => Math.floor(rng() * 11) - 5))

			const startTransitions = Array.from({ length: n }, () => Math.floor(rng() * 11) - 5)
			const endTransitions = Array.from({ length: n }, () => Math.floor(rng() * 11) - 5)

			cases.push({ labels, emissions, transitions, startTransitions, endTransitions })
		}

		const responses = runOracleBatch<{ path: number[]; score: number | null }>(
			cases.map((c) => ({
				op: "viterbi_decode",
				labels: c.labels,
				emissions: c.emissions,
				transitions: c.transitions,
				startTransitions: c.startTransitions,
				endTransitions: c.endTransitions,
			}))
		)

		for (const [index, c] of cases.entries()) {
			const bioTrans = buildBIOTransitionMask(c.labels)
			const bioStart = buildBIOStartMask(c.labels)
			const bioEnd = buildBIOEndMask(c.labels)

			const combinedTrans = c.transitions.map((row, from) =>
				row.map((v, to) => (bioTrans[from]![to]! < 0 ? bioTrans[from]![to]! : v))
			)

			const combinedStart = c.startTransitions.map((v, k) => (bioStart[k]! < 0 ? bioStart[k]! : v))
			const combinedEnd = c.endTransitions.map((v, k) => v + bioEnd[k]!)

			const actual = viterbi({
				emissions: c.emissions,
				transitions: combinedTrans,
				startTransitions: combinedStart,
				endTransitions: combinedEnd,
			})

			const expected = responses[index]!

			expect(actual.score).toBe(expected.score)
			expect(actual.path).toEqual(expected.path)
		}
	})

	it("matches CalendarDate validation and licenseExpiryInstant across edge and random dates", () => {
		const rng = createSeededRandom(0x4d_57_01_02)

		const fixedDates = [
			"1970-01-01",
			"1999-12-31",
			"2000-02-29",
			"1900-02-29",
			"2100-02-29",
			"2400-02-29",
			"2026-11-30",
			"2027-02-28",
			"2027-02-29",
			"2027-02-30",
			"2028-02-29",
			"2027-04-31",
			"2027-00-10",
			"2027-13-01",
			"2027-1-01",
			"2027/01/01",
			"２０２７-01-01",
			"",
		]

		const randomDates = Array.from({ length: 180 }, () => {
			const year = String(1970 + Math.floor(rng() * 140)).padStart(4, "0")
			const month = String(Math.floor(rng() * 14)).padStart(2, "0")
			const day = String(Math.floor(rng() * 33)).padStart(2, "0")

			return `${year}-${month}-${day}`
		})

		const dates = [...fixedDates, ...randomDates]

		const responses = runOracleBatch<{ valid: boolean; expiryMs: number | null }>(
			dates.map((text) => ({ op: "calendar_date_check", text }))
		)

		for (const [index, text] of dates.entries()) {
			const parsed = LicenseKeyPayloadSchema.safeParse({
				v: 1,
				kid: "k1-01234567",
				licensee: "Test Licensee",
				issued: "2026-01-01",
				expires: text,
				scope: "all",
				terms: "LicenseRef-Commercial",
			})

			const expected = responses[index]!

			expect(parsed.success).toBe(expected.valid)

			if (expected.valid) {
				expect(licenseExpiryInstant(text).getTime()).toBe(expected.expiryMs)
			}
		}
	})

	it("matches trainingAdmission and deploymentAdmission across all statuses and permission sets", () => {
		const grantIDs = ["mtg_0123456789abcdef01234567", "mtg_fedcba9876543210fedcba98"] as const

		const permitSets: readonly (readonly string[])[] = [["train"], ["deploy"], ["train", "deploy"], ["future_perm"]]

		const verifications: TrainingGrantVerification[] = [
			{ status: "invalid", reason: "bad signature" },
			{ status: "unknown_key", kid: "k9-deadbeef", reason: "untrusted" },
		]

		for (const grant of grantIDs) {
			for (const permits of permitSets) {
				const payload = {
					v: 1 as const,
					kid: "k1-01234567",
					grant,
					holder: "Acme Corp",
					agreement: "2026-11",
					issued: "2026-11-01",
					expires: "2027-11-01",
					permits: [...permits],
				}

				verifications.push({ status: "valid", kid: payload.kid, payload })
				verifications.push({ status: "expired", kid: payload.kid, payload })
			}
		}

		const trainResponses = runOracleBatch<{ admitted: boolean; refusal: string | null }>(
			verifications.map((verification) => ({ op: "entitlement_training", verification }))
		)

		for (const [index, verification] of verifications.entries()) {
			const actual = trainingAdmission(verification)
			const expected = trainResponses[index]!

			expect(actual.admitted).toBe(expected.admitted)
			expect(actual.admitted ? null : actual.refusal).toBe(expected.refusal)
		}

		const deployCases = verifications.flatMap((verification) => grantIDs.map((grantID) => ({ verification, grantID })))

		const deployResponses = runOracleBatch<{ admitted: boolean; refusal: string | null }>(
			deployCases.map((c) => ({ op: "entitlement_deployment", verification: c.verification, grantID: c.grantID }))
		)

		for (const [index, c] of deployCases.entries()) {
			const actual = deploymentAdmission(c.verification, c.grantID)
			const expected = deployResponses[index]!

			expect(actual.admitted).toBe(expected.admitted)
			expect(actual.admitted ? null : actual.refusal).toBe(expected.refusal)
		}
	})

	it("verifies release verdict aggregation and monotone span retargeting invariants", () => {
		const rng = createSeededRandom(0x4d_57_01_03)

		const verdictCheckCases = [
			{ priorReasonsEmpty: true, threshold: 90, lower: 91, upper: 95, estimate: 93, expected: "pass" },
			{ priorReasonsEmpty: true, threshold: 90, lower: 90, upper: 95, estimate: 90, expected: "pass" },
			{ priorReasonsEmpty: true, threshold: 90, lower: 80, upper: 89, estimate: 85, expected: "fail" },
			{ priorReasonsEmpty: true, threshold: 90, lower: 85, upper: 92, estimate: 90, expected: "insufficient_evidence" },
			{ priorReasonsEmpty: true, threshold: 90, lower: 95, upper: 95, estimate: 95, expected: "insufficient_evidence" },
			{
				priorReasonsEmpty: false,
				threshold: 90,
				lower: 91,
				upper: 95,
				estimate: 93,
				expected: "insufficient_evidence",
			},
			{
				priorReasonsEmpty: true,
				threshold: null,
				lower: 91,
				upper: 95,
				estimate: 93,
				expected: "insufficient_evidence",
			},
		]

		const checkResponses = runOracleBatch<string>(
			verdictCheckCases.map((c) => ({
				op: "verdict_decide_check",
				priorReasonsEmpty: c.priorReasonsEmpty,
				threshold: c.threshold,
				lower: c.lower,
				upper: c.upper,
				estimate: c.estimate,
			}))
		)

		for (const [index, c] of verdictCheckCases.entries()) {
			expect(checkResponses[index]).toBe(c.expected)
		}

		const aggCases = [
			{ vocabularyFails: false, globalReasonsEmpty: true, checks: ["pass", "pass"], expected: "pass" },
			{ vocabularyFails: true, globalReasonsEmpty: true, checks: ["pass", "pass"], expected: "fail" },
			{
				vocabularyFails: false,
				globalReasonsEmpty: true,
				checks: ["pass", "insufficient_evidence", "fail"],
				expected: "fail",
			},
			{
				vocabularyFails: false,
				globalReasonsEmpty: false,
				checks: ["pass", "pass"],
				expected: "insufficient_evidence",
			},
		]

		const aggResponses = runOracleBatch<string>(
			aggCases.map((c) => ({
				op: "verdict_aggregate",
				vocabularyFails: c.vocabularyFails,
				globalReasonsEmpty: c.globalReasonsEmpty,
				checks: c.checks,
			}))
		)

		for (const [index, c] of aggCases.entries()) {
			expect(aggResponses[index]).toBe(c.expected)
		}

		const spliceCases: Array<{
			raw: string
			editStart: number
			editEnd: number
			replacement: string
			start: number
			stop: number
		}> = []

		for (let i = 0; i < 250; i++) {
			const len = 4 + Math.floor(rng() * 20)
			const raw = Array.from({ length: len }, (_, idx) => String.fromCharCode(97 + ((i + idx) % 26))).join("")
			const a = Math.floor(rng() * (len + 1))
			const b = Math.floor(rng() * (len + 1))
			const editStart = Math.min(a, b)
			const editEnd = Math.max(a, b)
			const repLen = Math.floor(rng() * 8)
			const replacement = "X".repeat(repLen)
			const s1 = Math.floor(rng() * (len + 1))
			const s2 = Math.floor(rng() * (len + 1))
			const start = Math.min(s1, s2)
			const stop = Math.max(s1, s2)

			spliceCases.push({ raw, editStart, editEnd, replacement, start, stop })
		}

		const spliceResponses = runOracleBatch<{ start: number; stop: number } | null>(
			spliceCases.map((c) => ({
				op: "text_retarget_span",
				editStart: c.editStart,
				editEnd: c.editEnd,
				replacementLen: c.replacement.length,
				start: c.start,
				stop: c.stop,
			}))
		)

		for (const [index, c] of spliceCases.entries()) {
			const res = spliceResponses[index]!
			const edited = c.raw.slice(0, c.editStart) + c.replacement + c.raw.slice(c.editEnd)

			if (c.stop <= c.editStart || c.editEnd <= c.start) {
				expect(res).not.toBeNull()
				expect(edited.slice(res!.start, res!.stop)).toBe(c.raw.slice(c.start, c.stop))
			} else if (c.start <= c.editStart && c.editEnd <= c.stop) {
				expect(res).not.toBeNull()
				expect(res!.start).toBe(c.start)
				expect(res!.stop).toBe(c.stop - c.editEnd + c.editStart + c.replacement.length)
			} else {
				expect(res).toBeNull()
			}
		}
	})

	it("matches segmentByteUnits and packByteUnitsToWindow across multilingual and astral inputs", () => {
		const samples = [
			"12 महात्मा गांधी रोड, मुंबई 400001",
			"شارع الملك فهد، الرياض 12214",
			"서울특별시 강남구 테헤란로 152",
			"〒100-0005 東京都千代田区丸の内1-9-1",
			"Far East Chinese 口福羊汤, 13 Gerrard St, London W1D 5PS",
			"𠀀𠀁 12 Paris\u00A075001\u3000東京",
			"   \t\n\u2000\u202F  ",
			"cafe\u0301-123, \u0301lead",
		]

		const predCodepoints = [
			0x09, 0x0a, 0x20, 0x30, 0x41, 0x85, 0xa0, 0x16_80, 0x20_00, 0x20_0a, 0x20_28, 0x20_29, 0x20_2f, 0x20_5f, 0x2e_80,
			0x30_00, 0x30_42, 0x30_a2, 0x4e_00, 0xac_00, 0x2_00_00, 0x3_00_00,
		]

		const predResponses = runOracleBatch<{ isSpace: boolean; isUnspacedCjk: boolean; utf16Len: number }>(
			predCodepoints.map((codepoint) => ({ op: "byte_units_predicates", codepoint }))
		)

		for (const [index, cp] of predCodepoints.entries()) {
			const expected = predResponses[index]!
			const ch = String.fromCodePoint(cp)
			const units = segmentByteUnits(ch)

			expect(ch).toHaveLength(expected.utf16Len)
			expect(units.length === 0).toBe(expected.isSpace)

			if (expected.isUnspacedCjk) {
				expect(segmentByteUnits(ch + ch)).toHaveLength(2)
			}
		}

		const reDecimal = /^\p{Nd}$/u
		const reLetter = /^\p{L}$/u
		const reCombining = /^(?:\p{Mn}|\p{Mc})$/u

		const segRequests = samples.map((raw) => {
			const chars = [...raw]
			const codepoints = chars.map((ch) => ch.codePointAt(0)!)

			const pred = runOracleBatch<{ isSpace: boolean; isUnspacedCjk: boolean }>(
				codepoints.map((codepoint) => ({ op: "byte_units_predicates", codepoint }))
			)

			const kinds = chars.map((ch, idx) => {
				if (pred[idx]!.isSpace) return "space"

				if (pred[idx]!.isUnspacedCjk) return "cjkSingle"

				if (reDecimal.test(ch)) return "digit"

				if (reLetter.test(ch) || reCombining.test(ch)) return "word"

				return "single"
			})

			return { op: "byte_units_segment", codepoints, kinds }
		})

		const segResponses =
			runOracleBatch<Array<{ scalarStart: number; scalarEnd: number; utf16Start: number; utf16End: number }>>(
				segRequests
			)

		for (const [index, raw] of samples.entries()) {
			const actual = segmentByteUnits(raw)
			const expected = segResponses[index]!

			expect(actual.map((u) => ({ start: u.start, end: u.end }))).toEqual(
				expected.map((u) => ({ start: u.utf16Start, end: u.utf16End }))
			)

			const packedTS = packByteUnitsToWindow(actual, 6, 8)

			const [packedLean] = runOracleBatch<number[]>([
				{
					op: "byte_units_pack",
					unitBytes: actual.map((u) => [...u.bytes]),
					maxLength: 6,
					byteWindow: 8,
				},
			])

			expect([...packedTS].map(Number)).toEqual(packedLean)
		}
	})

	it("verifies live evaluateReleaseSpec verdicts with mw-verify-verdict and rejects tampered certificates", () => {
		const publishedSha = "a".repeat(64)
		const candidateSha = "b".repeat(64)

		const makeSpec = (overrides: Partial<ReleaseRequirementSpec> = {}): ReleaseRequirementSpec =>
			validateReleaseSpec({
				schemaVersion: 4,
				specVersion: "v-lean-test",
				rationale: "formal certificate test",
				requirements: [{ id: "us", kind: "country", country: "US", reason: "test", minimum: 0.5 }],
				objective: { countries: ["US", "FR"], minimumImprovement: 0 },
				identities: {
					dataset: [{ id: "heldout-confirm-test@0123456789abcdef", sha256: "c".repeat(64) }],
					scorer: { id: "exact-parse", revision: "test" },
					inference: { description: "test", options: {} },
					published: { description: "p", sha256: publishedSha },
					candidate: { description: "c", sha256: candidateSha },
				},
				statistics: {
					confidenceLevel: 0.95,
					multipleComparison: "bonferroni",
					samplingUnit: "group",
					rowsIndependent: false,
					groupingAssumption: "grouped by address",
					requiredPrecision: null,
				},
				provenance: {
					admitted: {
						minimum: ["verified_unseen", "unseen_by_candidate"],
						comparative: ["verified_unseen"],
					},
				},
				evaluations: {
					development: { ids: ["heldout-dev-test@0123456789abcdef"], description: "d" },
					confirmation: { ids: ["heldout-confirm-test@0123456789abcdef"], description: "c" },
				},
				...overrides,
			})

		const makeRows = (country: string, n: number, publishedCount: number, candidateCount: number): PairedRow[] =>
			Array.from({ length: n }, (_, i): PairedRow => ({
				rowID: `${country}:${i}`,
				country,
				source: `oa-${country.toLowerCase()}`,
				kind: "address",
				provenance: "verified_unseen",
				group: `${country}:g:${i}`,
				weightsLocale: "en-us",
				tags: ["house_number", "street"],
				published: i < publishedCount,
				candidate: i < candidateCount,
				geocode: null,
			}))

		const runVerifier = (verdict: unknown, extraArgs: string[] = []) => {
			const proc = spawnProcessSync(VERDICT_BINARY, extraArgs, {
				input: stringifyJSON(verdict),
			})

			return {
				status: proc.status,
				parsed: parseJSONStrict<{ ok: boolean; outcome?: string; error?: string }>(proc.stdout.trim()),
			}
		}

		const passingVerdict = evaluateReleaseSpec(
			makeSpec(),
			[...makeRows("US", 80, 48, 72), ...makeRows("FR", 80, 48, 72)],
			{ published: publishedSha, candidate: candidateSha },
			{ rule: "byte-stem-default" }
		)

		expect(passingVerdict.outcome).toBe("pass")

		const passRes = runVerifier(passingVerdict, ["--published-sha", publishedSha, "--candidate-sha", candidateSha])

		expect(passRes.status).toBe(0)
		expect(passRes.parsed).toEqual({ ok: true, outcome: "pass" })

		const failingVerdict = evaluateReleaseSpec(
			makeSpec(),
			[...makeRows("US", 80, 72, 20), ...makeRows("FR", 80, 72, 20)],
			{ published: publishedSha, candidate: candidateSha },
			{ rule: "byte-stem-default" }
		)

		expect(failingVerdict.outcome).toBe("fail")

		const failRes = runVerifier(failingVerdict, ["--published-sha", publishedSha, "--candidate-sha", candidateSha])

		expect(failRes.status).toBe(0)
		expect(failRes.parsed).toEqual({ ok: true, outcome: "fail" })

		const insufficientVerdict = evaluateReleaseSpec(
			makeSpec(),
			[...makeRows("US", 5, 3, 4), ...makeRows("FR", 5, 3, 4)],
			{ published: publishedSha, candidate: candidateSha },
			{ rule: null }
		)

		expect(insufficientVerdict.outcome).toBe("insufficient_evidence")

		const insuffRes = runVerifier(insufficientVerdict)

		expect(insuffRes.status).toBe(0)
		expect(insuffRes.parsed).toEqual({ ok: true, outcome: "insufficient_evidence" })

		// Tamper 1: mismatched candidate SHA
		const badSha = runVerifier(passingVerdict, ["--candidate-sha", "f".repeat(64)])

		expect(badSha.status).toBe(1)
		expect(badSha.parsed.ok).toBe(false)

		// Tamper 2: claim pass when failing verdict was produced
		const forgedPass = runVerifier({ ...failingVerdict, outcome: "pass" })

		expect(forgedPass.status).toBe(1)
		expect(forgedPass.parsed.ok).toBe(false)

		// Tamper 3: drop inference rule on a pass verdict
		const droppedRule = runVerifier({
			...passingVerdict,
			inference: { ...passingVerdict.inference, rule: null },
		})

		expect(droppedRule.status).toBe(1)
		expect(droppedRule.parsed.ok).toBe(false)

		// Tamper 4: admit known_overlap on a check
		const taintedProv = runVerifier({
			...passingVerdict,
			checks: passingVerdict.checks.map((c, idx) => (idx === 0 ? { ...c, admitted: ["known_overlap"] } : c)),
		})

		expect(taintedProv.status).toBe(1)
		expect(taintedProv.parsed.ok).toBe(false)

		// Tamper 5: zero-width interval on a passing check
		const zeroWidth = runVerifier({
			...passingVerdict,
			checks: passingVerdict.checks.map((c, idx) => (idx === 0 ? { ...c, lower: c.upper } : c)),
		})

		expect(zeroWidth.status).toBe(1)
		expect(zeroWidth.parsed.ok).toBe(false)
	})

	it("matches decodeSegmentationsKBest and decodeSemiMarkov across 120 random semi-Markov instances", () => {
		const rng = createSeededRandom(0x4d_57_03_01)
		const segmentTypes = ["O", "street", "locality", "postcode"]
		const labels = ["O", "B-street", "I-street", "B-locality", "I-locality", "B-postcode", "I-postcode"]

		interface SemiMarkovCase {
			seqLen: number
			maxSpan: number
			k: number
			spanScores: number[][][]
			transitions: number[][]
			startTransitions: number[]
			endTransitions: number[]
		}

		const cases: SemiMarkovCase[] = []

		for (let trial = 0; trial < 120; trial++) {
			const seqLen = 1 + Math.floor(rng() * 7)
			const maxSpan = 1 + Math.floor(rng() * 3)
			const k = 1 + Math.floor(rng() * 5)
			const n = segmentTypes.length
			const intScore = () => Math.floor(rng() * 21) - 10

			const spanScores: number[][][] = []

			for (let pos = 0; pos < seqLen; pos++) {
				const perPos: number[][] = []

				for (let lenIdx = 0; lenIdx < maxSpan; lenIdx++) {
					perPos.push(Array.from({ length: n }, () => intScore()))
				}

				spanScores.push(perPos)
			}

			const transitions = Array.from({ length: n }, () => Array.from({ length: n }, () => intScore()))
			const startTransitions = Array.from({ length: n }, () => intScore())
			const endTransitions = Array.from({ length: n }, () => intScore())

			cases.push({ seqLen, maxSpan, k, spanScores, transitions, startTransitions, endTransitions })
		}

		const responses = runOracleBatch<{
			bestScore: number | null
			hypotheses: Array<{
				score: number
				segments: Array<{ start: number; length: number; typeID: number }>
				roundTripExact: boolean
			}>
		}>(
			cases.map((c) => ({
				op: "semi_markov_decode",
				seqLen: c.seqLen,
				numTypes: segmentTypes.length,
				maxSpan: c.maxSpan,
				k: c.k,
				spanScores: c.spanScores,
				transitions: c.transitions,
				startTransitions: c.startTransitions,
				endTransitions: c.endTransitions,
			}))
		)

		for (const [index, c] of cases.entries()) {
			const expected = responses[index]!

			const grammar: SemiCRFTransitions = {
				segmentTypes,
				maxSpan: c.maxSpan,
				transitions: c.transitions,
				startTransitions: c.startTransitions,
				endTransitions: c.endTransitions,
			}

			const actualKBest = decodeSegmentationsKBest(c.spanScores, c.seqLen, grammar, c.k)

			expect(actualKBest).toHaveLength(expected.hypotheses.length)
			expect(actualKBest[0]!.score).toBe(expected.bestScore)

			for (const [rank, hyp] of actualKBest.entries()) {
				const leanHyp = expected.hypotheses[rank]!

				expect(hyp.score).toBe(leanHyp.score)
				expect(leanHyp.roundTripExact).toBe(true)

				const covered = hyp.segments.flatMap((s) => Array.from({ length: s.length }, (_, o) => s.start + o))

				expect(covered).toEqual(Array.from({ length: c.seqLen }, (_, i) => i))

				for (const seg of hyp.segments) {
					if (seg.typeID === 0) {
						expect(seg).toHaveLength(1)
					}
				}
			}

			const oneBest = decodeSemiMarkov(c.spanScores, c.seqLen, grammar, labels)

			expect(oneBest.score).toBe(expected.bestScore)
			expect(oneBest.path).toHaveLength(c.seqLen)
		}
	})

	it("matches summarizeLicense and verifies SPDX AST branch algebra against flat union", () => {
		const validCases: Array<{ expression: string; admitted: string[]; expectedSatisfies: boolean }> = [
			{ expression: "AGPL-3.0-only OR LicenseRef-Commercial", admitted: ["attribution"], expectedSatisfies: true },
			{ expression: "AGPL-3.0-only OR LicenseRef-Commercial", admitted: [], expectedSatisfies: false },
			{ expression: "AGPL-3.0-only AND LicenseRef-Commercial", admitted: ["attribution"], expectedSatisfies: false },
			{
				expression: "AGPL-3.0-only AND LicenseRef-Commercial",
				admitted: ["attribution", "share_alike", "source_offer"],
				expectedSatisfies: true,
			},
			{ expression: "(MIT OR Apache-2.0) and CC0-1.0", admitted: ["attribution"], expectedSatisfies: true },
			{ expression: "CC0-1.0 OR ODbL-1.0", admitted: [], expectedSatisfies: true },
			{ expression: "CC0-1.0 AND ODbL-1.0", admitted: ["attribution"], expectedSatisfies: false },
			{
				expression: "Apache-2.0 WITH LLVM-exception AND DL-DE-ZERO-2.0",
				admitted: ["attribution"],
				expectedSatisfies: true,
			},
			{ expression: "MIT OR NOASSERTION", admitted: ["attribution"], expectedSatisfies: true },
			{ expression: "MIT AND NOASSERTION", admitted: ["attribution"], expectedSatisfies: false },
			{ expression: "LicenseRef-USGov-Public-Domain", admitted: [], expectedSatisfies: true },
			{ expression: "ODC-By-1.0 OR CC-BY-SA-4.0", admitted: ["attribution"], expectedSatisfies: true },
			{
				expression: "LicenseRef-KR-Juso-Coordinates-Domestic-Only",
				admitted: ["attribution", "use_restriction"],
				expectedSatisfies: false,
			},
			{
				expression: "LicenseRef-UPU-POSTCODE-Proprietary",
				admitted: ["attribution", "use_restriction", "notice_pass_through", "indemnity"],
				expectedSatisfies: false,
			},
			{
				expression: "LicenseRef-UPU-POSTCODE-Proprietary",
				admitted: ["confidentiality", "deletion_on_termination", "third_party_software_restriction", "use_restriction"],
				expectedSatisfies: true,
			},
		]

		const malformedCases = ["MIT AND", "A AND OR B", "(MIT OR Apache-2.0", ""]

		const responses = runOracleBatch<{
			valid: boolean
			terms: string[]
			obligations: string[]
			unrecognized: string[]
			branches: string[][]
			satisfies: boolean
		}>([
			...validCases.map((c) => ({ op: "spdx_eval", expression: c.expression, admitted: c.admitted })),
			...malformedCases.map((expression) => ({ op: "spdx_eval", expression, admitted: ["attribution"] })),
		])

		for (const [index, c] of validCases.entries()) {
			const lean = responses[index]!
			const tsSummary = summarizeLicense(c.expression)

			expect(lean.valid).toBe(true)
			expect(lean.satisfies).toBe(c.expectedSatisfies)
			expect(tsSummary.identifiers).toEqual(lean.terms)
			expect(tsSummary.obligations).toEqual(lean.obligations)
			expect(tsSummary.unrecognized).toEqual(lean.unrecognized)

			// DNF soundness: every branch obligation is a subset of the flat union.
			for (const branch of lean.branches) {
				for (const ob of branch) {
					expect(lean.obligations).toContain(ob)
				}
			}
		}

		for (let i = 0; i < malformedCases.length; i++) {
			const lean = responses[validCases.length + i]!

			expect(lean.valid).toBe(false)
			expect(lean.satisfies).toBe(false)
			expect(lean.branches).toEqual([])
		}
	})

	it("matches checkOutcomeOptions, unionOutcomes, partitionByContainment, and adminContainmentVerdict", () => {
		const rng = createSeededRandom(0x4d_57_03_02)

		const vocabulary = [
			{ id: 1, name: "place", facet: "identity" as const },
			{ id: 2, name: "place.building", facet: "identity" as const },
			{ id: 3, name: "place.building.residence", facet: "identity" as const },
			{ id: 4, name: "place.street", facet: "identity" as const },
			{ id: 5, name: "admin", facet: "identity" as const },
			{ id: 6, name: "admin.locality", facet: "identity" as const },
		]

		const vocabNames = vocabulary.map((v) => v.name)

		const optionCases: Array<{ hint: string | null; filter: string[] | null }> = [
			{ hint: "place.building.residence", filter: ["place"] },
			{ hint: "place.building", filter: ["place.building"] },
			{ hint: "admin.locality", filter: ["place"] },
			{ hint: "unknown.kind", filter: ["place"] },
			{ hint: "place", filter: ["admin", "bad.kind"] },
			{ hint: null, filter: ["place", "admin"] },
			{ hint: "place.street", filter: null },
		]

		const optResponses = runOracleBatch<{ ok: boolean; error: string | null; id: string | null }>(
			optionCases.map((c) => ({
				op: "resolver_check_outcome_options",
				vocabulary: vocabNames,
				hint: c.hint,
				filter: c.filter,
			}))
		)

		for (const [index, c] of optionCases.entries()) {
			const expected = optResponses[index]!

			let actualError: string | null = null

			try {
				checkOutcomeOptions(
					{
						...(c.hint != null ? { outcomeHint: c.hint } : {}),
						...(c.filter != null ? { outcomeFilter: c.filter } : {}),
					},
					vocabulary
				)
			} catch (error) {
				expect(error).toBeInstanceOf(OutcomeRequestError)
				actualError = (error as OutcomeRequestError).code
			}

			expect(actualError === null).toBe(expected.ok)
			expect(actualError).toBe(expected.error)
		}

		// Differential test for unionOutcomes across 100 random pairs.
		const unionCases: Array<{ a: OutcomeMembership[]; b: OutcomeMembership[] }> = []
		const sourcePool = ["wof", "overture", "osm", "ban", "oa"]

		for (let trial = 0; trial < 100; trial++) {
			const makeList = (): OutcomeMembership[] => {
				const count = Math.floor(rng() * 5)

				return Array.from({ length: count }, () => ({
					outcome: vocabNames[Math.floor(rng() * vocabNames.length)]!,
					contested: rng() < 0.35,
					sources: Array.from(
						{ length: 1 + Math.floor(rng() * 3) },
						() => sourcePool[Math.floor(rng() * sourcePool.length)]!
					),
				}))
			}

			unionCases.push({ a: makeList(), b: makeList() })
		}

		const unionResponses = runOracleBatch<OutcomeMembership[]>(
			unionCases.map((c) => ({ op: "resolver_union_outcomes", a: c.a, b: c.b }))
		)

		for (const [index, c] of unionCases.entries()) {
			const actual = unionOutcomes(c.a, c.b)
			const expected = [...unionResponses[index]!].toSorted((x, y) => x.outcome.localeCompare(y.outcome))

			expect(actual.map((m) => m.outcome)).toEqual(expected.map((m) => m.outcome))
			expect(actual.map((m) => m.contested)).toEqual(expected.map((m) => m.contested))

			for (const [mIdx, m] of actual.entries()) {
				expect([...m.sources].toSorted()).toEqual([...expected[mIdx]!.sources].toSorted())
			}
		}

		// Differential test for partitionByContainment + adminContainmentVerdict across 150 random lists.
		const containCases: Array<
			Array<{ id: number; isContained: boolean; isExact: boolean; containedByQualifier: boolean | null }>
		> = []

		for (let trial = 0; trial < 150; trial++) {
			const count = Math.floor(rng() * 12)

			const rows = Array.from({ length: count }, (_, id) => {
				const stampRoll = rng()
				const containedByQualifier = stampRoll < 0.33 ? null : stampRoll < 0.66 ? false : true

				return {
					id,
					isContained: rng() < 0.5,
					isExact: rng() < 0.5,
					containedByQualifier,
				}
			})

			containCases.push(rows)
		}

		const containResponses = runOracleBatch<{ ids: number[]; verdict: string }>(
			containCases.map((rows) => ({ op: "resolver_partition_by_containment", rows }))
		)

		for (const [index, rows] of containCases.entries()) {
			const expected = containResponses[index]!

			const actualRows = partitionByContainment(
				rows,
				(r) => r.isContained,
				(r) => r.isExact
			)

			const actualVerdict = adminContainmentVerdict(rows)

			expect(actualRows.map((r) => r.id)).toEqual(expected.ids)
			expect(actualVerdict).toBe(expected.verdict)
		}
	})

	it("verifies ScriptRouter declaration-order independence and abstention-extension monotonicity", () => {
		// Live TS abstention-extension check across diverse multilingual inputs.
		const texts = [
			"123 Main St, New York, NY 10001",
			"〒100-0005 東京都千代田区丸の内1-9-1",
			"1-9-1 Marunouchi, Chiyoda-ku, Tokyo 100-0005",
			"Far East Chinese 口福羊汤, 13 Gerrard St, London",
			"ул. Тверская 12, Москва",
			"شارع الملك فهد، الرياض 12214",
			"서울특별시 강남구 테헤란로 152",
			"12 महात्मा गांधी रोड, मुंबई 400001",
			"10 Rue de Rivoli, 75001 Paris",
		]

		for (const text of texts) {
			const base = routeFamilyForText(text)
			const withLead = routeFamilyWithLeadingRun(text)
			const withPost = routeFamilyWithPostcode(text)

			if (base.family != null) {
				expect(withLead).toEqual(base)
				expect(withPost).toEqual(base)
			}
		}

		// Lean oracle differential check for declaration-order independence and postcode threshold rules.
		const familiesForward = [
			{ family: "latin", routingScripts: null },
			{ family: "cjk", routingScripts: ["Hani", "Hira", "Kana", "Hang"] },
			{ family: "cyrillic", routingScripts: ["Cyrl"] },
			{ family: "arabic", routingScripts: ["Arab"] },
		]

		const familiesReversed = familiesForward.toReversed()

		const routerCases = [
			{
				families: familiesForward,
				wholeScriptFamily: null,
				segments: [["Hani", "Hira"]],
				leadingScript: "Latn",
				postcodeCandidate: null,
			},
			{
				families: familiesReversed,
				wholeScriptFamily: null,
				segments: [["Hani", "Hira"]],
				leadingScript: "Latn",
				postcodeCandidate: null,
			},
			{
				families: familiesForward,
				wholeScriptFamily: null,
				segments: [["Latn"]],
				leadingScript: null,
				postcodeCandidate: { family: "cjk", routingScripts: ["Hani"], confidenceBps: 950 },
			},
			{
				families: familiesForward,
				wholeScriptFamily: null,
				segments: [["Latn"]],
				leadingScript: null,
				postcodeCandidate: { family: "cjk", routingScripts: ["Hani"], confidenceBps: 500 },
			},
			{
				families: familiesForward,
				wholeScriptFamily: null,
				segments: [["Latn"]],
				leadingScript: null,
				postcodeCandidate: { family: "latin", routingScripts: null, confidenceBps: 950 },
			},
			{
				families: familiesForward,
				wholeScriptFamily: "cyrillic",
				segments: [["Cyrl"]],
				leadingScript: "Arab",
				postcodeCandidate: { family: "cjk", routingScripts: ["Hani"], confidenceBps: 950 },
			},
		]

		const routerResponses = runOracleBatch<{
			base: { family: string | null; source: string; confidenceBps: number }
			withLeadingRun: { family: string | null; source: string; confidenceBps: number }
			withPostcode: { family: string | null; source: string; confidenceBps: number }
		}>(routerCases.map((c) => ({ op: "router_route", ...c })))

		// Declaration-order independence: forward and reversed families return identical routing.
		expect(routerResponses[0]!.base).toEqual(routerResponses[1]!.base)
		expect(routerResponses[0]!.base.family).toBe("cjk")

		// High-confidence postcode on a script-routed family fills abstention.
		expect(routerResponses[2]!.base.family).toBeNull()
		expect(routerResponses[2]!.withPostcode).toEqual({ family: "cjk", source: "locale", confidenceBps: 950 })

		// Low-confidence postcode (< 0.9) and family without routingScripts both preserve abstention.
		expect(routerResponses[3]!.withPostcode.family).toBeNull()
		expect(routerResponses[4]!.withPostcode.family).toBeNull()

		// Non-abstention is preserved by both extensions.
		expect(routerResponses[5]!.withLeadingRun).toEqual(routerResponses[5]!.base)
		expect(routerResponses[5]!.withPostcode).toEqual(routerResponses[5]!.base)
	})
})
