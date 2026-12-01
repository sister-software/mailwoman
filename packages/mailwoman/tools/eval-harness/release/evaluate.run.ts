// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Evaluates a release-requirement specification against a held-out report from
 *   `heldout/per/country.run.ts` and writes the verdict JSON, printing a readable table.
 *
 *   Usage:
 *   node packages/mailwoman/tools/eval-harness/release/evaluate.run.ts \
 *     --spec <spec .json> --report <held-out report .json> --published-arm <arm> --candidate-arm <arm> \
 *     --out <verdict .json>
 *
 *   Each arm identifies one of the report's `arms` entries, a weights cache root.
 *   The en-us package's `model.onnx` under it (`releaseArmModelPath`) is hashed
 *   and compared with the specification's registered identity.
 *   A missing model file is refused.
 *
 *   An arm label may end in resolver switch pins after a `#` (`heldout/per/arm.ts`).
 *   The model hashed is the one under its weights cache root.
 *
 *   A report that scored frozen collections records them in `dataset`.
 *   Each collection is read again from its path, its version recomputed from the
 *   rows on disk, and a specification pin naming the same collection id with another
 *   version is refused (`release/collection.ts`).
 *
 *   A report that doesn't score exactly one evaluation role's collections reads insufficient evidence.
 */

import { sha256File } from "@mailwoman/core/crypto/hash"
import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"

import { HeldoutCase } from "#tools/eval-harness/heldout/per/case"
import { releaseArmModelPath } from "#tools/eval-harness/release/arm"
import { readReportedCollections, verifyReportedCollections } from "#tools/eval-harness/release/collection"
import {
	evaluateReleaseSpec,
	type OutcomeRow,
	pairOutcomes,
	type VocabularyCensusReading,
} from "#tools/eval-harness/release/evaluate"
import { readReleaseSpec } from "#tools/eval-harness/release/requirements"
import { verifyVerdictCertificate } from "#tools/eval-harness/release/verify-certificate"

const { values } = parseArguments({
	options: {
		spec: {
			type: "string",
			description: "The release-requirement specification",
		},
		report: {
			type: "string",
			description: "The held-out report holding per-row outcomes",
		},
		"published-arm": {
			type: "string",
			description: "The report arm holding the published model",
		},
		"candidate-arm": {
			type: "string",
			description: "The report arm holding the release candidate",
		},
		reachability: {
			type: "string",
			description:
				"A reachability census report (heldout/dataset/reachability.run.ts) holding the candidate's tokenizer, " +
				"for a spec that limits the vocabulary",
		},
		"candidate-tokenizer": {
			type: "string",
			description: "Which census in --reachability is the candidate's, by its tokenizer path",
		},
		"verify-certificate": {
			type: "boolean",
			description: "Require the compiled Lean 4 verifier (mw-verify-verdict) to accept the verdict",
		},
		out: { type: "string", description: "Where to write the verdict" },
	},
})

if (!values.spec || !values.report || !values["published-arm"] || !values["candidate-arm"] || !values.out) {
	throw new Error("--spec, --report, --published-arm, --candidate-arm and --out are required")
}

const spec = await readReleaseSpec(values.spec)

const report = await readLocalJSONFile<{
	outcomes?: Array<{ arm?: unknown; rows?: unknown }>
	inference?: { rule?: unknown }
	dataset?: unknown
	case?: { register?: unknown }
}>(values.report)

// A release reads rows as their publishers wrote them.
// A report in another register (`--case lower`) is a diagnostic.
if (report.case?.register != null && report.case.register !== HeldoutCase.AsWritten) {
	throw new Error(
		`${values.report} scored rows in the ${String(report.case.register)} register; a release verdict reads rows as written`
	)
}

const reported = readReportedCollections(report, values.report)
const collections = reported ? await verifyReportedCollections(spec, reported) : null

const collectionReasons = collections
	? collections.reasons
	: ["the report scored rows drawn from a corpus manifest, which no evaluation role pins"]

const inferenceRule = typeof report.inference?.rule === "string" && report.inference.rule ? report.inference.rule : null

if (!Array.isArray(report.outcomes)) throw new TypeError(`${values.report} holds no outcomes array`)

const armRows = (arm: string): OutcomeRow[] => {
	const entry = report.outcomes!.find((candidate) => candidate.arm === arm)

	if (!entry) throw new Error(`${values.report} holds no outcomes for arm ${arm}`)

	if (!Array.isArray(entry.rows)) throw new TypeError(`${values.report} arm ${arm} holds no rows array`)

	return entry.rows as OutcomeRow[]
}

const paired = pairOutcomes(armRows(values["published-arm"]), armRows(values["candidate-arm"]))

const artifacts = {
	published: await sha256File(releaseArmModelPath(values["published-arm"])),
	candidate: await sha256File(releaseArmModelPath(values["candidate-arm"])),
}

let reachability: VocabularyCensusReading | null = null

if (values.reachability) {
	if (!values["candidate-tokenizer"]) throw new Error("--reachability needs --candidate-tokenizer")

	const census = await readLocalJSONFile<{
		censuses?: VocabularyCensusReading[]
	}>(values.reachability)

	const entry = census.censuses?.find((c) => c.tokenizer === values["candidate-tokenizer"])

	if (!entry || typeof entry.unreachableAtClassChange !== "number") {
		throw new Error(`${values.reachability} holds no census for ${values["candidate-tokenizer"]}`)
	}

	reachability = entry
}

const verdict = evaluateReleaseSpec(spec, paired, artifacts, { rule: inferenceRule }, reachability, collectionReasons)

const certificate = await verifyVerdictCertificate(verdict, {
	publishedSHA: artifacts.published,
	candidateSHA: artifacts.candidate,
})

if (!certificate.verified && (!certificate.unavailable || values["verify-certificate"])) {
	throw new Error(certificate.reason)
}

await writeLocalJSONFile(
	{
		spec: values.spec,
		report: values.report,
		role: collections?.role ?? null,
		collections: collections?.collections ?? null,
		certificate,
		...verdict,
	},
	values.out
)

const show = (value: number | null) => (value == null ? "n/a" : value.toFixed(4))

console.log(`spec ${verdict.specVersion}: ${verdict.outcome}`)
console.log(
	`certificate: ${certificate.verified ? "verified (mw-verify-verdict)" : `unverified (${certificate.reason})`}`
)
console.log(`role: ${collections?.role ?? "none"}`)

for (const collection of collections?.collections ?? []) {
	console.log(
		`collection ${collection.datasetID}@${collection.version} (rows sha256 ${collection.rowsSHA256}), ` +
			`pinned as ${collection.pinnedAs.join(", ") || "nothing in this specification"}`
	)
}

for (const reason of verdict.reasons) {
	console.log(`  ${reason}`)
}

console.log(["check", "kind", "rows", "groups", "estimate", "lower", "upper", "threshold", "outcome"].join("\t"))

for (const check of verdict.checks) {
	console.log(
		[
			check.id,
			check.check,
			check.rows,
			check.groups,
			show(check.estimate),
			show(check.lower),
			show(check.upper),
			show(check.threshold),
			`${check.outcome}${check.reasons.length ? ` (${check.reasons.join("; ")})` : ""}`,
		].join("\t")
	)
}

console.log(["provenance", "minimum", "comparative", "rows", "Q published", "Q candidate"].join("\t"))

for (const cls of verdict.provenance) {
	console.log(
		[
			cls.provenance,
			cls.admitted.minimum,
			cls.admitted.comparative,
			cls.rows,
			show(cls.qPublished),
			show(cls.qCandidate),
		].join("\t")
	)
}

console.log(`inference: ${verdict.inference.rule ?? "unrecorded"}`)

for (const [locale, rows] of Object.entries(verdict.inference.rowsByWeightsLocale)) {
	console.log(`  ${locale}\t${rows}`)
}
