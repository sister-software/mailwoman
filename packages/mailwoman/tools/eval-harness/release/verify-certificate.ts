// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies a `ReleaseVerdict` emitted by `evaluateReleaseSpec` with the compiled Lean
 *   4 certificate verifier (`formal/.lake/build/bin/mw-verify-verdict`).
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict, stringifyJSON } from "@mailwoman/sdk/values/json"

import type { ReleaseOutcome, ReleaseVerdict } from "#tools/eval-harness/release/evaluate"

/**
 * Options for verifying a release verdict certificate against `mw-verify-verdict`.
 */
export interface VerifyCertificateOptions {
	publishedSHA?: string
	candidateSHA?: string
	binaryPath?: string
}

/**
 * Outcome of verifying a release verdict with the Lean 4 certificate binary.
 *
 * When `verified` is `false` and `unavailable` is `true`, the binary hasn't been
 * built in this checkout and no verification ran.
 */
export type CertificateVerificationResult =
	| { verified: true; outcome: ReleaseOutcome }
	| { verified: false; unavailable: boolean; reason: string }

interface RawVerifierOutput {
	ok?: unknown
	outcome?: unknown
	error?: unknown
}

const DEFAULT_VERIFIER_BINARY = repoRootPath("formal", ".lake", "build", "bin", "mw-verify-verdict")

/**
 * Runs `mw-verify-verdict` on `verdict` and checks that the compiled Lean 4 verifier
 * accepts the certificate and agrees on `verdict.outcome`.
 */
export async function verifyVerdictCertificate(
	verdict: ReleaseVerdict,
	options: VerifyCertificateOptions = {}
): Promise<CertificateVerificationResult> {
	const binaryPath = options.binaryPath ?? DEFAULT_VERIFIER_BINARY

	if (!(await pathExists(binaryPath))) {
		return {
			verified: false,
			unavailable: true,
			reason: `Lean certificate verifier binary is absent at ${binaryPath}; run \`yarn ci:formal\` or \`lake -d formal build mw-verify-verdict\``,
		}
	}

	const args: string[] = []

	if (options.publishedSHA) {
		args.push("--published-sha", options.publishedSHA)
	}

	if (options.candidateSHA) {
		args.push("--candidate-sha", options.candidateSHA)
	}

	const run = spawnProcessSync(binaryPath, args, {
		input: stringifyJSON(verdict),
		encoding: "utf8",
	})

	if (run.error) {
		return {
			verified: false,
			unavailable: false,
			reason: `mw-verify-verdict failed to execute: ${run.error.message}`,
		}
	}

	const rawText = (run.stdout ?? "").trim()

	if (!rawText) {
		const stderr = (run.stderr ?? "").trim()

		return {
			verified: false,
			unavailable: false,
			reason: `mw-verify-verdict exited with status ${String(run.status)}${stderr ? `: ${stderr}` : ""}`,
		}
	}

	let parsed: RawVerifierOutput

	try {
		parsed = parseJSONStrict<RawVerifierOutput>(rawText)
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error)

		return {
			verified: false,
			unavailable: false,
			reason: `mw-verify-verdict emitted unreadable JSON: ${message}`,
		}
	}

	if (run.status !== 0 || parsed.ok !== true) {
		const errorText =
			typeof parsed.error === "string" && parsed.error ? parsed.error : `exit status ${String(run.status)}`

		return {
			verified: false,
			unavailable: false,
			reason: `mw-verify-verdict rejected the certificate: ${errorText}`,
		}
	}

	if (parsed.outcome !== verdict.outcome) {
		return {
			verified: false,
			unavailable: false,
			reason: `mw-verify-verdict reported outcome ${String(parsed.outcome)} instead of ${verdict.outcome}`,
		}
	}

	return { verified: true, outcome: verdict.outcome }
}
