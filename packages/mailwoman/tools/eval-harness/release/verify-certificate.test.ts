// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { describe, expect, it } from "vitest"

import { evaluateReleaseSpec, type PairedRow, ReleaseOutcome } from "#tools/eval-harness/release/evaluate"
import { type ReleaseRequirementSpec, validateReleaseSpec } from "#tools/eval-harness/release/requirements"
import { verifyVerdictCertificate } from "#tools/eval-harness/release/verify-certificate"

const VERIFIER_BINARY = repoRootPath("formal", ".lake", "build", "bin", "mw-verify-verdict")
const HAS_VERIFIER_BINARY = await pathExists(VERIFIER_BINARY)

const PUBLISHED_SHA = "a".repeat(64)
const CANDIDATE_SHA = "b".repeat(64)

function makeSpec(): ReleaseRequirementSpec {
	return validateReleaseSpec({
		schemaVersion: 4,
		specVersion: "verify-certificate-test",
		rationale: "certificate verifier integration test",
		requirements: [{ id: "us", kind: "country", country: "US", reason: "test", minimum: 0.5 }],
		objective: { countries: ["US", "FR"], minimumImprovement: 0 },
		identities: {
			dataset: [{ id: "heldout-confirm-test@0123456789abcdef", sha256: "c".repeat(64) }],
			scorer: { id: "exact-parse", revision: "test" },
			inference: { description: "test", options: {} },
			published: { description: "p", sha256: PUBLISHED_SHA },
			candidate: { description: "c", sha256: CANDIDATE_SHA },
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
	})
}

function makeRows(country: string, n: number, publishedCount: number, candidateCount: number): PairedRow[] {
	return Array.from({ length: n }, (_, i): PairedRow => ({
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
}

describe("verifyVerdictCertificate", () => {
	it("reports unavailable rather than verified when the binary path does not exist", async () => {
		const verdict = evaluateReleaseSpec(
			makeSpec(),
			[...makeRows("US", 40, 20, 39), ...makeRows("FR", 40, 20, 39)],
			{ published: PUBLISHED_SHA, candidate: CANDIDATE_SHA },
			{ rule: "test-rule" }
		)

		const result = await verifyVerdictCertificate(verdict, {
			publishedSHA: PUBLISHED_SHA,
			candidateSHA: CANDIDATE_SHA,
			binaryPath: repoRootPath("formal", ".lake", "build", "bin", "nonexistent-verifier"),
		})

		expect(result.verified).toBe(false)

		if (!result.verified) {
			expect(result.unavailable).toBe(true)
			expect(result.reason).toMatch(/absent/u)
		}
	})

	it.skipIf(!HAS_VERIFIER_BINARY)(
		"accepts valid pass, fail, and insufficient_evidence verdicts and rejects tampers",
		async () => {
			const passVerdict = evaluateReleaseSpec(
				makeSpec(),
				[...makeRows("US", 40, 20, 39), ...makeRows("FR", 40, 20, 39)],
				{ published: PUBLISHED_SHA, candidate: CANDIDATE_SHA },
				{ rule: "test-rule" }
			)

			expect(passVerdict.outcome).toBe(ReleaseOutcome.Pass)

			const passResult = await verifyVerdictCertificate(passVerdict, {
				publishedSHA: PUBLISHED_SHA,
				candidateSHA: CANDIDATE_SHA,
			})

			expect(passResult).toEqual({ verified: true, outcome: ReleaseOutcome.Pass })

			const failVerdict = evaluateReleaseSpec(
				makeSpec(),
				[...makeRows("US", 40, 38, 5), ...makeRows("FR", 40, 38, 5)],
				{ published: PUBLISHED_SHA, candidate: CANDIDATE_SHA },
				{ rule: "test-rule" }
			)

			expect(failVerdict.outcome).toBe(ReleaseOutcome.Fail)

			const failResult = await verifyVerdictCertificate(failVerdict, {
				publishedSHA: PUBLISHED_SHA,
				candidateSHA: CANDIDATE_SHA,
			})

			expect(failResult).toEqual({ verified: true, outcome: ReleaseOutcome.Fail })

			const insufficientVerdict = evaluateReleaseSpec(
				makeSpec(),
				[...makeRows("US", 5, 3, 4), ...makeRows("FR", 5, 3, 4)],
				{ published: PUBLISHED_SHA, candidate: CANDIDATE_SHA },
				{ rule: null }
			)

			expect(insufficientVerdict.outcome).toBe(ReleaseOutcome.Insufficient)

			const insufficientResult = await verifyVerdictCertificate(insufficientVerdict)

			expect(insufficientResult).toEqual({ verified: true, outcome: ReleaseOutcome.Insufficient })

			// Reject mismatched candidate SHA.
			const badSHA = await verifyVerdictCertificate(passVerdict, {
				publishedSHA: PUBLISHED_SHA,
				candidateSHA: "f".repeat(64),
			})

			expect(badSHA.verified).toBe(false)

			if (!badSHA.verified) {
				expect(badSHA.unavailable).toBe(false)
			}

			// Reject forged pass on a failing verdict.
			const forgedPass = await verifyVerdictCertificate({ ...failVerdict, outcome: ReleaseOutcome.Pass })

			expect(forgedPass.verified).toBe(false)

			if (!forgedPass.verified) {
				expect(forgedPass.unavailable).toBe(false)
			}
		}
	)
})
